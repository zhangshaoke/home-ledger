import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { MatchingContributor } from '../modules/inbox/matching-contributor'
import { expectSameBooks } from '../modules/journal/compare.test-helper'
import { CardInbox } from './card-question'
import { type Dump, type File, restore } from './identity.test-helper'
import { digest } from './archive'
import { Imports, type parseInWorker } from './imports'
import { createIntake } from './intake'
import { cardRow, mail, section } from './parsers/cmb-credit.test-helper'
import { debitPdf, type DebitRow } from './parsers/cmb-debit.test-helper'
import { csvBytes, yuan } from './providers/sample.test-helper'

// An account of 招商银行 in two formats, the one that version 1.0 read and the CSV, for two-formats.test.ts and replace.test.ts.
jest.setTimeout(60_000)

let root: string
let template: string
let parse: typeof parseInWorker
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-formats-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
  parse = (jest.requireActual(resolve('dist/ingest/imports.js')) as { parseInWorker: typeof parseInWorker }).parseInWorker
})
afterEach(async () => {
  for (const db of open.splice(0)) {
    await expectSameBooks(db)
    await db.$disconnect()
  }
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

/** old: the stored books of version 1.0.0 to begin with, see identity.test.ts. */
export async function books(old?: string) {
  const data = await mkdtemp(join(root, 'case-'))
  const file = join(data, 'ledger.db')
  await copyFile(template, file)
  if (old) restore(file, JSON.parse(readFileSync(join(__dirname, 'identity', `${old}.before.json`), 'utf8')) as Dump)
  const db = await connect('file:' + file)
  open.push(db)
  const { matching, categories, pipeline } = createIntake(db, data)
  const changed = jest.fn()
  const imports = new Imports(db, data, parse, pipeline, changed)
  const cards = new CardInbox(db, imports)
  const inbox = new MatchingContributor(db, matching, pipeline, categories)
  return {
    db, inbox, imports, matching, categories,
    /** Called when the books have to be compared again. */
    changed,
    /** What the page shows before, and the result. */
    async replace([, bytes]: File, change?: () => Promise<unknown>) {
      const id = digest(bytes)
      const shown = await imports.replacement(id, id)
      await change?.()
      const { coverage: [item] } = await imports.replace(id, id, shown.plan)
      return { ...shown, overlap: item.overlap }
    },
    async upload([name, bytes]: File, card = '5500') {
      const batch = await imports.upload(name, bytes)
      expect(batch.error).toBe(null)
      for (const { id, actions } of await cards.list()) {
        if (actions.some(item => item.id === `card:${card}`)) await cards.act(id, { action: `card:${card}` })
        else {
          await cards.act(id, { action: 'digits', value: card })
          await cards.act(id, { action: `new:${card}` })
        }
      }
      const stored = (await imports.list(1)).concat((await imports.daily()).batches).find(item => item.id === batch.id)!
      expect(stored.status).toBe('completed')
      return stored.coverage[0]
    },
    /** Every payment that counts, by its card leg. */
    async payments() {
      const rows = await db.transaction.findMany({ where: { mergedIntoId: null }, include: { postings: true } })
      return rows.map(row => `${row.effectiveAt.slice(0, 10)} ${row.state === 'posted' ? '' : row.state + ' '}${row.postings.filter(leg => leg.accountId.startsWith('bank:')).map(leg => `${leg.accountId.slice(5)} ${Number(leg.amountCents)}`).join(' ')}`).sort()
    },
  }
}

// The bill of identity.test-helper.ts as CSV: every row in yuan, and what is new.
export type Row = [paid: string, posted: string, name: string, cents: number, card?: string]
export const same: Row[] = [
  ['01/05', '01/06', '支付宝-示例奶茶', 2_100], ['01/08', '01/09', '示例加油站', 20_000], ['01/08', '01/09', '示例加油站', 20_000],
  ['01/10', '01/10', '示例停车', 1_000, '1234'], ['', '01/12', '掌上生活还款', -50_000], ['', '01/13', '示例商户退款', -3_000],
]
export const before: Row = ['01/03', '01/04', '示例书店', 500]
export const after: Row = ['01/18', '01/20', '示例书店', 5_500]
export const csv = (rows: Row[]): File => ['bill.csv', csvBytes([['招商银行信用卡对账单（个人消费卡账户 2026年01月）'], ['交易日', '记账日', '交易摘要', '人民币金额', '卡号末四位', '交易地金额'],
  ...rows.map(([paid, posted, name, cents, card = '8848']) => [paid, posted, name, yuan(cents), card, yuan(cents)])])]
export const mailRow = ([paid, posted, name, cents, card]: Row) => cardRow({ date: (paid || posted).replace('/', ''), posted: posted.replace('/', ''), name, amount: `¥${yuan(cents)}`, card })
export const bill = (rows: Row[] = same): File => ['bill.eml', mail(section(rows.map(mailRow)))]

// The same statement as in identity.test-helper.ts, and what happened after the PDF was made on 2026-01-20.
const debitRows: DebitRow[] = [
  { date: '2026-01-05', cents: -2_000, summary: '快捷支付', party: '财付通-示例面馆' }, { date: '2026-01-08', cents: 29_970, summary: '银联代付', party: '财付通-零钱提现' },
  { date: '2026-01-09', cents: -10_000, summary: '转账汇款', party: '测试甲 6225880011119999' }, { date: '2026-01-09', cents: 10_000, summary: '汇入汇款', party: '测试乙' },
  { date: '2026-01-09', cents: -10_000, summary: '转账汇款', party: '测试甲 6225880011119999' }, { date: '2026-01-12', cents: -50_000, summary: '信用卡自动还款', party: '' },
  { date: '2026-01-15', cents: 1_000_000, summary: '代发工资', party: '示例公司' }, { date: '2026-01-20', cents: -300_000, summary: '贷款还款', party: '示例银行客户零售贷款专户' },
]
// Equal to a row of the PDF in everything but the balance.
const laterRows: DebitRow[] = [{ date: '2026-01-20', cents: -300_000, summary: '贷款还款', party: '示例银行客户零售贷款专户' }, { date: '2026-01-21', cents: 321, summary: '账户结息', party: '' }]
const opening = 1_000_000
export const allDebit = [...debitRows, ...laterRows]
export const debitCsv = (from: number, to = allDebit.length): File => {
  let balance = opening + allDebit.slice(0, from).reduce((sum, row) => sum + row.cents, 0)
  return ['records.csv', csvBytes([['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息', '客户摘要'],
    ...allDebit.slice(from, to).map(row => [row.date, 'CNY', yuan(row.cents), yuan(balance += row.cents), String(row.summary), String(row.party), ''])])]
}
export const pdf: File = ['a.pdf', debitPdf(debitRows, { opening, period: ['2026-01-01', '2026-01-20'] })]
