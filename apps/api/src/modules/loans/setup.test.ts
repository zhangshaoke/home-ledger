import { chooseFigures } from '../journal/source'
import { compare, readBooks, sumsOf } from '../journal/compare'
import { journal } from '../journal/journal'
import { lender, loanLedgers, type LoanLedger } from './loans.test-helper'
import { LoansService } from './service'

jest.setTimeout(60_000)
const ledgers = loanLedgers()
beforeAll(() => ledgers.before())
afterEach(() => ledgers.close())
afterAll(() => ledgers.after())
const create = () => ledgers.create()
const input = { name: '合成房贷', principalCents: 800_000_00, date: '2026-01-31', rate: 3.6, payments: [{ payee: lender, cents: 5_000_00 }] }
const months = ['2025-12', '2026-01', '2026-02', '2026-03', '2026-04']

/** Every table, to see that nothing is kept or lost. */
async function tables(it: LoanLedger) {
  const names = await it.db.$queryRaw<{ name: string }[]>`SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%'`
  const plain = (value: unknown) => JSON.stringify(value, (key, item: unknown) => typeof item === 'bigint' ? String(item) : ['createdAt', 'updatedAt'].includes(key) ? undefined : item)
  return Object.fromEntries(await Promise.all(names.map(async ({ name }) => [name, (await it.db.$queryRawUnsafe<object[]>(`SELECT * FROM "${name}"`)).map(plain).sort()])))
}
/** What the pages show. */
const pages = async (it: LoanLedger, metrics = it.metrics) => JSON.parse(JSON.stringify(await Promise.all(months.map(async month => [
  await metrics.overview('month', month), await metrics.accounts(month),
])))) as unknown
async function payments(it: LoanLedger) {
  await it.pay('dec', '2025-12-20', 5_000_00)
  await it.pay('jan', '2026-01-20', 5_000_00)
  await it.pay('feb', '2026-02-20', 5_000_00)
  await it.pay('more', '2026-03-12', 100_000_00, { principal: true })
  await it.pay('march', '2026-03-20', 5_000_00)
  await it.pay('rent', '2026-03-21', 3_000_00, { counterparty: '合成房东' })
}

