import { execFile } from 'node:child_process'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { FigureSource } from '@ledger/shared'
import { connect } from '../../database'
import { unpack } from '../../ingest/archive'
import { csv, row } from '../../ingest/fixtures.test-helper'
import { Imports } from '../../ingest/imports'
import { createIntake } from '../../ingest/intake'
import cib from '../../ingest/providers/cib-debit-xlsx/sample.test-helper'
import * as jd from '../../ingest/providers/jd-shop-csv/sample.test-helper'
import * as meituan from '../../ingest/providers/meituan-shop-csv/sample.test-helper'
import { csvBytes, yuan } from '../../ingest/providers/sample.test-helper'
import { migrate } from '../../migrate'
import { createServices } from '../../services'
import { beancount } from '../export/beancount'
import { readBack } from '../export/beancount.test-helper'
import { expectSameBooks } from './compare.test-helper'
import { compare, readBooks } from './compare'
import { journal as entriesOf } from './journal'
import { chooseFigures } from './source'

// A mortgage, what is bought now and paid later at a shop, and an account in Hong Kong dollars, all around one card.
jest.setTimeout(60_000)
let root: string
const before = process.env.LEDGER_DATA_DIR
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-joined-'))
  migrate(join(root, 'seed.db'))
})
afterEach(async () => {
  for (const db of open.splice(0)) try { await expectSameBooks(db) } finally { await db.$disconnect() }
  if (before === undefined) delete process.env.LEDGER_DATA_DIR
  else process.env.LEDGER_DATA_DIR = before
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

type File = [name: string, bytes: Buffer]
type Booked = [day: string, name: string, cents: number, type?: string]
const card = '兴业银行储蓄卡(1357)'
const bank = 'bank:兴业银行:1357'
const lender = '示例银行贷款还款'
/** One account of the card, which holds 200,000.00 before the first row. */
function account(words: string, ...rows: Booked[]): File {
  const whole = cib.cells('2026-01-01', '2026-03-31')
  let balance = 20_000_000
  return [`${words}.xlsx`, cib.write([...whole.slice(0, 11).map(row => row[0] === '卡内账户' ? [row[0], words] : row),
    ...rows.map(([day, name, cents, type = '快捷支付']) => [`${day} 10:00:00`, day, cents < 0 ? yuan(-cents) : '', cents > 0 ? yuan(cents) : '', yuan(balance += cents), type, name, '', '', '', '手机银行', '']), whole[whole.length - 1]])]
}
const kettle: jd.Order = { day: '2026-01-05', goods: '示例电水壶', cents: 13_177, paid: card, order: '300000000001' }
const files = {
  yuan: account('001 活期储蓄存款 人民币', ['2026-01-06', '京东支付-京东商城', -13_177], ['2026-01-10', '示例公司', -500_000, '示例摘要'],
    ['2026-02-15', lender, -500_000, '贷款还款'], ['2026-02-15', '京东支付-白条还款', -10_000], ['2026-03-15', lender, -500_000, '贷款还款']),
  hkd: account('002 活期储蓄存款 港币 现汇', ['2026-01-11', '示例银行', 540_000, '结汇'], ['2026-02-15', lender, -500_000, '贷款还款'], ['2026-02-20', '示例商店', -2_000]),
  jd: ['京东.csv', csvBytes(jd.file([kettle, { ...kettle, day: '2026-02-01', cents: 30_000, paid: '京东白条', order: '300000000002' },
    { day: '2026-02-15', shop: '京东金融', goods: '白条还款', cents: 10_000, way: '不计收支', paid: card, order: '300000000003' }], '2026-01-01', '2026-03-31'))] as File,
  meituan: ['美团.csv', csvBytes(meituan.file([{ day: '2026-02-06', title: '示例面馆外卖订单', cents: 2_590, paid: '美团月付', order: '400000000001' }], '2026-01-01', '2026-03-31'))] as File,
}

/** With the real program, which only CI has. */
async function beanCheck(data: string, text: string) {
  const program = process.env.BEAN_CHECK
  if (!program) return
  await writeFile(join(data, 'books.beancount'), text)
  expect(await new Promise(done => execFile(program, ['--no-cache', join(data, 'books.beancount')], (error, out, err) => done(error ? out + err || error.message : '')))).toBe('')
}

async function books(...list: File[]) {
  const data = await mkdtemp(join(root, 'case-'))
  process.env.LEDGER_DATA_DIR = data
  await copyFile(join(root, 'seed.db'), join(data, 'ledger.db'))
  const db = await connect('file:' + join(data, 'ledger.db'))
  open.push(db)
  const intake = createIntake(db, data)
  const services = createServices(db, intake)
  await services.categories.initialize()
  const imports = new Imports(db, data, async (name, bytes) => ({ files: await unpack(name, bytes) }), intake.pipeline)
  const self = {
    ...services, db, data,
    async add(...more: File[]) { for (const file of more) expect(await imports.upload(...file)).toMatchObject({ status: 'completed', error: null }) },
    async loan() {
      const { payments } = await services.loans.proposal()
      expect(payments.map(({ name, cents }) => [name, cents])).toEqual([[lender, 500_000]])
      return (await services.loans.add({ name: '示例房贷', principalCents: 80_000_000, date: '2026-01-31', rate: 3.6, payments: payments.map(({ payee, cents }) => ({ payee, cents })) })).id
    },
    questions: async () => (await Promise.all(services.inbox.map(part => part.list()))).flat(),
    async answer(detail: string, action: string) {
      const item = (await self.questions()).find(item => item.detail === detail)!
      await services.inbox.find(part => part.types.includes(item.type))!.act(item.id, { action })
    },
    /** What the pages show for three months, without the names that the journal adds to a bridge. */
    async pages(source: FigureSource) {
      await chooseFigures(source, data)
      const result: Record<string, unknown> = {}
      for (const month of ['2026-01', '2026-02', '2026-03']) {
        const { income, expense, netWorth } = await services.metrics.overview('month', month)
        const { groups } = await services.metrics.accounts(month)
        result[month] = { income: income.value, expense: expense.value, worth: netWorth.total, categories: (await services.metrics.read()).categorySummary(month, 'expense'),
          accounts: Object.fromEntries(groups.flatMap(group => group.accounts.map(({ name, currency, balance }) => [name, [group.group, currency, balance.cents]]))) }
      }
      return result as Record<string, { income: { cents: number }; expense: { cents: number }; worth: { cents: number }; accounts: Record<string, [string, string, number]> }>
    },
    file: async () => beancount(await readBooks(db), 'test'),
  }
  await self.add(...list)
  return self
}
const all = [files.yuan, files.hkd, files.jd, files.meituan]
const debts = { 京东白条: ['credit', 'CNY', -20_000], 美团月付: ['credit', 'CNY', -2_590] }

it('the journal, the old figures and the export agree about shops and currencies, without and with an exchange', async () => {
  const it = await books(...all)
  for (const answered of [false, true]) {
    if (answered) await it.answer('possible_exchange', 'exchange')
    const [journal, sums] = [await it.pages('journal'), await it.pages('sums')]
    expect(journal).toEqual(sums)
    // 131.77 at the shop once, and the exchange only while nobody has said what it is.
    expect(journal['2026-01'].expense.cents).toBe(13_177 + (answered ? 0 : 500_000))
    // 白条 300.00, 月付 25.90 and the bank. The repayment of 白条 is no spending.
    expect(journal['2026-02'].expense.cents).toBe(30_000 + 2_590 + 500_000)
    expect(journal['2026-03'].accounts).toEqual({ ...debts, '兴业银行 1357': ['bank', 'CNY', 20_000_000 - 1_523_177], '兴业银行 1357 HKD': ['bank', 'HKD', 20_000_000 + 38_000] })
    expect((await compare(await readBooks(it.db))).differences).toEqual({})
    // The rows add up to the printed balances, so that no balance had to hide a wrong side. Only what was in Hong Kong dollars at first is one.
    expect(entriesOf(await readBooks(it.db)).filter(({ kind }) => kind === 'difference').map(({ lines }) => lines[0].cents)).toEqual([20_000_000n])
  }
})

it('the switch back keeps shops and currencies and only takes the loan away', async () => {
  const it = await books(...all)
  const without = await it.pages('journal')
  await it.loan()
  const withLoan = await it.pages('journal')
  // 800,000.00 at 3.6 % a year: 2,400.00 of the first instalment is interest, 2,392.20 of the second.
  expect(Object.keys(withLoan).map(month => withLoan[month].accounts.示例房贷?.[2])).toEqual([-80_000_000, -79_740_000, -79_479_220])
  for (const [month, left] of [['2026-01', 80_000_000], ['2026-02', 79_740_000], ['2026-03', 79_479_220]] as const) {
    expect(withLoan[month].worth.cents).toBe(without[month].worth.cents - left)
    expect(withLoan[month].expense).toEqual(without[month].expense)
  }
  expect(await it.pages('sums')).toEqual(without)
  expect(await it.pages('journal')).toEqual(withLoan)
})

it.each([['before the other files', [files.yuan], [files.hkd, files.meituan, files.jd]], ['after them', all, []], ['before the shops', [files.hkd, files.yuan], [files.jd, files.meituan]]] as [string, File[], File[]][])(
  'a loan that is set up %s has the same payments', async (_, first, later) => {
    const it = await books(...first)
    const id = await it.loan()
    await it.add(...later)
    const { loans, ofLoans } = (await it.metrics.read()) as unknown as { loans: { course: { paid: { payment: { day: string; cents: bigint }; fall: bigint }[] } }[]; ofLoans: Map<string, string> }
    // Neither the payment of the same size and name in Hong Kong dollars nor the repayment of 白条 on the same day belongs to it.
    expect(loans[0].course.paid.map(({ payment: { day, cents }, fall }) => [day, cents, fall])).toEqual([['2026-02-15', 500_000n, 260_000n], ['2026-03-15', 500_000n, 260_780n]])
    expect([...new Set(ofLoans.values())]).toEqual([id])
    expect((await it.questions()).filter(item => item.type.startsWith('loan_'))).toEqual([])
  })

it('the export holds the debts at the shops, both currencies and the loan, and every balance is right', async () => {
  const it = await books(...all)
  await it.loan()
  await it.answer('possible_exchange', 'exchange')
  const text = await it.file()
  const { faults, postings, names, checks } = readBack(text)
  expect(faults).toEqual([])
  const held = new Map<string, bigint>()
  for (const { account, cents, currency } of postings) if (/^(Assets|Liabilities)/.test(account)) held.set(`${account.split(':').slice(0, 2).join(':')} ${names.get(account)} ${currency}`, (held.get(`${account.split(':').slice(0, 2).join(':')} ${names.get(account)} ${currency}`) ?? 0n) + cents)
  expect(Object.fromEntries(held)).toMatchObject({
    'Liabilities:C信用账户 京东白条 CNY': -20_000n, 'Liabilities:C信用账户 美团月付 CNY': -2_590n, 'Assets:C银行账户 兴业银行 1357 CNY': 18_476_823n, 'Assets:C银行账户 兴业银行 1357 HKD HKD': 20_038_000n,
  })
  expect([...held].filter(([name]) => name.includes('示例房贷')).map(([name, cents]) => [name.split(':')[0], cents])).toEqual([['Liabilities', -79_479_220n]])
  expect(new Set(checks.map(({ commodity }) => commodity))).toEqual(new Set(['CNY', 'HKD']))
  await beanCheck(it.data, text)
})

it.each([['是另一笔 once more', 'captured'], ['是同一笔', 'not_charged']])('an answer that a later file speaks against is the same in the journal, the old figures and the export, before and after %s', async (_, action) => {
  const order: jd.Order = { ...kettle, paid: '微信-兴业银行储蓄卡' }
  const shop: File = ['京东.csv', csvBytes(jd.file([order, { ...order, day: '2026-02-01', cents: 30_000, paid: '京东白条', order: '300000000002' },
    { day: '2026-02-15', shop: '京东金融', goods: '白条还款', cents: 10_000, way: '不计收支', paid: '微信支付', order: '300000000003' }], '2026-01-01', '2026-03-31'))]
  const wallet: File = ['wechat.csv', csv([row({ id: 'w1', date: '2026-01-05 10:00:08', label: '京东', amount: '131.77', method: card }), row({ id: 'w2', date: '2026-02-15 10:00:02', label: '京东', amount: '100.00', method: card })])]
  const it = await books(account('001 活期储蓄存款 人民币', ['2026-01-05', '财付通-示例支付公司', -13_177], ['2026-02-15', '财付通-示例支付公司', -10_000]), shop)
  /** January, February, 白条 and the card in both ways of calculating, and the file for Beancount. */
  const state = async () => {
    const [journal, sums] = [await it.pages('journal'), await it.pages('sums')]
    expect(journal).toEqual(sums)
    // There and back changes nothing.
    expect(await it.pages('journal')).toEqual(journal)
    expect((await compare(await readBooks(it.db))).differences).toEqual({})
    const text = await it.file()
    expect(readBack(text).faults).toEqual([])
    await beanCheck(it.data, text)
    return [journal['2026-01'].expense.cents, journal['2026-02'].expense.cents, journal['2026-03'].accounts]
  }
  const asked = async () => (await it.questions()).filter(item => item.detail.startsWith('你回答过'))
  await it.answer('possible_same_payment', 'captured')
  await it.answer('possible_same_payment', 'captured')
  const two = [26_354, 40_000, { 京东白条: ['credit', 'CNY', -20_000], '兴业银行 1357': ['bank', 'CNY', 20_000_000 - 23_177] }]
  const answered = await state()
  expect(answered).toMatchObject(two)
  await it.add(wallet)
  expect(await asked()).toHaveLength(2)
  expect(await state()).toEqual(answered)
  for (const { id, type } of await asked()) await it.inbox.find(part => part.types.includes(type))!.act(id, { action })
  expect(await asked()).toEqual([])
  const after = await state()
  if (action === 'captured') expect(after).toEqual(answered)
  else expect(after).toMatchObject([13_177, 30_000, two[2]])
  await it.add(wallet, shop)
  expect([await state(), await asked()]).toEqual([after, []])
})

it('says from where to where the money of a shop and of an exchange went', async () => {
  const it = await books(...all)
  await it.answer('possible_exchange', 'exchange')
  const { paymentFlows } = await import('./flow')
  const rows = await it.db.transaction.findMany({ where: { mergedIntoId: null }, orderBy: [{ effectiveAt: 'asc' }, { amountCents: 'asc' }] })
  const flows = await it.db.$transaction(tx => paymentFlows(tx, rows.map(({ id }) => id)))
  const of = (day: string, cents: number, currency = 'CNY') => flows.get(rows.find(row => row.effectiveAt.startsWith(day) && Number(row.amountCents) === cents && row.currency === currency)!.id)
  expect(of('2026-02-15', 10_000)).toEqual({ from: ['兴业银行 1357'], to: ['京东白条'] })
  expect(of('2026-02-01', 30_000)?.from).toEqual(['京东白条'])
  expect(of('2026-02-06', 2_590)?.from).toEqual(['美团月付'])
  expect(of('2026-01-10', 500_000)).toEqual({ from: ['兴业银行 1357'], to: ['兴业银行 1357 HKD'] })
  expect(of('2026-01-11', 540_000, 'HKD')).toEqual({ from: ['兴业银行 1357'], to: ['兴业银行 1357 HKD'] })
})

it('what is owed to a shop is no loan, also when its balance is entered by hand', async () => {
  const it = await books(...all)
  await it.db.account.updateMany({ data: { mode: 'manual' } })
  const { accounts } = await it.loans.proposal()
  expect(accounts).toEqual([])
  for (const accountId of ['jd-baitiao', 'meituan-yuefu', bank]) await expect(it.loans.add({ name: '示例房贷', accountId, principalCents: 20_000, date: '2026-03-31', rate: null, payments: [] })).rejects.toThrow('这个账户不能改成贷款')
})
