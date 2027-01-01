import { BadRequestException } from '@nestjs/common'
import type { BooksCheck as Result } from '@ledger/shared'
import { randomUUID } from 'node:crypto'
import { readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { replaceFile } from '../../files'
import type { PrismaClient } from '../../generated/client'
import type { Job } from '../../ports'
import { version } from '../../version'
import { compare, figureKinds, readBooks, type Comparison, type FigureKind } from './compare'
import { chooseFigures, figureSource } from './source'

const names: Record<FigureKind, string> = {
  entry: '未平的分录', balance: '账户余额', income: '收入', spending: '支出', category: '分类', pace: '支出进度', on_the_way: '在途', net_worth: '净资产', person: '每个人的净资产',
  bridge: '净资产变化', holding: '持仓', explanation: '余额说明', due: '待还款', finding: '理财发现',
}
type Stored = Pick<Comparison, 'figures' | 'differences' | 'expected'> & { checkedAt: string; version: string; failed: boolean }

/** Compares the journal with the figures of the page and keeps the last result, which holds counts only. Web and worker share the file. */
export class BooksCheck {
  private readonly path: string
  private wanted = false
  private active?: Promise<void>

  constructor(private readonly db: PrismaClient, private readonly dataDir: string, private readonly now = () => new Date()) { this.path = join(dataDir, 'books-check.json') }

  /** Nobody waits for it. What changes while it runs is compared again. */
  soon() {
    this.wanted = true
    this.active ??= this.loop().finally(() => { this.active = undefined })
  }

  /** When nothing is left to compare. */
  async idle() { await this.active }

  job(): Job {
    // After the backup at 3. Prices, typed balances and decisions of the day changed figures too.
    return { name: 'books-check', cron: '30 3 * * *', run: async () => {
      this.soon()
      await this.idle()
    } }
  }

  async read(): Promise<Result> {
    return { source: await figureSource(this.dataDir), last: await this.last() }
  }

  async choose(body: unknown) {
    const source = (body as { source?: unknown } | null)?.source
    if (source !== 'journal' && source !== 'sums') throw new BadRequestException('Invalid settings')
    await chooseFigures(source, this.dataDir)
    return this.read()
  }

  async last(): Promise<Result['last']> {
    try {
      const { checkedAt, version, failed, figures, differences } = JSON.parse(await readFile(this.path, 'utf8')) as Stored
      return { checkedAt, version, failed, figures, differences: figureKinds.flatMap(kind => differences[kind] ? [{ name: names[kind], count: differences[kind] }] : []) }
    } catch {
      // Never compared, or the file was cut off. The next run writes it again.
      return null
    }
  }

  private async loop() {
    while (this.wanted) {
      this.wanted = false
      const head = { checkedAt: this.now().toISOString(), version }
      try {
        const { figures, differences, expected } = await compare(await readBooks(this.db))
        await this.store({ ...head, failed: false, figures, differences, expected })
        const list = Object.entries(differences)
        if (list.length) console.error(`Journal comparison of ${figures} figures, these differ:`, list.map(([kind, count]) => `${kind} ${count}`).join(', '))
      } catch (error) {
        // The message of an error can hold data of the books.
        console.error('Journal comparison failed', error instanceof Error ? error.name : '')
        await this.store({ ...head, failed: true, figures: 0, differences: {}, expected: 0 }).catch(() => {})
      }
    }
  }

  private async store(result: Stored) {
    const temp = `${this.path}.${randomUUID()}.tmp`
    try {
      await writeFile(temp, JSON.stringify(result), { mode: 0o600, flag: 'wx' })
      await replaceFile(temp, this.path)
    } finally {
      await rm(temp, { force: true })
    }
  }
}
