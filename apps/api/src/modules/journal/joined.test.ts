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

it.each([
  ['an exchange and an order, 是两笔', true, 'exchange'], ['an exchange and an order, 是同一笔', true, 'no_exchange'],
  ['a chosen account and an order, 是两笔', false, 'captured'], ['a chosen account and an order, 是同一笔', false, 'not_charged'],
])('a later file beside an answer is the same in the journal, the old figures and the export: %s', async (_, exchange, action) => {
  const order: File = ['京东.csv', csvBytes(jd.file([{ ...kettle, day: '2026-01-10', cents: 500_000, paid: exchange ? card : '工商银行储蓄卡(9876)' }], '2026-01-01', '2026-03-31'))]
  const wallet: File = ['wechat.csv', csv([row({ id: 'w1', date: '2026-01-10 10:00:03', label: '京东商城', amount: '5000.00', method: '/' })])]
  const it = exchange ? await books(files.yuan, files.hkd) : await books(account('001 活期储蓄存款 人民币', ['2026-01-06', '示例店', -13_177]), wallet)
  const act = async (action: string, value?: string) => {
    const item = (await it.questions()).find(item => item.transactions.some(entry => entry.amountCents === 500_000) && item.actions.some(other => other.id === action))!
    await it.inbox.find(part => part.types.includes(item.type))!.act(item.id, { action, ...value && { value } })
  }
  const state = async () => {
    const [journal, sums] = [await it.pages('journal'), await it.pages('sums')]
    expect(journal).toEqual(sums)
    // There and back changes nothing.
    expect(await it.pages('journal')).toEqual(journal)
    expect((await compare(await readBooks(it.db))).differences).toEqual({})
    const text = await it.file()
    expect(readBack(text).faults).toEqual([])
    await beanCheck(it.data, text)
    return journal['2026-01'].expense.cents
  }
  const asked = async () => (await it.questions()).filter(item => /^你(回答|选)过/.test(item.detail))
  // The other payment of January.
  const rest = 13_177
  if (exchange) await act('exchange')
  else await act('funding_account', bank)
  expect(await state()).toBe(exchange ? rest : rest + 500_000)
  await it.add(order)
  expect(await asked()).toHaveLength(1)
  expect(await state()).toBe(500_000 + rest + (exchange ? 0 : 500_000))
  const [{ id, type }] = await asked()
  await it.inbox.find(part => part.types.includes(type))!.act(id, { action })
  expect(await asked()).toEqual([])
  const after = await state()
  expect(after).toBe(500_000 + rest + (exchange || action === 'not_charged' ? 0 : 500_000))
  await it.add(order)
  expect([await state(), await asked()]).toEqual([after, []])
})

