import Database from 'better-sqlite3'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { LoanInput } from '@ledger/shared'
import { connect } from '../../database'
import type { Prisma, PrismaClient } from '../../generated/client'
import { createIntake } from '../../ingest/intake'
import { migrate } from '../../migrate'
import { createServices } from '../../services'
import { expectSameExport } from '../export/beancount.test-helper'
import { readBooks } from '../journal/compare'
import { MetricsService } from '../metrics/metrics.service'

export const bankKey = 'bank:合成银行:0011'
export const lender = '合成银行贷款还款'
type Extra = Partial<Omit<Prisma.TransactionCreateManyInput, 'id'>> & { category?: string; principal?: boolean; to?: string; from?: string }

/** Ledgers with an invented bank account, each one a copy of an empty database. */
export function loanLedgers() {
  let root: string
  const open: PrismaClient[] = []
  return {
    async before() {
      root = await mkdtemp(join(tmpdir(), 'ledger-loans-'))
      const template = join(root, 'migrated.db')
      migrate(template)
      const db = new Database(template)
      db.exec('DELETE FROM startup_tasks')
      db.pragma('wal_checkpoint(TRUNCATE)')
      db.close()
    },
    async close() {
      for (const db of open.splice(0)) {
        try { expectSameExport(await readBooks(db)) } finally { await db.$disconnect() }
      }
    },
    async after() { await rm(root, { recursive: true, force: true }) },
    async create() {
      const data = await mkdtemp(join(root, 'case-'))
      const file = join(data, 'ledger.db')
      await copyFile(join(root, 'migrated.db'), file)
      const db = await connect('file:' + file)
      open.push(db)
      const services = createServices(db, createIntake(db, data))
      await services.categories.initialize()
      await db.account.create({ data: { id: bankKey, name: '合成银行 0011', kind: 'bank' } })
      await db.balanceSnapshot.create({ data: { id: 'bank-opening', accountId: bankKey, effectiveAt: '2025-12-31 23:59:59.999', balanceCents: 1_000_000_00n } })
      const it = {
        ...services, file, data,
        sums: new MetricsService(db, { investments: services.investments, source: async () => 'sums' }),
        /** An instalment from the bank, if nothing else is said. */
        async pay(id: string, day: string, cents: number, { category = 'housing-1', principal = false, kind = 'expense', counterparty = lender, to, from = bankKey, ...more }: Extra = {}) {
          await db.transaction.create({ data: { id, effectiveAt: day, amountCents: BigInt(cents), kind, state: 'posted', currency: 'CNY', counterparty, description: '', ...more } })
          const sign = kind === 'refund' || kind === 'income' ? 1n : -1n
          await db.posting.createMany({ data: [{ accountId: from, cents: BigInt(cents) * sign }, ...to ? [{ accountId: to, cents: BigInt(cents) }] : []]
            .map(({ accountId, cents }) => ({ accountId, transactionId: id, effectiveAt: day, currency: 'CNY', amountCents: cents })) })
          const chosen = principal ? 'transfer-3' : kind === 'expense' ? category : null
          if (chosen) await db.transactionAnnotation.create({ data: { transactionId: id, categoryId: chosen, userCategory: true } })
        },
        /** A statement of the bank that reaches from the one day to the other. */
        async statement(from: string, to: string) {
          const hash = `statement-${from}`
          for (const day of [from, to]) {
            const id = `${hash}-${day}`
            const batch = await db.importBatch.create({ data: { id: 'batch-' + id, filename: id, status: 'completed' } })
            await db.sourceRecord.create({ data: { id, source: 'cmb-debit', sourceAccount: bankKey, providerId: id, contentHash: id, occurrence: 1 } })
            await db.observation.create({ data: { id: 'seen-' + id, sourceRecordId: id, batchId: batch.id, statementHash: hash, exportedAt: to, status: 'posted', payload: JSON.stringify({ date: day }) } })
            const row = await db.transaction.create({ data: { id, sourceRecordId: id, effectiveAt: day, amountCents: 1n, kind: 'expense', state: 'posted', currency: 'CNY', counterparty: '合成小店', description: '' } })
            await db.posting.create({ data: { accountId: bankKey, transactionId: row.id, effectiveAt: day, currency: 'CNY', amountCents: -1n } })
          }
        },
        loan: async (input: Partial<LoanInput> = {}) => (await services.loans.add({ name: '合成房贷', principalCents: 800_000_00, date: '2026-01-31', rate: 3.6, payments: [{ payee: lender, cents: 5_000_00 }], ...input })).id,
        type: (id: string, date: string, cents: number) => services.accounts.snapshot(id, { date, balanceCents: -cents }),
        /** Change of net worth, and every line of the bridge that is not zero. */
        async bridge(month: string) {
          const { netWorth: { total, change, bridge }, expense } = await services.metrics.overview('month', month)
          const named = Object.fromEntries(bridge.named.map(({ key, value }) => [key, value.cents]))
          return { total: total.cents, change: change.cents, spending: expense.value.cents, ...named, unrecorded: bridge.unrecorded.cents, adjustments: bridge.adjustments.cents, unexplained: bridge.unexplained.cents }
        },
        questions: async () => (await Promise.all(services.inbox.map(inbox => inbox.list()))).flat().filter(item => item.type.startsWith('loan_')),
        async answer(id: string, action: string) {
          const own = services.inbox.find(inbox => inbox.types.includes(id.slice(0, id.indexOf(':')) as never))!
          await own.act(id, { action })
        },
      }
      return it
    },
  }
}
export type LoanLedger = Awaited<ReturnType<ReturnType<typeof loanLedgers>['create']>>
