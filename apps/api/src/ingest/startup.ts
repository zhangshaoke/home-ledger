import { ConflictException } from '@nestjs/common'
import { setTimeout as delay } from 'node:timers/promises'
import { retryWrite } from '../database'
import type { PrismaClient } from '../generated/client'
import { spreadHiding } from '../modules/hidden/hidden'
import type { createIntake } from './intake'
import { rebuildDailies, rebuildDeposits, rebuildOpen, rebuildPockets } from './ledger'
import { foldBankNames } from './login-accounts'

const rematch = { where: { name: 'rematch' } }
const openRows = { where: { name: 'open_rows' } }

/** Only web calls this, before it listens. The worker waits for web health. An import in progress is waited for. */
export async function prepareLedger(db: PrismaClient, { imports, matching, categories, pipeline }: ReturnType<typeof createIntake>, waitMs = 40_000) {
  const deadline = Date.now() + waitMs
  for (;;) {
    try {
      return await imports.exclusive(async () => {
        const split = await imports.splitLogins()
        await retryWrite(() => db.$transaction(async tx => {
          const moved = await split(tx)
          if (!await tx.startupTask.findUnique(rematch)) {
            await pipeline.run(tx, moved)
            return
          }
          const open = await tx.startupTask.findUnique(openRows) !== null
          if (open) await foldBankNames(tx)
          await pipeline.run(tx, [...moved, ...await rebuildDeposits(tx), ...await rebuildPockets(tx), ...(open ? await rebuildOpen(tx) : []), ...await rebuildDailies(tx)])
          await matching.refresh(tx)
          await spreadHiding(tx)
          await categories.categorizer.rebuild(tx)
          await tx.startupTask.deleteMany({ where: { name: { in: [rematch.where.name, openRows.where.name] } } })
        }, { timeout: 60_000 }))
        await categories.initialize()
      })
    } catch (error) {
      if (!(error instanceof ConflictException) || Date.now() > deadline) throw error
      await delay(500)
    }
  }
}