describe('the answer that a payment repays a loan holds until the owner changes it', () => {
  const credit: jd.Order = { ...kettle, day: '2026-02-01', cents: 300_000, paid: '京东白条', order: '300000000002' }
  const repaid = (paid: string): File => ['京东.csv', csvBytes(jd.file([credit, { day: '2026-02-20', shop: '京东金融', goods: '白条还款', cents: 300_000, way: '不计收支', paid, order: '300000000003' }], '2026-01-01', '2026-03-31'))]
  const bankFile = (name: string, type: string) => account('001 活期储蓄存款 人民币', ['2026-02-15', lender, -500_000, '贷款还款'], ['2026-02-20', name, -300_000, type], ['2026-03-15', lender, -500_000, '贷款还款'])
  const cases = {
    'paid by card': [bankFile('京东支付-白条还款', '贷款还款'), repaid(card)],
    'paid through WeChat': [bankFile('财付通-示例房贷公司', '快捷支付'), repaid('微信-兴业银行储蓄卡'),
      ['wechat.csv', csv([row({ id: 'w1', date: '2026-02-20 10:00:02', label: '京东', detail: '示例房贷', amount: '3000.00', method: card })])] as File],
  }
  const other = ([name, bytes]: File): File => [name.replace('.', ' 2.'), name.includes('xlsx') ? bytes : Buffer.concat([bytes, Buffer.from('\r\n')])]
  const orders = <T>(items: T[]): T[][] => items.length < 2 ? [items] : items.flatMap((item, i) => orders(items.filter((_, j) => j !== i)).map(rest => [item, ...rest]))
  type Books = Awaited<ReturnType<typeof books>>
  const asked = async (it: Books) => (await it.questions()).filter(item => item.detail.startsWith('你回答过这是'))
  const act = async (it: Books, item: Awaited<ReturnType<typeof asked>>[number], action: string) => { await it.inbox.find(part => part.types.includes(item.type))!.act(item.id, { action }) }
  /** The same in both ways of calculating and in the file for Beancount, and the switch there and back changes nothing. */
  async function state(it: Books) {
    const [journal, sums] = [await it.pages('journal'), await it.pages('sums')]
    for (const month of Object.keys(journal)) {
      const accounts = Object.fromEntries(Object.entries(journal[month].accounts).filter(([name]) => name !== '示例房贷'))
      expect({ expense: journal[month].expense, accounts }).toEqual({ expense: sums[month].expense, accounts: sums[month].accounts })
    }
    expect(await it.pages('journal')).toEqual(journal)
    expect((await compare(await readBooks(it.db))).differences).toEqual({})
    const text = await it.file()
    expect(readBack(text).faults).toEqual([])
    await beanCheck(it.data, text)
    const { expense, accounts } = journal['2026-02']
    return { spent: expense.cents, loan: accounts.示例房贷?.[2], debt: accounts.京东白条?.[2], bank: accounts['兴业银行 1357']?.[2] }
  }
  /** Uploads the files in this order. The loan is set up as soon as the bank is there, and its question is answered. */
  async function answered(list: File[], how = 'loan') {
    const it = await books()
    for (const file of list) {
      await it.add(file)
      if (!await it.db.loan.count() && await it.db.transaction.count({ where: { counterparty: lender } })) {
        const payments = (await it.loans.proposal()).payments.filter(({ cents }) => cents === 500_000)
        await it.loans.add({ name: '示例房贷', principalCents: 80_000_000, date: '2026-01-31', rate: 3.6, payments: payments.map(({ payee, cents }) => ({ payee, cents })) })
      }
      const item = (await it.questions()).find(item => item.type === 'loan_payment')
      if (item) await act(it, item, item.actions.find(({ id }) => id.startsWith(how + ':'))!.id)
    }
    return it
  }
  const kept = { spent: 300_000 + 500_000 + 300_000, debt: -300_000, bank: 20_000_000 - 800_000 }
  const debt = { spent: 300_000 + 500_000, debt: 0, bank: 20_000_000 - 800_000, loan: -79_740_000 }

  describe.each(Object.entries(cases))('%s', (_, files) => {
    const [bankRows, shop, ...wallet] = files as File[]
    const contradicted = (how?: string) => answered([bankRows, ...wallet, shop], how)

    it('asks once in every order of the files, or never if it was the repayment of 白条 from the start', async () => {
      const alone = await state(await answered([bankRows]))
      expect(alone.loan).toBeGreaterThan(-79_740_000)
      for (const order of orders(files as File[])) {
        const it = await answered(order)
        const known = order.at(-1) === bankRows
        for (const more of [[], order, order.map(other)]) {
          await it.add(...more)
          expect([order.map(([name]) => name), (await asked(it)).length, await state(it)]).toEqual([order.map(([name]) => name), known ? 0 : 1, known ? debt : { ...kept, loan: alone.loan }])
        }
      }
    })

    it.each(['loan', 'usual', 'falling'])('the question shows both rows, and the month is incomplete: %s', async how => {
      const it = await contradicted(how)
      const [item, ...more] = await asked(it)
      expect(more).toEqual([])
      expect(item).toMatchObject({ type: 'unresolved', detail: '你回答过这是「示例房贷」的还款。但「京东.csv」里，同样金额的一笔写着是还京东白条，看来是同一笔钱。现在仍按还「示例房贷」记。' })
      expect(item.transactions.map(({ kind, amountCents }) => [kind, amountCents])).toEqual([['transfer', 300_000], ['expense', 300_000]])
      expect(item.actions.map(({ id, label }) => [id, label])).toEqual([['loan', '是还「示例房贷」，以后不再问'], ['shop_debt', '是还京东白条']])
      expect((await it.metrics.overview('month', '2026-02')).expense.value.reasons).toContain('unresolved_rows')
      await act(it, item, 'loan')
      expect((await it.metrics.overview('month', '2026-02')).expense.value.reasons).not.toContain('unresolved_rows')
    })

    it.each(['loan', 'usual', 'falling'])('still the loan is lasting, and ends with the loan: %s', async how => {
      const it = await contradicted(how)
      const before = await state(it)
      expect(before).toMatchObject(kept)
      await act(it, (await asked(it))[0], 'loan')
      for (const more of [[], files, files.map(other)] as File[][]) {
        await it.add(...more)
        expect([await state(it), await asked(it)]).toEqual([before, []])
      }
      // Without the loan nothing speaks against the shop.
      const [{ accountId }] = await it.db.loan.findMany()
      await it.loans.remove(accountId)
      expect([await state(it), await asked(it)]).toEqual([{ ...debt, loan: undefined }, []])
    })

    it.each(['loan', 'usual', 'falling'])('a repayment of 白条 takes the answer about the loan away: %s', async how => {
      const it = await contradicted(how)
      await act(it, (await asked(it))[0], 'shop_debt')
      for (const more of [[], files, files.map(other)] as File[][]) {
        await it.add(...more)
        expect([await state(it), await asked(it), await it.db.loanChoice.count()]).toEqual([debt, [], 0])
      }
    })

    it.each(['expense', 'transfer'])('a hidden %s: the answer holds without a question', async kind => {
      const it = await contradicted()
      const before = await state(it)
      const { id: transactionId } = (await asked(it))[0].transactions.find(row => row.kind === kind)!
      await it.db.hiddenTransaction.create({ data: { transactionId, hiddenAt: new Date() } })
      expect([await asked(it), await state(it)]).toEqual([[], before])
      await it.db.hiddenTransaction.update({ where: { transactionId }, data: { hiddenAt: null } })
      expect(await asked(it)).toHaveLength(1)
    })
  })

  it('another payment that fits is taken, and the one of the loan is not asked about', async () => {
    const two = account('001 活期储蓄存款 人民币', ['2026-02-15', lender, -500_000, '贷款还款'], ['2026-02-20', '京东支付-白条还款', -300_000, '贷款还款'], ['2026-02-21', '京东支付-京东商城', -300_000])
    for (const late of [false, true]) {
      const it = await answered(late ? [cases['paid by card'][0], cases['paid by card'][1]] : [two, repaid(card)])
      if (late) {
        await act(it, (await asked(it))[0], 'loan')
        await it.add(two)
      }
      expect(await asked(it)).toEqual([])
      expect(await state(it)).toMatchObject({ debt: 0, spent: 300_000 + 500_000 + 300_000 })
      expect(await it.db.loanChoice.count()).toBe(1)
    }
  })

  it('an answer 是另一笔 and one about the loan are asked about together', async () => {
    const [bankRows, shop, wallet] = cases['paid through WeChat'] as File[]
    for (const action of ['captured', 'not_charged']) {
      const it = await answered([bankRows, shop])
      await it.answer('possible_same_payment', 'captured')
      const before = await state(it)
      await it.add(wallet)
      const [item, ...more] = (await it.questions()).filter(item => item.detail.startsWith('你回答过'))
      expect([item.detail, more]).toEqual([expect.stringMatching(/^你回答过「是另一笔」。.*如果是同一笔，就不再算还「示例房贷」。$/), []])
      expect(await state(it)).toEqual(before)
      await act(it, item, action)
      expect(await state(it)).toEqual(action === 'captured' ? before : debt)
      await it.add(wallet, shop, other(wallet))
      expect([await state(it), (await it.questions()).filter(item => item.detail.startsWith('你回答过'))]).toEqual([action === 'captured' ? before : debt, []])
    }
  })

  // Any loan payments, repayments of 白条, exchanges and payments through WeChat of the same amounts, in any order of the files and with any answers.
  // In the last three sets one order could be two payments of the loan.
  it.each([...Array.from({ length: 16 }, (_, i) => i + 1), 227, 307, 318])('no answer about a loan or an exchange goes unseen, %i', async seed => {
    let random = seed
    const pick = (n: number) => { random = Math.imul(random ^ random >>> 15, 0x2c1b3c6d) + 0x9e3779b9 | 0; return Math.floor(((random ^ random >>> 13) >>> 0) / 2 ** 32 * n) }
    const day = (n: number) => `2026-02-${String(n).padStart(2, '0')}`
    const repayments = Array.from({ length: 4 }, (_, i) => ({ i, day: 2 + i * 3 + pick(3), cents: [300_000, 200_000][pick(2)], through: pick(2) > 0, listed: pick(5) > 0 }))
    const exchanges = Array.from({ length: 2 }, (_, i) => ({ i, day: 17 + i * 5, cents: [600_000, 700_000][pick(2)], paid: pick(3) > 0 }))
    const yuanRows = account('001 活期储蓄存款 人民币', ...[
      ...repayments.map((item): Booked => item.through ? [day(item.day), '财付通-示例房贷公司', -item.cents, '快捷支付'] : [day(item.day), '京东支付-白条还款', -item.cents, '贷款还款']),
      ...exchanges.map((item): Booked => [day(item.day), '财付通-示例支付公司', -item.cents, '示例摘要']), ['2026-02-15', lender, -500_000, '贷款还款'] as Booked,
    ].sort((a, b) => a[0].localeCompare(b[0])))
    const dollars = account('002 活期储蓄存款 港币 现汇', ...exchanges.map((item): Booked => [day(item.day + 1), '示例银行', item.cents + 40_000, '结汇']))
    const shop: File = ['京东.csv', csvBytes(jd.file([{ ...credit, cents: 2_000_000 }, ...repayments.filter(item => item.listed).map((item): jd.Order => ({ day: day(item.day), shop: '京东金融', goods: '白条还款', cents: item.cents, way: '不计收支',
      paid: item.through ? '微信-兴业银行储蓄卡' : card, order: `30000000010${item.i}` }))], '2026-01-01', '2026-03-31'))]
    const wallet: File = ['wechat.csv', csv([
      ...repayments.filter(item => item.through).map(item => row({ id: `r${item.i}`, date: `${day(item.day)} 10:00:02`, label: '京东', detail: '示例房贷', amount: (item.cents / 100).toFixed(2), method: card })),
      ...exchanges.filter(item => item.paid).map(item => row({ id: `e${item.i}`, date: `${day(item.day)} 10:00:03`, label: '示例公司', amount: (item.cents / 100).toFixed(2), method: card })),
      row({ id: 'x', date: '2026-02-27 10:00:00', label: '示例商店', amount: '1.00' })])]
    const list = [yuanRows, dollars, shop, wallet]
    for (let i = list.length - 1; i; i--) { const j = pick(i + 1); [list[i], list[j]] = [list[j], list[i]] }

    const it = await books()
    /** What the owner said and did not take back: payments of the loan, sides of an exchange, and what both questions should not ask again. */
    const [lent, yes, settled] = [new Set<string>(), new Set<string>(), new Set<string>()]
    const near = (a: string, b: string, from: number) => { const days = (Date.parse(a.slice(0, 10)) - Date.parse(b.slice(0, 10))) / 86_400_000; return days >= from && days <= 3 }
    const check = async () => {
      const rows = await it.db.transaction.findMany({ include: { sourceRecord: true, postings: true } })
      const copies = (id: string) => rows.filter(row => row.mergedIntoId === id)
      const paid = rows.filter(row => !row.mergedIntoId && row.sourceRecord?.source !== 'jd_shop' && [row, ...copies(row.id)].some(item => lent.has(item.id)))
      const isShop = (row: typeof rows[number]) => row.sourceRecord?.source === 'jd_shop'
      for (const row of paid) expect([row.kind, copies(row.id).filter(isShop)]).toEqual(['expense', []])
      expect(rows.filter(row => yes.has(row.id) && (row.mergedIntoId || row.kind !== 'transfer'))).toEqual([])
      const beside = rows.filter(row => isShop(row) && row.kind === 'transfer' && !row.mergedIntoId).map(row => ({ row, same: paid.filter(item => item.amountCents === row.amountCents && near(item.effectiveAt, row.effectiveAt, -1)) })).filter(({ same }) => same.length)
      const open = (await it.questions()).filter(item => item.detail.startsWith('你回答过'))
      const exchanged = rows.filter(row => row.sourceRecord?.source === 'wechat' && !row.mergedIntoId && !copies(row.id).length && rows.some(item => yes.has(item.id) && item.currency === 'CNY' && item.amountCents === row.amountCents &&
        near(item.effectiveAt, row.effectiveAt, 0) && !settled.has(`${row.id} ${item.id}`)))
      // Money that could be counted beside an answer is asked about, or the owner said already that it is the loan.
      for (const { row, same } of beside) {
        const wanted = same.some(item => [item, ...copies(item.id)].some(({ id }) => settled.has(`${row.id} ${id}`))) ? 'voided loan_kept' : 'unresolved loan_contradicted'
        expect([wanted, 'unresolved possible_same_payment']).toContain(`${row.state} ${row.reason}`)
      }
      expect(open.map(item => item.transactions[0].id).sort()).toEqual([...beside.filter(({ row }) => row.reason === 'loan_contradicted').map(({ row }) => row.id), ...exchanged.map(({ id }) => id)].sort())
      return { open, shown: await state(it) }
    }
    const act = async (item: Awaited<ReturnType<typeof it.questions>>[number], action: string) => { await it.inbox.find(part => part.types.includes(item.type))!.act(item.id, { action }) }
    const answer = async (item: Awaited<ReturnType<typeof it.questions>>[number], before: Awaited<ReturnType<typeof state>>) => {
      const [first, second] = item.transactions
      const action = item.actions[pick(2)].id
      const roots = [second.id]
      // One order can be as near to several payments of the loan. The answer is about all of them that name the shop by now.
      if (action === 'loan') for (const row of await it.db.transaction.findMany({ where: { counterparty: { contains: '京东' }, amountCents: first.amountCents } })) {
        const root = row.mergedIntoId ?? row.id
        if (near(row.effectiveAt, first.effectiveAt, -1) && await it.db.transaction.count({ where: { id: { in: [...lent] }, OR: [{ id: root }, { mergedIntoId: root }] } })) roots.push(root)
      }
      const copies = await it.db.transaction.findMany({ where: { OR: [{ id: { in: roots } }, { mergedIntoId: { in: roots } }] } })
      await act(item, action)
      if (action === 'loan' || action === 'exchange') for (const { id } of copies) settled.add(`${first.id} ${id}`)
      else if (action === 'shop_debt') for (const { id } of copies) lent.delete(id)
      else for (const id of [...yes]) if (!await it.db.ownerCorrection.count({ where: { eventId: id, field: 'exchange' } })) yes.delete(id)
      const { shown } = await check()
      // The printed balance of the bank knows already that the money left once.
      if (action !== 'shop_debt') expect(shown).toEqual(before)
      else expect([shown.spent, shown.debt, shown.bank]).toEqual([before.spent! - first.amountCents, before.debt! + first.amountCents, before.bank])
    }
    for (const file of [...list, ...list]) {
      await it.add(file)
      if (!await it.db.loan.count() && await it.db.transaction.count({ where: { counterparty: lender } })) {
        await it.loans.add({ name: '示例房贷', principalCents: 80_000_000, date: '2026-01-31', rate: 3.6, payments: (await it.loans.proposal()).payments.filter(({ cents }) => cents === 500_000).map(({ payee, cents }) => ({ payee, cents })) })
      }
      for (let item; (item = (await it.questions()).find(item => item.type === 'loan_payment' || item.detail === 'possible_exchange'));) {
        if (item.type === 'loan_payment') {
          const wanted = pick(4) ? 'loan:' : 'none'
          const action = item.actions.find(({ id }) => id.startsWith(wanted))!.id
          const { id } = item.transactions[0]
          await act(item, action)
          if (action !== 'none') lent.add(id)
        } else {
          const action = pick(4) ? 'exchange' : 'no_exchange'
          await act(item, action)
          if (action === 'exchange') for (const { id } of item.transactions) yes.add(id)
        }
        await check()
      }
      for (let now; (now = await check()).open.length && pick(3);) await answer(now.open[0], now.shown)
    }
    for (let now; (now = await check()).open.length;) await answer(now.open[0], now.shown)
    const end = await state(it)
    await it.add(...list, ...list.map(other))
    expect([(await check()).open, await state(it)]).toEqual([[], end])
  })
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
