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
import { csv, row as wallet } from './fixtures.test-helper'
import { Imports } from './imports'
import { createIntake } from './intake'
import cib from './providers/cib-debit-xlsx/sample.test-helper'
import * as jd from './providers/jd-shop-csv/sample.test-helper'
import * as meituan from './providers/meituan-shop-csv/sample.test-helper'
import { csvBytes, yuan } from './providers/sample.test-helper'

// One purchase in the file of a shop, of a wallet and of a bank. It has to count once, whatever comes first, and never vanish.
jest.setTimeout(120_000)

let root: string
let template: string
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-shops-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
})
afterEach(async () => {
  for (const db of open.splice(0)) {
    try { await expectSameBooks(db) } finally { await db.$disconnect() }
  }
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

type File = [name: string, bytes: Buffer]
type Booked = [day: string, name: string, cents: number, type?: string]
const jdFile = (...orders: jd.Order[]): File => ['京东.csv', csvBytes(jd.file(orders))]
const mtFile = (...orders: meituan.Order[]): File => ['美团.csv', csvBytes(meituan.file(orders))]
const wechat = (...rows: Parameters<typeof wallet>[0][]): File => ['wechat.csv', csv(rows.map((item, i) => wallet({ id: `w${i}`, ...item })))]
const alipay = (...rows: string[][]): File => ['alipay.csv', csv(rows, { alipay: true })]
const icbcColumns = ['交易日期', '摘要', '交易详情', '交易场所', '交易国家或地区简称', '钞/汇', '交易金额(收入)', '交易金额(支出)', '交易币种', '记账金额(收入)', '记账金额(支出)', '记账币种', '余额', '对方户名', '对方账户']
/** The debit card 9876 of 工商银行. */
function icbc(...rows: Booked[]): File {
  let balance = 1_000_000
  const sum = (sign: number) => yuan(Math.abs(rows.reduce((total, [, , cents]) => cents * sign > 0 ? total + cents : total, 0)))
  const sides = (cents: number) => cents > 0 ? [yuan(cents), ''] : ['', yuan(-cents)]
  return ['hisdetail.csv', csvBytes([['卡号: 1234****9876'], ['子账户类别: 活期'], icbcColumns,
    ...rows.map(([day, name, cents, type = cents < 0 ? '消费' : '退款']) => [day, type, '', name, 'CHN', '钞', '-', '-', '-', ...sides(cents), '人民币', yuan(balance += cents), '', '']),
    ['人民币合计', '', '', '', '', '', '', '', '', sum(1), sum(-1), '', '', '', '']])]
}
/** The credit card 4321 of 中信银行. What is owed is above zero. */
function citic(...rows: Booked[]): File {
  const book = utils.book_new()
  utils.book_append_sheet(book, utils.aoa_to_sheet([['本期账单明细(人民币)'], ['交易日期', '入账日期', '交易描述', '卡末四位', '交易币种', '结算币种', '交易金额', '结算金额'],
    ...rows.map(([day, name, cents]) => [day, day, name, '4321', '人民币', '人民币', yuan(-cents), yuan(-cents)])]), '示例')
  return ['账单.xls', write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer]
}
/** One account of the debit card 1357 of 兴业银行, which has one in yuan and one in Hong Kong dollars. */
function cibFile(currency: 'CNY' | 'HKD', ...rows: Booked[]): File {
  const whole = cib.cells()
  const words = { CNY: '001 活期储蓄存款 人民币', HKD: '002 活期储蓄存款 港币 现汇' }[currency]
  let balance = 1_000_000
  return [`兴业 ${currency}.xlsx`, cib.write([...whole.slice(0, 11).map(row => row[0] === '卡内账户' ? [row[0], words] : row),
    ...rows.map(([day, name, cents, type = '快捷支付']) => [`${day} 10:00:00`, day, cents < 0 ? yuan(-cents) : '', cents > 0 ? yuan(cents) : '', yuan(balance += cents), type, name, '', '', '', '手机银行', '']), whole[whole.length - 1]])]
}

async function books(...files: File[]) {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(template, join(data, 'ledger.db'))
  const db = await connect('file:' + join(data, 'ledger.db'))
  open.push(db)
  const { matching, categories, pipeline } = createIntake(db, data)
  const imports = new Imports(db, data, async (name, bytes) => ({ files: await unpack(name, bytes) }), pipeline)
  const inbox = new MatchingContributor(db, matching, pipeline, categories)
  const self = {
    db, inbox, categories,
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
  }
  await self.add(...files)
  return self
}
type Result = Awaited<ReturnType<Awaited<ReturnType<typeof books>>['result']>>

const orders = <T>(items: T[]): T[][] => items.length < 2 ? [items] : items.flatMap((item, i) => orders(items.filter((_, j) => j !== i)).map(rest => [item, ...rest]))
/** In every order, and with every file once more at the end. */
async function everyOrder(files: File[], expected: Partial<Result>) {
  for (const order of orders(files)) {
    const self = await books(...order)
    const name = order.map(([file]) => file)
    expect([name, await self.result()]).toEqual([name, { income: 0, open: [], ...expected }])
    const merged = async () => (await self.db.transaction.findMany({ where: { mergedIntoId: { not: null } } })).map(row => `${row.mergedIntoId} ${row.id}`).sort()
    expect((await self.db.matchDecision.findMany()).map(item => `${item.winnerId} ${item.loserId}`).sort()).toEqual(await merged())
    const before = await self.db.transaction.findMany({ orderBy: { id: 'asc' }, include: { postings: { select: { accountId: true, amountCents: true, effectiveAt: true }, orderBy: [{ accountId: 'asc' }, { amountCents: 'asc' }] } } })
    await self.add(...order)
    await self.add(...[...order].reverse().map(([file, bytes]): File => [file, Buffer.concat([bytes, Buffer.from(/csv$/.test(file) ? '\r\n' : '')])]).filter(([file]) => /csv$/.test(file)))
    expect([name, 'again', await self.result()]).toEqual([name, 'again', { income: 0, open: [], ...expected }])
    expect(await self.db.transaction.findMany({ orderBy: { id: 'asc' }, include: { postings: { select: { accountId: true, amountCents: true, effectiveAt: true }, orderBy: [{ accountId: 'asc' }, { amountCents: 'asc' }] } } })).toEqual(before)
  }
}

const card = '工商银行储蓄卡(9876)'
const icbcId = 'bank:工商银行:9876'
const citicId = 'bank:中信银行:4321'
const kettle: jd.Order = { day: '2026-01-05', goods: '示例电水壶', cents: 13_177, order: '300000000001' }
const lunch: meituan.Order = { day: '2026-01-06', title: '示例面馆外卖订单', cents: 2_590, paid: card, order: '400000000001' }

describe('counts once', () => {
  test('a purchase that the shop and the bank have', () => everyOrder(
    [jdFile(kettle), icbc(['2026-01-06', '京东支付-京东商城', -13_177])], { spent: 13_177, accounts: { [icbcId]: -13_177 } }))

  test('a purchase that the shop, the wallet and the bank have', () => everyOrder([
    jdFile({ ...kettle, paid: '微信-工商银行储蓄卡' }), mtFile({ ...lunch, paid: '微信支付' }),
    wechat({ date: '2026-01-05 10:00:08', label: '京东', amount: '131.77', method: card }, { date: '2026-01-06 12:00:05', label: '美团', amount: '25.90', method: card }),
    icbc(['2026-01-05', '财付通-京东', -13_177], ['2026-01-07', '财付通-美团', -2_590]),
  ], { spent: 15_767, accounts: { [icbcId]: -15_767 } }))

  test('a purchase with a credit card, beside Alipay', () => everyOrder([
    mtFile({ ...lunch, paid: '支付宝' }),
    alipay(['2026-01-06 12:00:03', '餐饮美食', '美团', '/', '示例', '支出', '25.90', '中信银行信用卡(4321)', '交易成功', 'a1', '', '']),
    citic(['2026-01-06', '支付宝-美团', -2_590]),
  ], { spent: 2_590, accounts: { [citicId]: -2_590 } }))

  test('a partial refund, which the shop prints twice', () => everyOrder([
    jdFile({ ...kettle, mark: '(已退款89.84)' }, jd.back(kettle, '2026-01-08', 8_984)),
    icbc(['2026-01-06', '京东支付-京东商城', -13_177], ['2026-01-12', '京东支付-京东商城', 8_984]),
  ], { spent: 4_193, accounts: { [icbcId]: -4_193 } }))

  test('a partial refund through the wallet', () => everyOrder([
    jdFile({ ...kettle, mark: '(已退款89.84)', paid: '微信-工商银行储蓄卡' }, jd.back({ ...kettle, paid: '微信-工商银行储蓄卡' }, '2026-01-08', 8_984)),
    wechat({ date: '2026-01-05 10:00:08', label: '京东', amount: '131.77', method: card, status: '已退款(￥89.84)', ref: 'r1' },
      { date: '2026-01-08 18:30:09', kind: '京东-退款', label: '京东', direction: '收入', amount: '89.84', method: card, status: '已退款(￥89.84)', ref: 'r1' }),
    icbc(['2026-01-05', '财付通-京东', -13_177], ['2026-01-10', '财付通-京东', 8_984]),
  ], { spent: 4_193, accounts: { [icbcId]: -4_193 } }))

  test('a full refund in two parts', () => everyOrder([
    jdFile({ ...kettle, mark: '(已全额退款)', way: '不计收支' }, jd.back(kettle, '2026-01-08', 8_984), jd.back(kettle, '2026-01-09', 4_193)),
    icbc(['2026-01-05', '京东支付-京东商城', -13_177], ['2026-01-12', '京东支付-京东商城', 8_984], ['2026-01-13', '京东支付-京东商城', 4_193]),
  ], { spent: 0, accounts: {} }))

  test('a full refund of 美团 that the bank books much later', () => everyOrder([
    mtFile(lunch, meituan.back(lunch, '2026-01-07', '400000000002')), icbc(['2026-01-06', '美团支付-美团', -2_590], ['2026-01-19', '美团支付-美团', 2_590]),
  ], { spent: 0, accounts: {} }))

  test('白条 with its repayment', () => everyOrder([
    jdFile({ ...kettle, paid: '京东白条' }, { day: '2026-01-15', shop: '京东金融', goods: '白条还款', cents: 10_000, way: '不计收支', order: '300000000009' }),
    icbc(['2026-01-16', '京东支付-白条还款', -10_000]),
  ], { spent: 13_177, accounts: { [icbcId]: -10_000, 'jd-baitiao': -3_177 } }))

  test('月付 with its refund and its repayment through the wallet', () => everyOrder([
    mtFile({ ...lunch, paid: '美团月付' }, meituan.back({ ...lunch, paid: '美团月付' }, '2026-01-07', '400000000002', 590),
      { day: '2026-01-15', type: '还款', title: '【美团月付】主动还款2026年1月账单', cents: 2_000, paid: '微信支付', order: '400000000003' }),
    wechat({ date: '2026-01-15 12:00:02', label: '美团', amount: '20.00', method: card }), icbc(['2026-01-16', '财付通-美团', -2_000]),
  ], { spent: 2_000, accounts: { [icbcId]: -2_000 } }))

  test('a repayment that the bank books as the repayment of a card', () => everyOrder([
    jdFile({ ...kettle, paid: '京东白条' }, { day: '2026-01-15', shop: '京东金融', goods: '白条还款', cents: 13_177, way: '不计收支', order: '300000000009' }),
    icbc(['2026-01-15', '京东白条', -13_177, '还款']),
  ], { spent: 13_177, accounts: { [icbcId]: -13_177 } }))

  test('白条 and 月付 are debts on the page', async () => {
    const { db } = await books(jdFile({ ...kettle, paid: '京东白条' }), mtFile({ ...lunch, paid: '美团月付' }))
    const state = await new MetricsService(db).read()
    const accounts = await Promise.all(state.accounts.map(account => state.accountSummary(account, '2026-01-31')))
    expect(accounts.map(({ name, group, balance }) => [name, group, balance.cents]).sort()).toEqual([['京东白条', 'credit', -13_177], ['美团月付', 'credit', -2_590]])
  })

  test('how it was paid stands on the page only while no account says it', async () => {
    const self = await books(jdFile(kettle, { ...kettle, order: '300000000002', cents: 4_500, paid: '亲密卡' }))
    expect((await self.view()).map(item => [item.amountCents, item.method]).sort()).toEqual([[13_177, null], [4_500, '亲密卡']])
  })

  test('two equal orders on one day', () => everyOrder([
    jdFile(kettle, { ...kettle, order: '300000000002' }), icbc(['2026-01-05', '京东支付-京东商城', -13_177], ['2026-01-06', '京东支付-京东商城', -13_177]),
  ], { spent: 26_354, accounts: { [icbcId]: -26_354 } }))

  test('two equal orders in the same second, one with the wallet and one with the card', () => everyOrder([
    jdFile(kettle, { ...kettle, order: '300000000002', paid: '微信-工商银行储蓄卡' }), wechat({ date: '2026-01-05 10:00:08', label: '京东', amount: '131.77', method: card }),
    icbc(['2026-01-05', '财付通-京东', -13_177], ['2026-01-06', '京东支付-京东商城', -13_177]),
  ], { spent: 26_354, accounts: { [icbcId]: -26_354 } }))

  test('equal orders on following days, booked late', () => everyOrder([
    jdFile({ ...kettle, day: '2026-01-05' }, { ...kettle, day: '2026-01-08', order: '300000000002' }),
    icbc(['2026-01-08', '京东支付-京东商城', -13_177], ['2026-01-11', '京东支付-京东商城', -13_177]),
  ], { spent: 26_354, accounts: { [icbcId]: -26_354 } }))

  test('an order paid in two parts that the shop lists one by one', () => everyOrder([
    jdFile({ ...kettle, cents: 3_000 }, { ...kettle, day: '2026-01-07', cents: 10_177 }),
    icbc(['2026-01-05', '京东支付-京东商城', -3_000], ['2026-01-07', '京东支付-京东商城', -10_177]),
  ], { spent: 13_177, accounts: { [icbcId]: -13_177 } }))

  test('a payment that only the shop has', () => everyOrder([
    jdFile(kettle, { ...kettle, paid: '京东白条', day: '2026-01-07', cents: 500, order: '300000000002' }), mtFile(lunch, { ...lunch, paid: '美团余额', cents: 300, order: '400000000003' }),
  ], { spent: 13_177 + 500 + 2_590 + 300, accounts: { [icbcId]: -15_767, 'jd-baitiao': -500, 'meituan-balance': -300 } }))

  test('other payments of the same amount stay', () => everyOrder([
    jdFile({ ...kettle, paid: '京东白条' }), icbc(['2026-01-05', '京东支付-京东商城', -13_177], ['2026-01-05', '示例商店', -13_177]),
  ], { spent: 39_531, accounts: { [icbcId]: -26_354, 'jd-baitiao': -13_177 } }))

  test('equal orders of which the bank has only one', () => everyOrder([
    jdFile(kettle, { ...kettle, order: '300000000002' }), icbc(['2026-01-05', '京东支付-京东商城', -13_177]),
  ], { spent: 26_354, accounts: { [icbcId]: -26_354 } }))

  test('an order that comes later and fits better takes the payment back', () => everyOrder([
    jdFile(kettle), ['京东 2.csv', csvBytes(jd.file([{ ...kettle, day: '2026-01-08', order: '300000000002' }]))], icbc(['2026-01-08', '京东支付-京东商城', -13_177]),
  ], { spent: 26_354, accounts: { [icbcId]: -26_354 } }))

  test('the payment goes to the closest order', async () => {
    for (const order of orders([jdFile(kettle, { ...kettle, day: '2026-01-08', order: '300000000002' }), icbc(['2026-01-08', '京东支付-京东商城', -13_177])])) {
      const views = await (await books(...order)).view()
      expect(views.map(view => [view.channel, view.effectiveAt.slice(0, 10), view.order!.number])).toEqual([['jd_shop', '2026-01-05', '300000000001'], ['icbc_debit', '2026-01-08', '300000000002']])
    }
  })

  test('a payment through the other wallet is another one', () => everyOrder([
    jdFile({ ...kettle, paid: '微信-工商银行储蓄卡' }), alipay(['2026-01-05 10:00:03', '日用百货', '京东', '/', '示例', '支出', '131.77', '余额宝', '交易成功', 'a1', '', '']),
  ], { spent: 26_354, accounts: { 'alipay-balance': -13_177 }, open: ['unknown_funding_account 13177'] }))

  test('a refund that the bank prints as income', () => everyOrder([
    jdFile(kettle, jd.back(kettle, '2026-01-08', 13_177)), icbc(['2026-01-05', '京东支付-京东商城', -13_177], ['2026-01-10', '网银在线', 13_177, '网转']),
  ], { spent: 0, accounts: {} }))

  test('the payment of the bank is shown, also when both print one name', async () => {
    // Several, because the other pairs go by the ids of the rows.
    const amounts = [100, 200, 300, 400, 500, 600]
    for (const order of orders([jdFile(...amounts.map(cents => ({ ...kettle, shop: '京东平台商户', cents, order: `30000000000${cents}` }))), icbc(...amounts.map((cents): Booked => ['2026-01-05', '京东支付-京东', -cents]))])) {
      expect((await (await books(...order)).view()).map(view => [view.channel, view.mergedCopies.map(copy => copy.channel)])).toEqual(amounts.map(() => ['icbc_debit', ['jd_shop']]))
    }
  })

  test('without an account that is known, the amount counts and the account is asked', () => everyOrder([
    jdFile({ ...kettle, paid: '微信-工商银行储蓄卡' }),
  ], { spent: 13_177, accounts: {}, open: ['unknown_funding_account 13177'] }))
})

describe('asks when it is not sure', () => {
  const ask = 'possible_same_payment'
  test('an order paid in two parts that the shop lists as one', async () => {
    const files = [jdFile(kettle), icbc(['2026-01-05', '京东支付-京东商城', -3_000], ['2026-01-06', '京东支付-京东商城', -10_177])]
    await everyOrder(files, { spent: 13_177, accounts: { [icbcId]: -13_177 }, open: [`${ask} 13177`] })
    for (const [action, spent] of [['not_charged', 13_177], ['captured', 26_354]] as const) {
      const self = await books(...files)
      await self.answer(13_177, action)
      const answered = { spent, income: 0, accounts: { [icbcId]: -spent }, open: [] }
      expect(await self.result()).toEqual(answered)
      await self.add(...files.map(([name, bytes]): File => [name, Buffer.concat([bytes, Buffer.from('\r\n')])]))
      expect(await self.result()).toEqual(answered)
    }
  })

  test('two orders in one payment', () => everyOrder([
    jdFile(kettle, { ...kettle, cents: 1_000, order: '300000000002' }), icbc(['2026-01-05', '京东支付-京东商城', -14_177]),
  ], { spent: 14_177, accounts: { [icbcId]: -14_177 }, open: [`${ask} 1000`, `${ask} 13177`] }))

  test('a discount of the bank, with the refund of it', () => everyOrder([
    jdFile(kettle, jd.back(kettle, '2026-01-08', 13_177)), icbc(['2026-01-05', '京东支付-京东商城', -12_177], ['2026-01-10', '京东支付-京东商城', 12_177]),
  ], { spent: 0, accounts: {}, open: [`${ask} 13177`, `${ask} 13177`] }))

  test('a card that books only what is left after the refund', () => everyOrder([
    jdFile({ ...kettle, mark: '(已退款89.84)' }, jd.back(kettle, '2026-01-05', 8_984)), icbc(['2026-01-06', '京东支付-京东商城', -4_193]),
  ], { spent: 4_193, accounts: { [icbcId]: -4_193 }, open: [`${ask} 13177`, `${ask} 8984`] }))

  test('the same amount on the same card under a name that says nothing', () => everyOrder([
    jdFile(kettle), icbc(['2026-01-05', '示例支付公司', -13_177]),
  ], { spent: 13_177, accounts: { [icbcId]: -13_177 }, open: [`${ask} 13177`] }))

  test('a row whose direction nobody knows', async () => {
    const files = [jdFile({ ...kettle, way: '不计收支' })]
    await everyOrder(files, { spent: 0, accounts: {}, open: ['unknown_direction 13177'] })
    const self = await books(...files)
    await self.answer(13_177, 'captured')
    expect(await self.result()).toEqual({ spent: 13_177, income: 0, accounts: { [icbcId]: -13_177 }, open: [] })
  })

  test('a payment by somebody else', () => everyOrder([jdFile({ ...kettle, paid: '亲密卡' })], { spent: 0, accounts: {}, open: ['paid_by_other 13177'] }))

  test('the answer 是另一笔 does not keep the real payment out later', async () => {
    const self = await books(jdFile(kettle), icbc(['2026-01-05', '京东支付-京东商城', -3_000]))
    await self.answer(13_177, 'captured')
    expect(await self.result()).toMatchObject({ spent: 16_177, open: [] })
    await self.add(icbc(['2026-01-05', '京东支付-京东商城', -3_000], ['2026-01-06', '京东支付-京东商城', -13_177]))
    expect(await self.result()).toMatchObject({ spent: 16_177, accounts: { [icbcId]: -16_177 }, open: [] })
  })
})

describe('keeps what the owner did', () => {
  const files = { shop: jdFile({ ...kettle, paid: '微信-工商银行储蓄卡' }), wallet: wechat({ date: '2026-01-05 10:00:08', label: '京东', amount: '131.77', method: card }), bank: icbc(['2026-01-05', '财付通-京东', -13_177]) }

  test.each([['the payment', 'wallet', ['bank', 'shop']], ['the payment, shop next', 'wallet', ['shop', 'bank']], ['the row of the shop', 'shop', ['bank', 'wallet']]] as const)('category and note of %s', async (_, first, rest) => {
    const self = await books(files[first])
    const [entry] = await self.view()
    await self.categories.patch(entry.id, { categoryId: 'food-1', note: '示例备注' })
    const chosen = (await self.view())[0].categoryId
    for (const name of rest) await self.add(files[name])
    const [view, ...others] = await self.view()
    expect(others).toEqual([])
    expect(view).toMatchObject({ categoryId: chosen, categorySource: 'user', note: '示例备注', channel: 'wechat', counterparty: '京东',
      order: { shop: '京东', seller: '示例旗舰店', goods: '示例电水壶', number: '300000000001' } })
    expect(view.mergedCopies.map(copy => copy.channel).sort()).toEqual(['icbc_debit', 'jd_shop'])
  })

  test('the matches, and the payment that was shown', async () => {
    const self = await books(files.wallet, files.bank)
    const [before] = await self.view()
    const match = await self.db.matchDecision.findFirstOrThrow()
    await self.merge(match.winnerId, match.loserId)
    await self.add(files.shop)
    expect(await self.db.matchDecision.findUnique({ where: { id: match.id } })).toMatchObject({ status: 'confirmed', winnerId: match.winnerId })
    expect((await self.view()).map(view => view.id)).toEqual([before.id])
  })

  test.each([['taken apart stays apart', [0, 1]], ['taken apart stays apart, bank later', [1, 0]]])('%s, and can be joined again', async (_, order) => {
    const pair = [jdFile(kettle), icbc(['2026-01-06', '京东支付-京东商城', -13_177])]
    const self = await books(...order.map(i => pair[i]))
    const [view] = await self.view()
    await self.part(view.id, view.mergedCopies[0].id)
    const apart = { spent: 26_354, income: 0, accounts: { [icbcId]: -26_354 }, open: [] }
    expect(await self.result()).toEqual(apart)
    await self.add(...pair.map(([name, bytes]): File => [name, Buffer.concat([bytes, Buffer.from('\r\n')])]))
    expect(await self.result()).toEqual(apart)
    await self.merge(view.mergedCopies[0].id, view.id)
    expect(await self.result()).toMatchObject({ spent: 13_177, accounts: { [icbcId]: -13_177 } })
  })

  test('a match of the owner follows the payment when the wallet takes its place', async () => {
    const self = await books(files.shop, icbc(['2026-01-05', '财付通-示例支付公司', -13_177]))
    const [a, b] = await self.view()
    await self.merge(a.id, b.id)
    expect(await self.result()).toEqual({ spent: 13_177, income: 0, accounts: { [icbcId]: -13_177 }, open: [] })
    await self.add(files.wallet)
    expect(await self.result()).toEqual({ spent: 13_177, income: 0, accounts: { [icbcId]: -13_177 }, open: [] })
    expect((await self.view())[0].mergedCopies.length).toBe(2)
  })

  test('a payment that was added by hand joins whatever file comes first', async () => {
    for (const order of [files, { shop: jdFile(kettle), bank: icbc(['2026-01-05', '京东支付-京东商城', -13_177]) }].flatMap(pair => orders([pair.shop, pair.bank]))) {
      const self = await books()
      await self.db.account.create({ data: { id: icbcId, name: '工商银行 9876', kind: 'bank' } })
      await self.db.transaction.create({ data: { id: 'manual:1', kind: 'expense', state: 'posted', effectiveAt: '2026-01-05', amountCents: 13_177n, currency: 'CNY', counterparty: '京东', description: '京东',
        postings: { create: { id: 'manual:1:0', accountId: icbcId, amountCents: -13_177n, currency: 'CNY', effectiveAt: '2026-01-05' } } } })
      for (const file of order) {
        await self.add(file)
        expect((await self.result()).spent).toBe(13_177)
      }
      expect((await self.view()).map(view => view.mergedCopies.length)).toEqual([2])
    }
  })

  test('a refund that only the shop has stays with the purchase, joined or not', async () => {
    const shop = jdFile(kettle, jd.back(kettle, '2026-01-08', 8_984))
    const bank = icbc(['2026-01-06', '京东支付-京东商城', -13_177])
    await everyOrder([shop, bank], { spent: 4_193, accounts: { [icbcId]: -4_193 } })
    for (const order of orders([shop, bank])) {
      const self = await books(...order)
      const [purchase] = await self.view({ kind: 'expense' })
      const parent = async () => (await self.db.transaction.findFirstOrThrow({ where: { kind: 'refund' } })).parentId
      expect(await parent()).toBe(purchase.id)
      await self.part(purchase.id, purchase.mergedCopies[0].id)
      expect(await parent()).toBe(purchase.mergedCopies[0].id)
      await self.merge(purchase.id, purchase.mergedCopies[0].id)
      expect(await parent()).toBe(purchase.id)
    }
  })

  test('a refund without a number keeps to the one purchase that it can mean', async () => {
    const title = { ...lunch, paid: '美团月付' }
    const more = { ...title, day: '2026-01-07', cents: 3_000, order: '400000000002' }
    const parentOf = async (cents: number) => {
      const { db } = await books(mtFile(title, more, meituan.back(title, '2026-01-08', '400000000003', cents)))
      const { parentId, reason } = await db.transaction.findFirstOrThrow({ where: { kind: 'refund' } })
      return [parentId && Number((await db.transaction.findUniqueOrThrow({ where: { id: parentId } })).amountCents), reason]
    }
    expect(await parentOf(500)).toEqual([null, 'unlinked_refund'])
    expect(await parentOf(2_590)).toEqual([2_590, null])
    expect(await parentOf(2_800)).toEqual([3_000, null])
  })

  test('the shop knows the purchase of a refund better than the name at the bank', async () => {
    const lamp: jd.Order = { ...kettle, day: '2026-01-04', goods: '示例台灯', cents: 20_000, order: '300000000002' }
    const shop = jdFile(lamp, kettle, jd.back(kettle, '2026-01-08', 5_000))
    // By its name the bank would take the lamp.
    const bank = icbc(['2026-01-04', '京东支付-京东商城', -20_000], ['2026-01-05', '京东支付-京东到家', -13_177], ['2026-01-09', '京东支付-京东商城', 5_000])
    for (const order of orders([shop, bank])) {
      const self = await books(...order)
      for (let round = 0; round < 2; round++) {
        const refund = await self.db.transaction.findFirstOrThrow({ where: { mergedIntoId: null, kind: 'refund' }, include: { parent: true } })
        expect([round, Number(refund.parent!.amountCents), refund.reason]).toEqual([round, 13_177, null])
        await self.add([bank[0], Buffer.concat([bank[1], Buffer.from('\r\n')])])
      }
    }
  })

  test('a refund finds its purchase by the order, not by the only name that the bank prints', async () => {
    const lamp: jd.Order = { ...kettle, day: '2026-01-04', goods: '示例台灯', cents: 20_000, order: '300000000002' }
    const shop = jdFile(lamp, kettle, jd.back(kettle, '2026-01-08', 5_000))
    const bank = icbc(['2026-01-04', '京东支付-京东商城', -20_000], ['2026-01-05', '京东支付-京东商城', -13_177], ['2026-01-09', '京东支付-京东商城', 5_000])
    for (const order of orders([shop, bank])) {
      const self = await books(...order)
      const rows = await self.db.transaction.findMany({ where: { mergedIntoId: null } })
      const parent = rows.find(row => row.id === rows.find(row => row.kind === 'refund')!.parentId)!
      expect(Number(parent.amountCents)).toBe(13_177)
      const view = (await self.view({ kind: 'refund' }))[0]
      expect(view.reason).toBe(null)
      // Apart again, the refund of the bank knows nothing, and the one of the shop still has its own purchase.
      await self.part(view.id, view.mergedCopies[0].id)
      expect(await self.db.transaction.findUnique({ where: { id: view.id } })).toMatchObject({ parentId: null, reason: 'unlinked_refund' })
    }
  })
})

describe('the answer 是另一笔 holds until the owner changes it', () => {
  const asked = 'possible_same_payment'
  const again = (file: string) => `你回答过「是另一笔」。但「${file}」里，同样金额的那一笔写着同一个商家，看来是同一笔。现在仍按你的回答，记两笔。`
  const other = (file: File): File => [file[0].replace('.', ' 2.'), Buffer.concat([file[1], Buffer.from('\r\n')])]
  const weCard = '微信-工商银行储蓄卡'
  const purchase = { shop: jdFile({ ...kettle, paid: weCard }), bank: icbc(['2026-01-05', '财付通-示例支付公司', -13_177]),
    wallet: wechat({ date: '2026-01-05 10:00:08', label: '京东', amount: '131.77', method: card }) }
  /** A case: what is asked first, the file that speaks against the answer, and the sums of both answers. */
  const cases = {
    'a purchase': { ...purchase, cents: 13_177, two: { spent: 26_354 }, one: { spent: 13_177 } },
    'a partial refund': {
      shop: jdFile({ ...kettle, mark: '(已退款89.84)', paid: weCard }, jd.back({ ...kettle, paid: weCard }, '2026-01-08', 8_984)), bank: purchase.bank, wallet: purchase.wallet,
      cents: 13_177, two: { spent: 26_354 - 8_984 }, one: { spent: 13_177 - 8_984 },
    },
    '白条 and its repayment': {
      shop: jdFile({ ...kettle, paid: '京东白条' }, { day: '2026-01-15', shop: '京东金融', goods: '白条还款', cents: 10_000, way: '不计收支', paid: '微信支付', order: '300000000009' }),
      bank: icbc(['2026-01-15', '财付通-示例支付公司', -10_000]), wallet: wechat({ date: '2026-01-15 10:00:02', label: '京东', amount: '100.00', method: card }),
      cents: 10_000, two: { spent: 23_177 }, one: { spent: 13_177 },
    },
    '月付 and its repayment': {
      shop: mtFile({ ...lunch, paid: '美团月付' }, { day: '2026-01-15', type: '还款', title: '【美团月付】主动还款2026年1月账单', cents: 2_000, paid: '微信支付', order: '400000000003' }),
      bank: icbc(['2026-01-15', '财付通-示例支付公司', -2_000]), wallet: wechat({ date: '2026-01-15 12:00:02', label: '美团', amount: '20.00', method: card }),
      cents: 2_000, two: { spent: 4_590 }, one: { spent: 2_590 },
    },
  }
  type Case = typeof cases[keyof typeof cases]
  const questions = async (self: Awaited<ReturnType<typeof books>>) => (await self.inbox.list()).filter(item => item.actions.some(action => /是另一笔/.test(action.label)))
  /** Answered 是另一笔, and then the file comes that says otherwise. */
  async function contradicted({ shop, bank, wallet, cents, two }: Case, bankFirst = false) {
    const self = await books(...bankFirst ? [bank, shop] : [shop, bank])
    // The refund of a purchase waits with it.
    expect((await questions(self)).map(item => item.detail)).toEqual(two.spent === 26_354 - 8_984 ? [asked, asked] : [asked])
    await self.answer(cents, 'captured')
    expect(await questions(self)).toEqual([])
    expect(await self.result()).toMatchObject(two)
    await self.add(wallet)
    return self
  }

  describe.each(Object.entries(cases))('%s', (_, it) => {
    test('without an answer every order of the files counts once', async () => {
      for (const order of orders([it.shop, it.bank, it.wallet])) {
        const self = await books(...order)
        expect([await self.result(), await questions(self)]).toMatchObject([it.one, []])
      }
    })

    test.each([['the shop first', false], ['the bank first', true]])('a later file does not overrule it but asks once, %s', async (_, bankFirst) => {
      const self = await contradicted(it, bankFirst)
      for (const more of [[], [it.wallet], [other(it.wallet), other(it.shop), other(it.bank)]]) {
        await self.add(...more)
        expect(await self.result()).toMatchObject(it.two)
        expect((await questions(self)).map(item => [item.detail, item.transactions.map(row => row.amountCents), item.actions.map(action => action.label)]))
          .toEqual([[again('wechat.csv'), [it.cents], ['是另一笔，以后不再问', '是同一笔，只记一笔']]])
        // The figures say that something is open.
        expect((await new MetricsService(self.db).read()).totals({ from: '2026-01-01', to: '2026-01-31' }).expense).toMatchObject({ partial: true, reasons: expect.arrayContaining(['unresolved_rows']) })
      }
    })

    test('是同一笔 joins them, and taking them apart again is no new question', async () => {
      const self = await contradicted(it)
      const before = await self.result()
      await self.answer(it.cents, 'not_charged')
      const fresh = await (await books(it.shop, it.bank, it.wallet)).result()
      expect(await self.result()).toEqual(fresh)
      await self.add(it.wallet, other(it.wallet), other(it.shop), other(it.bank))
      expect(await self.result()).toEqual(fresh)
      const joined = await self.db.matchDecision.findFirstOrThrow({ where: { status: 'confirmed' } })
      await self.part(joined.winnerId, joined.loserId)
      await self.add(other(other(it.wallet)))
      expect([await self.result(), await questions(self)]).toMatchObject([{ ...it.two, accounts: before.accounts }, []])
    })

    test('是另一笔 once more is lasting', async () => {
      const self = await contradicted(it)
      await self.answer(it.cents, 'captured')
      const after = await self.result()
      expect(after).toMatchObject(it.two)
      expect(await questions(self)).toEqual([])
      for (const file of [it.wallet, other(it.wallet), other(it.shop), other(it.bank), other(other(it.wallet))]) {
        await self.add(file)
        expect(await self.result()).toEqual(after)
      }
      // By hand they can still be joined.
      const [row] = await self.db.matchDecision.findMany({ where: { status: 'undone' } })
      await self.merge(row.loserId, (await self.db.transaction.findUniqueOrThrow({ where: { id: row.winnerId } })).mergedIntoId ?? row.winnerId)
      expect(await self.result()).toMatchObject(it.one)
    })

    test.each(['the order', 'the payment'])('hidden %s: the answer holds without a question, which comes when it is shown again', async which => {
      const self = await contradicted(it)
      const row = (await questions(self))[0].transactions[0]
      const payment = await self.db.transaction.findFirstOrThrow({ where: { sourceRecord: { source: 'wechat' } } })
      const transactionId = which === 'the order' ? row.id : payment.id
      await self.db.hiddenTransaction.create({ data: { transactionId, hiddenAt: new Date() } })
      expect([await self.result(), await questions(self)]).toMatchObject([it.two, []])
      await self.db.hiddenTransaction.update({ where: { transactionId }, data: { hiddenAt: null } })
      expect(await questions(self)).toHaveLength(1)
    })
  })

  test('a payment that was not in the books when it was given is joined unasked', async () => {
    const self = await books(purchase.shop, purchase.bank)
    await self.answer(13_177, 'captured')
    await self.add(purchase.shop, citic(['2026-01-05', '京东支付-京东商城', -13_177]))
    expect([await self.result(), await questions(self)]).toMatchObject([{ spent: 26_354, accounts: { [icbcId]: -13_177, [citicId]: -13_177 } }, []])
  })
})

// Any orders, payments and answers in any order of the files. An answer is only ever overruled by a payment that was not in the books when it was given.
test.each(Array.from({ length: 24 }, (_, i) => i + 1))('no answer about a shop goes unseen, %i', async seed => {
  let state = seed
  const pick = (n: number) => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return Math.floor(((state ^ state >>> 13) >>> 0) / 2 ** 32 * n) }
  const day = (n: number) => `2026-01-${String(n).padStart(2, '0')}`
  const buys = Array.from({ length: 6 }, (_, i) => ({ i, day: 5 + pick(6), cents: [1_000, 2_000][pick(2)], through: pick(3) > 0, known: pick(5) === 0, listed: pick(5) > 0 }))
  const files: File[] = [
    jdFile(...buys.filter(buy => buy.listed).map((buy): jd.Order => ({ ...kettle, day: day(buy.day), cents: buy.cents, order: `30000000010${buy.i}`, ...(buy.through && { paid: '微信-工商银行储蓄卡' }) }))),
    icbc(...buys.map((buy): Booked => [day(buy.day + pick(2)), `${buy.through ? '财付通' : '网上支付'}-${buy.known ? '京东' : '示例支付公司'}`, -buy.cents]).sort((a, b) => a[0].localeCompare(b[0]))),
    wechat(...buys.filter(buy => buy.through).map(buy => ({ date: `${day(buy.day)} 10:00:0${buy.i}`, label: '京东', amount: (buy.cents / 100).toFixed(2), method: card }))),
  ]
  // The file that names the shop comes last in most cases, because it can speak against an answer then.
  if (pick(3)) files.splice(0, 2, ...(pick(2) ? [files[1], files[0]] : [files[0], files[1]]))
  else files.sort(() => pick(2) - 0.5)
  const self = await books()
  /** Orders that the owner called another payment, with everything that was in the books then. */
  const said = new Map<string, Set<string>>()
  const check = async () => {
    const rows = await self.db.transaction.findMany({ include: { sourceRecord: true } })
    const byId = new Map(rows.map(row => [row.id, row]))
    const open = (await self.inbox.list()).filter(item => item.detail.startsWith('你回答过')).map(item => item.transactions[0].id).sort()
    expect(open).toEqual(rows.filter(row => row.reason === 'answer_contradicted').map(row => row.id).sort())
    for (const [id, then] of said) {
      const row = byId.get(id)!
      expect(row.state).toBe('posted')
      const payment = rows.filter(other => row.mergedIntoId && (other.id === row.mergedIntoId || other.mergedIntoId === row.mergedIntoId) && other.sourceRecord?.source !== 'jd_shop')
      expect(payment.filter(other => then.has(other.id)).map(other => other.id)).toEqual([])
    }
  }
  for (const file of [...files, ...files]) {
    await self.add(file)
    await check()
    for (let question; (question = (await self.inbox.list()).find(item => item.detail === 'possible_same_payment' && !said.has(item.transactions[0].id))) && pick(4);) {
      const { id } = question.transactions[0]
      const action = pick(3) ? 'captured' : 'not_charged'
      const then = new Set((await self.db.transaction.findMany({ select: { id: true } })).map(row => row.id))
      await self.inbox.act(question.id, { action })
      if (action === 'captured') said.set(id, then)
      await check()
    }
  }
  for (let question; (question = (await self.inbox.list()).find(item => item.detail.startsWith('你回答过')));) {
    const { id } = question.transactions[0]
    const before = await self.result()
    const action = pick(2) ? 'captured' : 'not_charged'
    await self.inbox.act(question.id, { action })
    if (action === 'captured') expect((await self.result()).spent).toBe(before.spent)
    else {
      said.delete(id)
      expect((await self.result()).spent).toBe(before.spent! - question.transactions[0].amountCents)
    }
    await check()
  }
  const end = await self.result()
  await self.add(...files)
  expect(await self.result()).toEqual(end)
})

describe('beside an account in another currency', () => {
  const cibId = 'bank:兴业银行:1357'
  const order: jd.Order = { ...kettle, paid: '兴业银行储蓄卡(1357)' }

  test('a payment of the same number in Hong Kong dollars is not the one of the shop', () => everyOrder([
    jdFile(order), cibFile('HKD', ['2026-01-05', '京东支付-京东商城', -13_177]),
  ], { spent: 13_177, accounts: { [cibId]: -13_177, [`${cibId}:HKD`]: -13_177 } }))

  test('the shop takes the payment in yuan, although the one in Hong Kong dollars is closer', () => everyOrder([
    jdFile(order), cibFile('HKD', ['2026-01-05', '京东支付-京东商城', -13_177]), cibFile('CNY', ['2026-01-07', '京东支付-京东商城', -13_177]),
  ], { spent: 13_177, accounts: { [cibId]: -13_177, [`${cibId}:HKD`]: -13_177 } }))

  test('the repayment of 白条 is no half of an exchange', () => everyOrder([
    jdFile({ ...kettle, paid: '京东白条' }, { day: '2026-01-15', shop: '京东金融', goods: '白条还款', cents: 13_177, way: '不计收支', paid: order.paid, order: '300000000009' }),
    cibFile('CNY', ['2026-01-15', '京东支付-白条还款', -13_177]), cibFile('HKD', ['2026-01-15', '示例银行', 14_000, '结汇']),
  ], { spent: 13_177, accounts: { [cibId]: -13_177, [`${cibId}:HKD`]: 14_000, 'in-transit': -14_000 }, open: ['unknown_transfer_counterpart 14000'] }))

  describe('the answer 是自己换汇 holds until the owner changes it', () => {
    const hkdId = `${cibId}:HKD`
    const hkd = cibFile('HKD', ['2026-01-11', '示例银行', 540_000, '结汇'])
    const taken = (more: Parameters<typeof wallet>[0] = {}) => wechat({ date: '2026-01-10 10:00:03', label: '示例公司', amount: '5000.00', method: '兴业银行储蓄卡(1357)', ...more })
    const other = (file: File): File => [file[0].replace('.', ' 2.'), file[0].includes('xlsx') ? file[1] : Buffer.concat([file[1], Buffer.from('\r\n')])]
    /** linked: the two would be joined if nobody had said that it is an exchange. */
    const cases: Record<string, { yuan: Booked[]; file: File; linked: boolean; kept: object; one: object }> = {
      'a payment that the bank does not name': { yuan: [['2026-01-10', '示例公司', -500_000, '示例摘要']], file: taken(), linked: false, kept: { spent: 500_000, income: 0 }, one: { spent: 500_000, income: 0 } },
      'a payment that the bank books for the wallet': { yuan: [['2026-01-10', '财付通-示例支付公司', -500_000, '示例摘要']], file: taken(), linked: true, kept: { spent: 500_000, income: 0 }, one: { spent: 500_000, income: 0 } },
      'a payment booked three days later': { yuan: [['2026-01-10', '财付通-示例支付公司', -500_000, '示例摘要']], file: taken({ date: '2026-01-07 10:00:03' }), linked: true, kept: { spent: 500_000, income: 0 }, one: { spent: 500_000, income: 0 } },
      'a payment that Alipay has': { yuan: [['2026-01-10', '支付宝-示例公司', -500_000, '示例摘要']], linked: true, kept: { spent: 500_000, income: 0 }, one: { spent: 500_000, income: 0 },
        file: alipay(['2026-01-10 10:00:03', '日用百货', '示例公司', '', '示例商品', '支出', '5000.00', '兴业银行储蓄卡(1357)', '交易成功', 'a1', '', '']) },
    }
    const asked = async (self: Awaited<ReturnType<typeof books>>) => (await self.inbox.list()).filter(item => item.detail.startsWith('你回答过「是自己换汇」'))
    /** Uploads the files and says yes as soon as the ledger asks. */
    async function answered(list: File[]) {
      const self = await books()
      for (const file of list) {
        await self.add(file)
        if ((await self.inbox.list()).some(item => item.detail === 'possible_exchange')) await self.answer(540_000, 'exchange')
      }
      return self
    }
    const sides = async (self: Awaited<ReturnType<typeof books>>) => (await self.db.ownerCorrection.count({ where: { field: 'exchange' } }))

    describe.each(Object.entries(cases))('%s', (_, { yuan, file, linked, kept, one }) => {
      const bank = cibFile('CNY', ...yuan)
      const contradicted = () => answered([bank, hkd, file])

      test('every order of the files asks once, or never if the two were one payment before', async () => {
        for (const order of orders([bank, hkd, file])) {
          const self = await answered(order)
          const known = linked && order[2] !== file
          for (const more of [[], order, order.map(other)]) {
            await self.add(...more)
            expect([await asked(self), await sides(self)].map(item => Array.isArray(item) ? item.length : item)).toEqual(known ? [0, 0] : [1, 2])
            expect(await self.result()).toMatchObject(known ? one : kept)
          }
        }
      })

      test('the question names the file and both rows, and the month is incomplete', async () => {
        const self = await contradicted()
        const [item, ...more] = await asked(self)
        expect(more).toEqual([])
        expect(item).toMatchObject({ type: 'unresolved', month: '2026-01', detail: `你回答过「是自己换汇」。但「${file[0]}」里有一笔 ¥5,000.00，是同一张卡、同样的金额，看来是同一笔钱。现在两笔都先照原样记着。` })
        expect(item.transactions.map(row => [row.kind, row.amountCents])).toEqual([['expense', 500_000], ['transfer', 500_000]])
        expect(item.actions.map(({ id, label }) => [id, label])).toEqual([['exchange', '是两笔，以后不再问'], ['no_exchange', '是同一笔，不是换汇']])
        const spending = async () => (await new MetricsService(self.db).read()).totals({ from: '2026-01-01', to: '2026-01-31' }).expense
        expect(await spending()).toMatchObject({ cents: 500_000, partial: true, reasons: expect.arrayContaining(['unresolved_rows']) })
        await expect(self.inbox.act(item.id, { action: 'captured' })).rejects.toThrow('Invalid')
        await self.inbox.act(item.id, { action: 'exchange' })
        expect((await spending()).reasons).not.toContain('unresolved_rows')
      })

      test('是两笔 keeps the exchange and the payment for good', async () => {
        const self = await contradicted()
        const before = await self.result()
        await self.answer(500_000, 'exchange')
        const after = await self.result()
        expect(after).toEqual({ ...before, open: [] })
        for (const more of [bank, hkd, file, other(file), other(bank), other(other(file))]) {
          await self.add(more)
          expect([await self.result(), await sides(self)]).toEqual([after, 2])
        }
        // By hand they can still be joined, and then it was no exchange.
        const { winnerId, loserId } = await self.db.matchDecision.findFirstOrThrow({ where: { status: 'undone' } })
        await self.merge(winnerId, loserId)
        expect([await self.result(), await sides(self)]).toMatchObject([one, 0])
      })

      test('是同一笔 joins them, and the yes no longer counts', async () => {
        const self = await contradicted()
        await self.answer(500_000, 'no_exchange')
        const after = await self.result()
        expect(after).toMatchObject({ ...one, accounts: { [cibId]: -500_000, [hkdId]: 540_000, 'in-transit': -540_000 }, open: ['unknown_transfer_counterpart 540000'] })
        expect(await sides(self)).toBe(0)
        if (linked) expect(after).toEqual(await (await books(file, bank, hkd)).result())
        for (const more of [bank, hkd, file, other(file), other(hkd), other(bank)]) {
          await self.add(more)
          expect(await self.result()).toEqual(after)
        }
      })

      test('a bank row of its own explains the payment, before or after the question', async () => {
        const both = cibFile('CNY', ...yuan, ['2026-01-10', file[0] === 'alipay.csv' ? '支付宝-示例公司' : '财付通-示例公司', -500_000, '快捷支付'])
        for (const list of [[bank, hkd, both, file], [bank, hkd, file, both]]) {
          const self = await answered(list)
          expect([await asked(self), await sides(self)]).toEqual([[], 2])
          expect(await self.result()).toMatchObject({ ...kept, open: [] })
          expect(await self.db.transaction.count({ where: { mergedIntoId: { not: null } } })).toBe(1)
        }
      })

      test.each(['expense', 'transfer'])('a hidden %s is not shown in the question', async kind => {
        const self = await contradicted()
        const before = await self.result()
        const { id: transactionId } = await self.db.transaction.findFirstOrThrow({ where: { kind, currency: 'CNY' } })
        await self.db.hiddenTransaction.create({ data: { transactionId, hiddenAt: new Date() } })
        expect([await asked(self), (await self.result()).spent]).toEqual([[], before.spent])
        await self.db.hiddenTransaction.update({ where: { transactionId }, data: { hiddenAt: null } })
        expect(await asked(self)).toHaveLength(1)
      })
    })

    test.each([
      ['a withdrawal to the card', { kind: '零钱提现', label: '兴业银行', direction: '/', status: '提现已到账' }, 500_000, '财付通-提现'],
      ['a payment on another day', { date: '2026-01-06 10:00:03' }, -500_000, '示例公司'],
      ['another amount', { amount: '4999.99' }, -500_000, '示例公司'],
      ['another card', { method: '工商银行储蓄卡(9876)' }, -500_000, '示例公司'],
    ] as const)('what is no payment of this money: %s', async (which, more, cents, name) => {
      const self = await answered([cibFile('CNY', ['2026-01-10', name, cents, '示例摘要']), cibFile('HKD', ['2026-01-11', '示例银行', cents < 0 ? 540_000 : -540_000, cents < 0 ? '结汇' : '购汇'])])
      expect(await sides(self)).toBe(2)
      await self.add(taken(more))
      expect([await sides(self), (await asked(self)).length]).toEqual([2, which === 'a withdrawal to the card' ? 1 : 0])
      if (which !== 'a withdrawal to the card') return
      await self.answer(500_000, 'no_exchange')
      const { accounts, income, spent } = await self.result()
      expect({ accounts, income, spent }).toMatchObject({ income: 0, spent: 0, accounts: { [cibId]: 500_000 } })
    })

    test('two payments beside one exchange are asked one by one', async () => {
      const two = wechat(...['10:00:03', '11:00:03'].map(time => ({ date: `2026-01-10 ${time}`, label: '示例公司', amount: '5000.00', method: '兴业银行储蓄卡(1357)' })))
      const self = await answered([cibFile('CNY', ['2026-01-10', '财付通-示例支付公司', -500_000, '示例摘要']), hkd, two])
      expect(await asked(self)).toHaveLength(2)
      await self.inbox.act((await asked(self))[0].id, { action: 'exchange' })
      expect([(await asked(self)).length, (await self.result()).spent]).toEqual([1, 1_000_000])
      await self.inbox.act((await asked(self))[0].id, { action: 'no_exchange' })
      expect([(await asked(self)).length, (await self.result()).spent, await sides(self)]).toEqual([0, 1_000_000, 0])
    })
  })

  // Any exchanges and payments of the same amounts in any order of the files.
  test.each(Array.from({ length: 16 }, (_, i) => i + 1))('no answer about an exchange goes unseen, %i', async seed => {
    let state = seed
    const pick = (n: number) => { state = Math.imul(state ^ state >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return Math.floor(((state ^ state >>> 13) >>> 0) / 2 ** 32 * n) }
    const day = (n: number) => `2026-01-${String(n).padStart(2, '0')}`
    const moved = Array.from({ length: 4 }, (_, i) => ({ day: 5 + i * 5 + pick(2), cents: [500_000, 600_000][pick(2)], paid: pick(4) > 0, named: pick(2) > 0, own: pick(4) === 0 }))
    const bank = cibFile('CNY', ...moved.flatMap((item): Booked[] => [[day(item.day), item.named ? '财付通-示例支付公司' : '示例公司', -item.cents, '示例摘要'], ...item.own ? [[day(item.day), '财付通-示例商店', -item.cents, '快捷支付'] as Booked] : []]))
    const hkd = cibFile('HKD', ...moved.map((item): Booked => [day(item.day + 1), '示例银行', item.cents + 40_000, '结汇']))
    const paid = wechat(...moved.filter(item => item.paid).map(item => ({ date: `${day(item.day - pick(2))} 10:00:00`, label: '示例商店', amount: (item.cents / 100).toFixed(2), method: '兴业银行储蓄卡(1357)' })))
    const files = pick(4) ? [...pick(2) ? [bank, hkd] : [hkd, bank], paid] : [bank, paid, hkd]
    const self = await books()
    const kept = new Set<string>()
    const yes = new Set<string>()
    const check = async () => {
      const rows = await self.db.transaction.findMany({ include: { postings: true, sourceRecord: true } })
      expect(rows.filter(row => yes.has(row.id) && (row.mergedIntoId || row.kind !== 'transfer')).map(row => row.id)).toEqual([])
      const own = (row: typeof rows[number]) => row.postings.find(leg => leg.accountId === cibId)!
      const days = (a: string, b: string) => (Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86_400_000
      const expected = rows.filter(row => row.sourceRecord?.source === 'wechat' && !rows.some(other => other.mergedIntoId === row.id) && rows.some(other => yes.has(other.id) && other.currency === 'CNY' && !kept.has(`${row.id} ${other.id}`) &&
        own(other).amountCents === own(row).amountCents && days(own(other).effectiveAt, row.effectiveAt) >= 0 && days(own(other).effectiveAt, row.effectiveAt) <= 3)).map(row => row.id).sort()
      const open = (await self.inbox.list()).filter(item => item.detail.startsWith('你回答过'))
      expect(open.map(item => item.transactions[0].id).sort()).toEqual(expected)
      return open
    }
    for (const file of [...files, ...files]) {
      await self.add(file)
      for (let item; (item = (await self.inbox.list()).find(item => item.detail === 'possible_exchange'));) {
        const action = pick(4) ? 'exchange' : 'no_exchange'
        await self.inbox.act(item.id, { action })
        if (action === 'exchange') for (const row of item.transactions) yes.add(row.id)
        await check()
      }
      for (let item; (item = (await check())[0]) && pick(3);) {
        const card = async () => Number((await self.db.posting.findMany({ where: { accountId: cibId, currency: 'CNY', transaction: { state: 'posted', mergedIntoId: null } } })).reduce((sum, leg) => sum + leg.amountCents, 0n))
        const [before, held] = [await self.result(), await card()]
        const [row, other] = item.transactions
        const action = pick(2) ? 'exchange' : 'no_exchange'
        await self.inbox.act(item.id, { action })
        const after = await self.result()
        expect(after.spent).toBe(before.spent)
        if (action === 'exchange') {
          kept.add(`${row.id} ${other.id}`)
          expect(after.accounts).toEqual(before.accounts)
        } else {
          for (const eventId of [...yes]) if (!await self.db.ownerCorrection.count({ where: { eventId, field: 'exchange' } })) yes.delete(eventId)
          expect(yes.has(other.id)).toBe(false)
          expect(await card()).toBe(held + row.amountCents)
        }
      }
    }
    const end = await self.result()
    await self.add(...files)
    expect(await self.result()).toEqual(end)
  })

  test('a payment is either an exchange or the one of the shop, whatever the owner says first', async () => {
    const files = [jdFile(order), cibFile('CNY', ['2026-01-05', '示例公司', -13_177, '示例摘要']), cibFile('HKD', ['2026-01-06', '示例银行', 14_000, '结汇'])]
    const longer = jdFile(order, { ...kettle, day: '2026-01-20', paid: '京东白条', cents: 500, order: '300000000002' })
    for (const list of orders(files)) {
      const asked = { spent: 13_177, income: 0, open: ['possible_exchange 13177 14000', 'possible_same_payment 13177', 'unknown_transfer_counterpart 14000'] }
      const exchanged = await books(...list)
      expect(await exchanged.result()).toMatchObject(asked)
      await exchanged.answer(14_000, 'exchange')
      // The order was paid in some other way then, and counts by itself.
      const byItself = { spent: 13_177, income: 0, open: [] }
      expect(await exchanged.result()).toMatchObject(byItself)
      await exchanged.add(longer)
      expect(await exchanged.result()).toMatchObject({ ...byItself, spent: 13_677 })
      expect(await exchanged.db.transaction.count({ where: { mergedIntoId: { not: null } } })).toBe(0)

      const same = await books(...list)
      const { id } = (await same.view()).find(item => item.reason === 'possible_same_payment')!
      const { id: paid } = (await same.view()).find(item => item.amountCents === 13_177 && item.id !== id)!
      await same.merge(id, paid)
      const joined = { spent: 13_177, income: 0, open: ['unknown_transfer_counterpart 14000'] }
      expect(await same.result()).toMatchObject(joined)
      await same.add(longer)
      expect(await same.result()).toMatchObject({ ...joined, spent: 13_677 })
    }
  })
})
