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