describe('setting up a loan', () => {
  it('proposes the payments that say they repay a loan first, and never a hidden one', async () => {
    const it = await create()
    await payments(it)
    await it.pay('food', '2026-03-22', 80_00, { counterparty: '合成餐厅', category: 'food-1' })
    expect(await it.loans.proposal()).toEqual({ available: true, accounts: [], payments: [
      { payee: lender, name: lender, cents: 5_000_00, count: 4, last: '2026-03-20', day: 20, fallCents: null },
      { payee: '合成房东', name: '合成房东', cents: 3_000_00, count: 1, last: '2026-03-21', day: 21, fallCents: null },
    ] })
    await it.db.hiddenTransaction.create({ data: { transactionId: 'rent', hiddenAt: new Date() } })
    expect((await it.loans.proposal()).payments.map(({ payee }) => payee)).toEqual([lender])
    const id = await it.loan()
    expect((await it.loans.proposal()).payments).toEqual([])
    for (const { id } of await it.db.transaction.findMany({ where: { counterparty: lender } })) await it.db.hiddenTransaction.create({ data: { transactionId: id, hiddenAt: new Date() } })
    expect(JSON.stringify(await it.loans.view(id))).not.toContain(lender)
    expect(await it.metrics.account(id, '2026-03')).toMatchObject({ account: { balance: { cents: expect.any(Number) } }, entries: [] })
  })

  it('shows every figure that changes, and keeps nothing', async () => {
    const it = await create()
    await payments(it)
    const before = { tables: await tables(it), pages: await pages(it) as [Record<string, never>, Record<string, never>][] }
    const preview = await it.loans.preview(input)
    expect(preview.start).toBe('2026-01-31')
    expect(await tables(it)).toEqual(before.tables)
    await it.loans.add(input)
    const after = await pages(it) as typeof before.pages
    const was = (month: string, name: string) => preview.changes.find(change => change.month === month && change.name === name)
    // The same figures as on the pages of before and after, and none is missing.
    const named: [string, (page: typeof after[number]) => unknown][] = [
      ['月末净资产', ([page]) => page.netWorth['total' as never]['cents' as never]], ['月末负债', ([page]) => page.netWorth['liabilities' as never]['cents' as never]],
      ['净资产变化', ([page]) => page.netWorth['change' as never]['cents' as never]], ['收入', ([page]) => page.income['value' as never]['cents' as never]],
      ['支出', ([page]) => page.expense['value' as never]['cents' as never]], ['结余', ([page]) => page.surplus['value' as never]['cents' as never]],
      ['未记录账户往来', ([page]) => page.netWorth['bridge' as never]['unrecorded' as never]['cents' as never]], ['其他调整', ([page]) => page.netWorth['bridge' as never]['adjustments' as never]['cents' as never]],
    ]
    for (const [index, month] of months.entries()) for (const [name, read] of named) {
      const [old, now] = [read(before.pages[index]), read(after[index])]
      expect([month, name, was(month, name) && [was(month, name)!.before, was(month, name)!.after]]).toEqual([month, name, old === now ? undefined : [old, now]])
    }
    expect(was('2026-03', '未记录账户往来')).toMatchObject({ before: -100_000_00, after: 0 })
    expect(was('2026-03', '还本金')).toMatchObject({ before: 0 })
    expect(preview.changes.filter(({ name }) => ['收入', '支出', '结余'].includes(name))).toEqual([])
    expect(preview.changes.filter(({ month }) => month === null).map(({ name }) => name)).toEqual(['净资产', '负债', '贷款'])
  })

  it('is taken away without a trace, and the preview of that is the other way round', async () => {
    const it = await create()
    await payments(it)
    const before = { tables: await tables(it), pages: await pages(it) }
    const there = await it.loans.preview(input)
    const id = await it.loan(input)
    await it.type(id, '2026-02-28', 797_000_00)
    await it.loans.addPayment(id, { date: '2026-02-21', cents: 400_00 })
    await it.loans.setRate(id, { rate: 3.1, from: '2026-03-01' })
    await it.db.loanChoice.create({ data: { transactionId: 'rent', loanId: null } })
    const full = await tables(it)
    const back = await it.loans.previewRemoval(id)
    expect(await tables(it)).toEqual(full)
    expect(back.start).toBe('2026-01-31')
    for (const { month, name, before } of there.changes) expect([month, name, back.changes.find(change => change.month === month && change.name === name)?.after ?? before]).toEqual([month, name, before])
    await it.loans.remove(id)
    expect(await tables(it)).toEqual(before.tables)
    expect(await pages(it)).toEqual(before.pages)
    await expect(it.loans.remove(id)).rejects.toThrow('没有这笔贷款')
    await expect(it.loans.view(id)).rejects.toThrow('没有这笔贷款')
  })

  it('refuses the same loan a second time', async () => {
    const it = await create()
    await it.loan()
    await expect(it.loans.add({ ...input, name: '另一笔' })).rejects.toThrow('已经属于「合成房贷」')
    await expect(it.loans.preview({ ...input, payments: [] })).rejects.toThrow('已经有一笔叫「合成房贷」的贷款')
    const other = await it.accounts.write({ name: '手记的房贷', group: 'credit', mode: 'manual', currency: 'CNY' } as never)
    await it.type(other.id, '2025-06-30', 520_000_00)
    await expect(it.loans.add({ ...input, name: '公积金贷', principalCents: 510_000_00, payments: [] })).rejects.toThrow('看起来已经记着这笔贷款')
    expect(await it.db.loan.count()).toBe(1)
    expect(await it.db.account.count({ where: { dashboardGroup: 'loan' } })).toBe(1)
  })

  it.each([
    ['nothing', null], ['no name', { ...input, name: ' ' }], ['a long name', { ...input, name: '长'.repeat(101) }], ['no principal', { ...input, principalCents: null }], ['a principal of zero', { ...input, principalCents: 0 }],
    ['a negative principal', { ...input, principalCents: -1 }], ['parts of a cent', { ...input, principalCents: 1.5 }], ['a text', { ...input, principalCents: '800000' }], ['no date', { ...input, date: null }],
    ['a day that is none', { ...input, date: '2026-02-30' }], ['a time', { ...input, date: '2026-01-31T12:00' }], ['a day to come', { ...input, date: '2999-01-31' }], ['a rate of zero', { ...input, rate: 0 }],
    ['a negative rate', { ...input, rate: -3.6 }], ['a rate of 36 thousand', { ...input, rate: 36_000 }], ['four places', { ...input, rate: 3.6001 }], ['no payments', { ...input, payments: undefined }],
    ['a payment without a payee', { ...input, payments: [{ payee: '', cents: 1 }] }], ['a payment of zero', { ...input, payments: [{ payee: lender, cents: 0 }] }], ['too many payments', { ...input, payments: Array(21).fill({ payee: lender, cents: 1 }) }],
    ['an account that is not there', { ...input, accountId: 'none' }], ['an account of a statement', { ...input, accountId: 'bank:合成银行:0011' }],
  ])('refuses %s and keeps nothing', async (_, body) => {
    const it = await create()
    const before = await tables(it)
    await expect(it.loans.preview(body as never)).rejects.toMatchObject({ status: 400 })
    await expect(it.loans.add(body as never)).rejects.toMatchObject({ status: 400 })
    expect(await tables(it)).toEqual(before)
  })

  it('refuses wrong rates, payments and figures of a loan, and keeps its account as it is', async () => {
    const it = await create()
    const id = await it.loan()
    const before = await tables(it)
    for (const body of [null, {}, { rate: 3.1 }, { rate: 3.1, from: '2999-01-01' }, { rate: 'x', from: '2026-02-01' }]) await expect(it.loans.setRate(id, body as never)).rejects.toMatchObject({ status: 400 })
    for (const body of [null, {}, { date: '2026-02-01' }, { date: '2026-02-01', cents: 0 }, { date: '2026-02-01', cents: -5 }, { date: '2999-02-01', cents: 5 }]) await expect(it.loans.addPayment(id, body as never)).rejects.toMatchObject({ status: 400 })
    await expect(it.loans.addPayment('none', { date: '2026-02-01', cents: 5 })).rejects.toMatchObject({ status: 404 })
    await expect(it.loans.setRate('none', { from: '2026-02-01', rate: 5 })).rejects.toMatchObject({ status: 404 })
    await expect(it.loans.removePayment(id, 'none')).rejects.toMatchObject({ status: 404 })
    for (const [date, balanceCents] of [['2026-02-28', 5], ['2026-02-28T12:00', -5], ['2999-02-28', -5]] as const) await expect(it.accounts.snapshot(id, { date, balanceCents })).rejects.toThrow('Invalid loan principal')
    for (const body of [{ group: 'credit' }, { mode: 'auto' }, { currency: 'USD' }, { repaymentDay: 5 }]) await expect(it.accounts.write(body as never, id)).rejects.toMatchObject({ status: 400 })
    await expect(it.accounts.write({ name: '假贷款', group: 'loan', mode: 'manual', currency: 'CNY' }, undefined)).rejects.toThrow('Invalid account')
    await expect(it.accounts.write({ group: 'loan' }, 'bank:合成银行:0011')).rejects.toThrow('Invalid account')
    expect(await tables(it)).toEqual(before)
    expect(await it.accounts.write({ name: '新名字' }, id)).toMatchObject({ name: '新名字', group: 'loan' })
  })

  it('knows a new rate from its day on, and the first one for the time before too', async () => {
    const it = await create()
    const id = await it.loan({ ...input, rate: null })
    await it.pay('feb', '2026-02-20', 5_000_00)
    await it.pay('march', '2026-03-20', 5_000_00)
    await it.loans.setRate(id, { rate: 3.6, from: '2026-03-01' })
    expect((await it.loans.view(id)).cents).toBe(794_792_20)
    const view = await it.loans.setRate(id, { rate: 4.2, from: '2026-03-01' })
    expect([view.rate, view.payments[0].interestCents]).toEqual([4.2, 2_790_90])
  })
})

