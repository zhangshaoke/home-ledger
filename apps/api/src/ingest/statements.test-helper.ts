import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { utils, write } from 'xlsx'
import { connect } from '../database'
import { transactionViews } from '../modules/categories/transaction-view'
import { expectSameBooks } from '../modules/journal/compare.test-helper'
import { MatchingContributor } from '../modules/inbox/matching-contributor'
import { matchWrite } from '../modules/matching/matching'
import { MetricsService } from '../modules/metrics/metrics.service'
import { unpack } from './archive'
import { CardInbox } from './card-question'
import { csv, row as wallet } from './fixtures.test-helper'
import { Imports } from './imports'
import { createIntake } from './intake'
import cib from './providers/cib-debit-xlsx/sample.test-helper'
import * as jd from './providers/jd-shop-csv/sample.test-helper'
import * as meituan from './providers/meituan-shop-csv/sample.test-helper'
import { csvBytes, yuan } from './providers/sample.test-helper'

// Invented files of wallets, shops and banks, and books that take them through the whole import.
let root: string
let template: string
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-statements-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
})
afterEach(async () => {
  for (const db of open.splice(0)) {
    try { await expectSameBooks(db) } finally { await db.$disconnect() }
  }
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

export type File = [name: string, bytes: Buffer]
export type Booked = [day: string, name: string, cents: number, type?: string]
export const jdFile = (...orders: jd.Order[]): File => ['京东.csv', csvBytes(jd.file(orders))]
export const mtFile = (...orders: meituan.Order[]): File => ['美团.csv', csvBytes(meituan.file(orders))]
export const wechat = (...rows: Parameters<typeof wallet>[0][]): File => ['wechat.csv', csv(rows.map((item, i) => wallet({ id: `w${i}`, ...item })))]
export const alipay = (...rows: string[][]): File => ['alipay.csv', csv(rows, { alipay: true })]
const icbcColumns = ['交易日期', '摘要', '交易详情', '交易场所', '交易国家或地区简称', '钞/汇', '交易金额(收入)', '交易金额(支出)', '交易币种', '记账金额(收入)', '记账金额(支出)', '记账币种', '余额', '对方户名', '对方账户']
/** The debit card 9876 of 工商银行. */
export function icbc(...rows: Booked[]): File {
  let balance = 1_000_000
  const sum = (sign: number) => yuan(Math.abs(rows.reduce((total, [, , cents]) => cents * sign > 0 ? total + cents : total, 0)))
  const sides = (cents: number) => cents > 0 ? [yuan(cents), ''] : ['', yuan(-cents)]
  return ['hisdetail.csv', csvBytes([['卡号: 1234****9876'], ['子账户类别: 活期'], icbcColumns,
    ...rows.map(([day, name, cents, type = cents < 0 ? '消费' : '退款']) => [day, type, '', name, 'CHN', '钞', '-', '-', '-', ...sides(cents), '人民币', yuan(balance += cents), '', '']),
    ['人民币合计', '', '', '', '', '', '', '', '', sum(1), sum(-1), '', '', '', '']])]
}
/** The credit card 4321 of 中信银行. What is owed is above zero. */
export function citic(...rows: Booked[]): File {
  const book = utils.book_new()
  utils.book_append_sheet(book, utils.aoa_to_sheet([['本期账单明细(人民币)'], ['交易日期', '入账日期', '交易描述', '卡末四位', '交易币种', '结算币种', '交易金额', '结算金额'],
    ...rows.map(([day, name, cents]) => [day, day, name, '4321', '人民币', '人民币', yuan(-cents), yuan(-cents)])]), '示例')
  return ['账单.xls', write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer]
}
/** One account of the debit card 1357 of 兴业银行, which has one in yuan and one in Hong Kong dollars. */
export function cibFile(currency: 'CNY' | 'HKD', ...rows: Booked[]): File {
  const whole = cib.cells()
  const words = { CNY: '001 活期储蓄存款 人民币', HKD: '002 活期储蓄存款 港币 现汇' }[currency]
  let balance = 1_000_000
  return [`兴业 ${currency}.xlsx`, cib.write([...whole.slice(0, 11).map(row => row[0] === '卡内账户' ? [row[0], words] : row),
    ...rows.map(([day, name, cents, type = '快捷支付']) => [`${day} 10:00:00`, day, cents < 0 ? yuan(-cents) : '', cents > 0 ? yuan(cents) : '', yuan(balance += cents), type, name, '', '', '', '手机银行', '']), whole[whole.length - 1]])]
}

export async function books(...files: File[]) {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(template, join(data, 'ledger.db'))
  const db = await connect('file:' + join(data, 'ledger.db'))
  open.push(db)
  const { matching, categories, pipeline } = createIntake(db, data)
  const imports = new Imports(db, data, async (name, bytes, password, cards) => ({ files: await unpack(name, bytes, password, [], cards) }), pipeline)
  const inbox = new MatchingContributor(db, matching, pipeline, categories)
  const self = {
    db, inbox, categories, cards: new CardInbox(db, imports),
    async add(...more: File[]) { for (const file of more) expect(await imports.upload(...file)).toMatchObject({ status: 'completed', error: null }) },
    /** The sums of the page, what every account has, and what is open. */
    async result() {
      const state = await new MetricsService(db).read()
      const legs = await db.posting.findMany({ where: { transaction: { state: 'posted', mergedIntoId: null } } })
      const accounts: Record<string, number> = {}
      for (const { accountId, amountCents } of legs) accounts[accountId] = (accounts[accountId] ?? 0) + Number(amountCents)
      const totals = state.totals({ from: '2026-01-01', to: '2026-03-31' })
      return { spent: totals.expense.cents, income: totals.income.cents, accounts: Object.fromEntries(Object.entries(accounts).filter(([, cents]) => cents).sort()),
        open: (await inbox.list()).map(item => `${item.detail} ${item.transactions.map(entry => entry.amountCents).sort().join(' ')}`).sort() }
    },
    async view(where: object = {}) {
      const rows = await db.transaction.findMany({ where: { mergedIntoId: null, ...where }, orderBy: { effectiveAt: 'asc' } })
      return transactionViews(db, rows.map(item => item.id))
    },
    async answer(cents: number, action: string) {
      const item = (await inbox.list()).find(item => item.transactions.some(entry => entry.amountCents === cents) && item.actions.some(other => other.id === action))!
      await inbox.act(item.id, { action })
    },
    merge: (id: string, other: string) => matchWrite(db, pipeline, tx => matching.confirm(tx, id, other)),
    part: (id: string, other: string) => matchWrite(db, pipeline, tx => matching.undo(tx, id, other)),
    correct: (eventId: string, field: string, value: string) => matchWrite(db, pipeline, async tx => {
      await tx.ownerCorrection.create({ data: { eventId, field, value } })
      return [eventId]
    }),
    note: (transactionId: string) => db.transactionAnnotation.create({ data: { transactionId, userCategory: true, categoryId: 'transport-4', categoryEditedAt: new Date(), note: '示例备注', noteEditedAt: new Date() } }),
    addByHand: (accountId: string, effectiveAt: string, amountCents: number) => matchWrite(db, pipeline, async tx => {
      await tx.transaction.create({ data: { id: 'manual:1', kind: 'expense', state: 'posted', effectiveAt, amountCents, currency: 'CNY', counterparty: '示例公司', description: '示例公司',
        postings: { create: { id: 'manual:1:a', accountId, amountCents: -amountCents, currency: 'CNY', effectiveAt } } } })
      return ['manual:1']
    }),
  }
  await self.add(...files)
  return self
}
export type Books = Awaited<ReturnType<typeof books>>

export const orders = <T>(items: T[]): T[][] => items.length < 2 ? [items] : items.flatMap((item, i) => orders(items.filter((_, j) => j !== i)).map(rest => [item, ...rest]))