describe('an account that was there before', () => {
  async function kept(it: LoanLedger) {
    const { id } = await it.accounts.write({ name: '手记的房贷', group: 'credit', mode: 'manual', currency: 'CNY', repaymentDay: 20 } as never)
    await it.type(id, '2025-12-31', 802_600_00)
    await it.type(id, '2026-01-31', 800_000_00)
    return id
  }

  it('becomes the loan with its typed balances, without a break, and is again what it was', async () => {
    const it = await create()
    const id = await kept(it)
    await payments(it)
    const before = { tables: await tables(it), pages: await pages(it) }
    expect((await it.loans.proposal()).accounts).toEqual([{ id, name: '手记的房贷', cents: -800_000_00, date: '2026-01-31' }])
    expect(await it.loan({ ...input, accountId: id, principalCents: null, date: null })).toBe(id)
    expect((await it.loans.proposal()).accounts).toEqual([])
    const january = await it.bridge('2026-01')
    expect(january).toMatchObject({ change: -2_400_00, spending: 5_000_00, loan_repaid: 2_600_00, adjustments: 0, unexplained: 0 })
    expect((await it.loans.view(id))).toMatchObject({ converted: true, principals: [{ date: '2026-01-31', interestCents: 2_400_00 }, { date: '2025-12-31', state: 'first' }] })
    expect((await it.metrics.read()).repayments('2026-03-01')).toEqual([])
    await it.loans.remove(id)
    expect(await tables(it)).toEqual(before.tables)
    expect(await pages(it)).toEqual(before.pages)
    expect(await it.db.account.findUnique({ where: { id } })).toMatchObject({ dashboardGroup: 'credit', repaymentDay: 20, mode: 'manual' })
  })

  it('is refused when its balances are no debt', async () => {
    const it = await create()
    const { id } = await it.accounts.write({ name: '现金', group: 'bank', mode: 'manual', currency: 'CNY' } as never)
    await expect(it.loans.add({ ...input, accountId: id, principalCents: null, date: null })).rejects.toThrow('不是欠款')
    await it.accounts.snapshot(id, { date: '2026-01-31', balanceCents: 5 })
    await expect(it.loans.add({ ...input, accountId: id })).rejects.toThrow('不是欠款')
    expect((await it.loans.proposal()).accounts).toEqual([])
  })

  it('is shown and compared by the old sums as the old account, and marked rows follow the old rule', async () => {
    const it = await create()
    const id = await kept(it)
    await payments(it)
    const old = { pages: await pages(it, it.sums), figures: (await compare(await readBooks(it.db))).figures }
    await it.loan({ ...input, accountId: id, principalCents: null, date: null })
    await it.loan({ ...input, name: '合成公积金贷', principalCents: 300_000_00, rate: 2.85, payments: [] })
    expect(await pages(it, it.sums)).toEqual(old.pages)
    const moment = await readBooks(it.db)
    expect(moment.loans.list).toHaveLength(2)
    expect(await compare(moment)).toMatchObject({ figures: old.figures, differences: {} })
    expect((await it.sums.read()).accounts.find(account => account.id === id)).toMatchObject({ dashboardGroup: 'credit', repaymentDay: 20 })
    // A fault in the other books is still found.
    const wrong = journal({ ...moment, loans: { list: [], choices: new Map() } }).filter(({ origin }) => origin.id !== 'rent')
    expect((await compare(moment, wrong)).differences).not.toEqual({})
  })

  it('is not there at all for the old sums when only the loan made it', async () => {
    const it = await create()
    await payments(it)
    const old = await pages(it, it.sums)
    const id = await it.loan()
    expect(await pages(it, it.sums)).toEqual(old)
    expect((await compare(await readBooks(it.db))).differences).toEqual({})
    const loans = new LoansService(it.db, it.sums, {}, async () => 'sums')
    expect(await loans.proposal()).toEqual({ available: false, accounts: [], payments: [] })
    for (const call of [loans.preview(input), loans.add(input), loans.previewRemoval(id)]) await expect(call).rejects.toThrow('以前的算法')
    await expect(loans.view(id)).rejects.toThrow('没有这笔贷款')
    // The choice of the owner in the settings does the same.
    await chooseFigures('sums', it.data)
    expect(sumsOf(await readBooks(it.db)).accounts.length).toBeGreaterThan(0)
  })
})
