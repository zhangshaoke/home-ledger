import { bankKey, lender, loanLedgers, type LoanLedger } from './loans.test-helper'

jest.setTimeout(60_000)
const ledgers = loanLedgers()
beforeAll(() => ledgers.before())
afterEach(() => ledgers.close())
afterAll(() => ledgers.after())
const create = () => ledgers.create()
const instalment = 5_000_00
/** The estimate of a month end, and whether the page says 等账单. */
const left = async (it: LoanLedger, id: string, month: string) => {
  const { loan } = (await it.metrics.account(id, month)).account
  return loan && [loan.cents, loan.estimated, loan.waiting]
}

describe('the bridge of net worth', () => {
  const close = { adjustments: 0, unrecorded: 0, unexplained: 0 }

  it('has the day on which the books begin to know a loan as a line of its own, and no change across it', async () => {
    const it = await create()
    const id = await it.loan()
    expect(await it.bridge('2026-01')).toEqual({ total: 200_000_00, change: null, spending: 0, loan_start: -800_000_00, ...close })
    const { netWorth } = await it.metrics.overview('month', '2026-01')
    expect([netWorth.change.reasons, netWorth.changeRate]).toEqual([['loan_not_counted'], null])
    expect(netWorth.yearChange).toMatchObject({ cents: null, reasons: ['loan_not_counted'] })
    // The year as a whole goes across that day, February does not.
    expect((await it.metrics.overview('year', '2026-12')).netWorth.change.cents).toBeNull()
    expect((await it.metrics.overview('month', '2026-02')).netWorth).toMatchObject({ change: { cents: 0 }, yearChange: { cents: null }, changeRate: 0 })
    const accounts = await it.metrics.accounts('2026-01')
    expect([accounts.netWorth.change.cents, accounts.netWorth.changeRate, accounts.liabilities.changeRate]).toEqual([null, null, null])
    // An earlier month is partial, and has no debt.
    const earlier = await it.metrics.overview('month', '2025-12')
    expect(earlier.netWorth.total).toEqual({ cents: 1_000_000_00, partial: true, reasons: ['loan_not_counted'] })
    expect([earlier.netWorth.liabilities.cents, earlier.netWorth.loan]).toEqual([0, null])
    // An older figure moves the beginning.
    await it.type(id, '2025-12-31', 802_600_00)
    expect(await it.bridge('2026-02')).toEqual({ total: 200_000_00, change: 0, spending: 0, ...close })
    expect((await it.metrics.overview('year', '2026-12')).netWorth.change.cents).not.toBeNull()
  })

  it('closes in a normal month: 5,000.00 spent, 2,600.00 of it repaid', async () => {
    const it = await create()
    const id = await it.loan()
    await it.pay('feb', '2026-02-20', instalment)
    const month = { total: 197_600_00, change: -2_400_00, spending: 5_000_00, loan_repaid: 2_600_00, ...close }
    expect(await it.bridge('2026-02')).toEqual(month)
    expect((await it.metrics.overview('month', '2026-02')).expense.repaid).toEqual({ cents: 2_600_00, estimated: true })
    await it.type(id, '2026-02-28', 797_400_00)
    expect(await it.bridge('2026-02')).toEqual(month)
    expect((await it.metrics.overview('month', '2026-02')).expense.repaid).toEqual({ cents: 2_600_00, estimated: false })
  })

  it.each([
    ['marked as principal', true, 5_000_00, 3_007_28],
    ['not marked', false, 305_000_00, 303_007_28],
  ])('closes with a prepayment that is %s', async (_, principal, spending, line) => {
    const it = await create()
    const id = await it.loan({ principalCents: 797_400_00, date: '2026-02-28', payments: [{ payee: lender, cents: instalment }, ...principal ? [] : [{ payee: lender, cents: 300_000_00 }]] })
    await it.pay('more', '2026-03-12', 300_000_00, { principal })
    await it.pay('march', '2026-03-20', instalment)
    await it.type(id, '2026-03-31', 494_392_72)
    expect(await it.bridge('2026-03')).toEqual({ total: 1_000_000_00 - 305_000_00 - 494_392_72, change: -1_992_72, spending, loan_repaid: line, ...close })
    expect((await it.loans.view(id)).principals[0]).toMatchObject({ interestCents: 1_992_72, state: 'clear' })
    // What is no spending is no part of the spending.
    expect((await it.metrics.overview('month', '2026-03')).expense.repaid).toEqual({ cents: line, estimated: false })
    expect(await it.questions()).toEqual([])
  })

  it('closes when the housing fund pays from outside the books', async () => {
    const it = await create()
    const id = await it.loan({ principalCents: 400_000_00, rate: 2.85, payments: [] })
    await it.loans.addPayment(id, { date: '2026-02-20', cents: 2_000_00 })
    expect(await it.bridge('2026-02')).toEqual({ total: 601_050_00, change: 1_050_00, spending: 0, loan_repaid: 1_050_00, ...close })
    expect((await it.metrics.overview('month', '2026-02')).expense.repaid).toBeNull()
    expect((await it.loans.view(id)).payments).toEqual([expect.objectContaining({ kind: 'outside', cents: 2_000_00, repaidCents: 1_050_00, interestCents: 950_00 })])
  })

  it('keeps the open amount out of 还本金 while a statement is missing, and takes it back later', async () => {
    const it = await create()
    const id = await it.loan()
    await it.type(id, '2026-02-28', 797_400_00)
    expect(await it.bridge('2026-02')).toEqual({ total: 202_600_00, change: 2_600_00, spending: 0, loan_open: 2_600_00, ...close })
    expect(await left(it, id, '2026-02')).toEqual([797_400_00, false, true])
    expect((await it.loans.view(id))).toMatchObject({ openCents: 2_600_00, repaidCents: null, interestCents: null, principals: [{ state: 'waiting', interestCents: null }, { state: 'first' }] })
    // The instalment of February is booked in March, and the one of March too.
    await it.pay('feb', '2026-03-01', instalment)
    await it.pay('march', '2026-03-20', instalment)
    await it.type(id, '2026-03-31', 794_792_20)
    expect(await it.bridge('2026-03')).toEqual({ total: 195_207_80, change: -7_392_20, spending: 10_000_00, loan_repaid: 5_207_80, loan_open: -2_600_00, ...close })
    expect(await left(it, id, '2026-03')).toEqual([794_792_20, false, false])
    expect((await it.loans.view(id)).interestCents).toBe(4_792_20)
    expect(await it.questions()).toEqual([])
  })

  it('is as if nothing had been missing once the late statement is there', async () => {
    const it = await create()
    const id = await it.loan()
    await it.type(id, '2026-02-28', 797_400_00)
    await it.pay('feb', '2026-02-20', instalment)
    expect(await it.bridge('2026-02')).toEqual({ total: 197_600_00, change: -2_400_00, spending: 5_000_00, loan_repaid: 2_600_00, ...close })
    expect((await it.loans.view(id)).principals[0]).toMatchObject({ state: 'clear', interestCents: 2_400_00, correctionCents: 0 })
  })

  it('closes inside a period without a rate, and a marked prepayment falls on its own day', async () => {
    const it = await create()
    const id = await it.loan({ rate: null })
    await it.pay('feb', '2026-02-20', instalment)
    expect(await it.bridge('2026-02')).toEqual({ total: 195_000_00, change: -5_000_00, spending: 5_000_00, ...close })
    expect((await it.metrics.overview('month', '2026-02')).expense.repaid).toEqual({ cents: null, estimated: false })
    await it.pay('more', '2026-03-12', 300_000_00, { principal: true })
    await it.pay('march', '2026-03-20', instalment)
    expect(await it.bridge('2026-03')).toEqual({ total: 190_000_00, change: -5_000_00, spending: 5_000_00, ...close })
    expect(await left(it, id, '2026-03')).toEqual([500_000_00, true, false])
    // The next figure brings the rest of the step: 5,607.28 and 10,000.00 paid.
    await it.type(id, '2026-04-10', 494_392_72)
    expect(await it.bridge('2026-04')).toEqual({ total: 195_607_28, change: 5_607_28, spending: 0, loan_repaid: 5_607_28, ...close })
    expect((await it.loans.view(id)).interestCents).toBe(4_392_72)
  })

  it('closes in every month of a year that is typed once, and no month end moves', async () => {
    const it = await create()
    const id = await it.loan()
    for (let month = 2; month <= 12; month++) await it.pay('m' + month, `2026-${String(month).padStart(2, '0')}-20`, instalment)
    const months = Array.from({ length: 11 }, (_, i) => `2026-${String(i + 2).padStart(2, '0')}`)
    const ends = async () => Promise.all(months.slice(0, -1).map(async month => (await it.bridge(month)).total))
    const before = await ends()
    for (const month of months) expect([month, await it.bridge(month)]).toEqual([month, expect.objectContaining(close)])
    await it.type(id, '2026-12-31', 771_000_00)
    expect(await ends()).toEqual(before)
    for (const month of months) expect([month, await it.bridge(month)]).toEqual([month, expect.objectContaining(close)])
    const [last] = (await it.loans.view(id)).principals
    expect(last.correctionCents).not.toBe(0)
    expect(last.interestCents).toBe(55_000_00 - 29_000_00)
  })
})

describe('the other readers', () => {
  it('shows assets and debts apart, the loan under debts, and the note about the home', async () => {
    const it = await create()
    const id = await it.loan()
    await it.pay('feb', '2026-02-20', instalment)
    const { assets, liabilities, loan, groups } = await it.metrics.accounts('2026-02')
    expect([assets.value.cents, liabilities.value.cents]).toEqual([995_000_00, -797_400_00])
    expect(loan).toEqual({ cents: 797_400_00, date: '2026-01-31', estimated: true, waiting: false, home: false })
    expect(groups.map(({ group, name }) => [group, name])).toContainEqual(['loan', '贷款'])
    expect(groups.find(({ group }) => group === 'loan')!.accounts).toEqual([expect.objectContaining({ id, loan })])
    const overview = await it.metrics.overview('month', '2026-02')
    expect(overview.netWorth).toMatchObject({ loan, assets: { cents: 995_000_00 }, liabilities: { cents: -797_400_00 } })
    const home = await it.accounts.write({ name: '我家的房子', group: 'bank', mode: 'manual', currency: 'CNY' } as never)
    expect((await it.metrics.accounts('2026-02')).loan!.home).toBe(true)
    // An account for the rent deposit or the housing fund is no home.
    await it.db.account.update({ where: { id: home.id }, data: { name: '住房公积金' } })
    expect((await it.metrics.accounts('2026-02')).loan!.home).toBe(false)
  })

  it('has no group for loans as long as there is none', async () => {
    const it = await create()
    expect((await it.metrics.accounts('2026-02')).groups.map(({ group }) => group)).toEqual(['bank', 'platform', 'credit', 'invest'])
    expect((await it.metrics.overview('month', '2026-02')).netWorth.loan).toBeNull()
  })

  it('counts the whole instalment as spending in every place, as before the loan', async () => {
    const it = await create()
    const spending = async () => {
      const { expense: { value, count, dailyAverageCents, series, changeRate }, income, surplus, savings, pace, allocation } = await it.metrics.overview('month', '2026-02')
      const ledger = await it.metrics.read()
      return JSON.stringify({ value, count, dailyAverageCents, series, changeRate, income, surplus, savings, pace, allocation, category: ledger.categorySummary('2026-02', 'expense'), housing: ledger.categoryDetail('housing-1', '2026-02') })
    }
    await it.pay('salary', '2026-02-05', 10_000_00, { kind: 'income', counterparty: '合成公司' })
    await it.pay('feb', '2026-02-20', instalment)
    await it.pay('more', '2026-02-21', 1_000_00, { principal: true })
    const before = await spending()
    expect((await it.metrics.overview('month', '2026-02')).savings.rate).toBe(0.5)
    await it.loan()
    expect(await spending()).toBe(before)
    expect((await it.metrics.overview('month', '2026-02')).expense).toMatchObject({ value: { cents: instalment }, repaid: { cents: 2_600_00 } })
  })

  it('says nothing about a card: no warning, no day of repayment, no target of a card repayment', async () => {
    const it = await create()
    const id = await it.loan()
    await it.pay('feb', '2026-02-20', instalment)
    const ledger = await it.metrics.read()
    expect(ledger.repayments('2026-02-28')).toEqual([])
    const { findings, facts } = await it.advice.judgement()
    expect(facts.accounts.find(account => account.id === id)).toMatchObject({ part: 'loan', group: 'loan' })
    expect(findings.map(({ id }) => id)).not.toContain('card_debt')
    expect(facts.distribution.parts.find(({ key }) => key === 'loan')).toMatchObject({ cents: -797_400_00 })
    expect(facts.distribution.parts.some(({ key }) => key === 'debt')).toBe(false)
  })

  it('moves marked rows of a loan out of 未记录账户往来, and leaves others there', async () => {
    const it = await create()
    await it.pay('more', '2026-03-12', 100_000_00, { principal: true })
    await it.pay('foreign', '2026-03-13', 7_000_00, { principal: true, counterparty: '另一家合成银行' })
    expect(await it.bridge('2026-03')).toMatchObject({ unrecorded: -107_000_00, unexplained: 0 })
    await it.loan()
    await it.answer('loan_payment:foreign', 'none')
    expect(await it.bridge('2026-03')).toMatchObject({ unrecorded: -7_000_00, unexplained: 0, change: -7_000_00 })
  })

  it('takes a refunded instalment back from its period', async () => {
    const it = await create()
    const id = await it.loan()
    await it.pay('feb', '2026-02-20', instalment)
    await it.pay('twice', '2026-02-21', instalment)
    await it.pay('back', '2026-03-02', instalment, { kind: 'refund', parentId: 'twice' })
    await it.pay('march', '2026-03-20', instalment)
    expect(await left(it, id, '2026-02')).toEqual([792_400_00, true, false])
    expect(await left(it, id, '2026-03')).toEqual([794_792_20, true, false])
    for (const month of ['2026-02', '2026-03']) expect(await it.bridge(month)).toMatchObject({ unexplained: 0, adjustments: 0 })
    expect((await it.bridge('2026-03')).spending).toBe(0)
  })

  it('tells two loans apart, and a payment that fits both becomes a question', async () => {
    const it = await create()
    const first = await it.loan({ principalCents: 600_000_00 })
    const second = await it.loan({ name: '合成公积金贷', principalCents: 400_000_00, rate: 2.85, payments: [{ payee: '合成公积金中心', cents: 2_000_00 }] })
    await it.pay('a', '2026-02-20', instalment)
    await it.pay('b', '2026-02-18', 2_000_00, { counterparty: '合成公积金中心' })
    expect([await left(it, first, '2026-02'), await left(it, second, '2026-02')]).toEqual([[596_800_00, true, false], [398_950_00, true, false]])
    expect(await it.bridge('2026-02')).toMatchObject({ change: -2_750_00, spending: 7_000_00, loan_repaid: 4_250_00, unexplained: 0 })
    expect(await it.questions()).toEqual([])
    await it.pay('c', '2026-03-05', 777_00)
    const [question] = await it.questions()
    expect([question.id, question.actions.map(({ id }) => id)]).toEqual(['loan_payment:c', expect.arrayContaining([`loan:${first}`, `loan:${second}`, `usual:${second}`, 'none'])])
    await it.answer(question.id, `loan:${second}`)
    expect(await it.questions()).toEqual([])
    expect((await it.loans.view(second)).payments[0]).toMatchObject({ id: 'c', cents: 777_00 })
    await expect(it.answer(question.id, 'none')).rejects.toThrow('Inbox item not found')
  })
})

describe('questions', () => {
  it('reads the books once for the overview, and never for itself without a loan', async () => {
    const it = await create()
    const read = jest.spyOn(it.metrics, 'read')
    await it.inbox.find(inbox => inbox.types.includes('loan_check'))!.list()
    expect(read).not.toHaveBeenCalled()
    await it.loan()
    await it.pay('odd', '2026-02-20', 777_00)
    expect((await it.metrics.overview('month', '2026-02')).inboxCount).toBe(1)
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('asks which loan a prepayment to a bank with two loans belongs to', async () => {
    const it = await create()
    const first = await it.loan({ principalCents: 600_000_00 })
    const second = await it.loan({ name: '合成车贷', principalCents: 90_000_00, payments: [{ payee: lender, cents: 2_000_00 }] })
    await it.pay('more', '2026-03-12', 50_000_00, { principal: true })
    expect(await it.bridge('2026-03')).toMatchObject({ unrecorded: -50_000_00, unexplained: 0 })
    const [question] = await it.questions()
    // A prepayment has no usual amount.
    expect([question.id, question.actions.map(({ id }) => id).sort()]).toEqual(['loan_payment:more', [`loan:${first}`, `loan:${second}`, 'none'].sort()])
    await it.answer(question.id, `loan:${second}`)
    expect([await left(it, first, '2026-03'), await left(it, second, '2026-03')]).toEqual([[600_000_00, false, false], [40_000_00, true, false]])
    expect(await it.bridge('2026-03')).toMatchObject({ unrecorded: 0, change: 0, unexplained: 0 })
  })

  it('asks about a figure that does not fit only when a statement covers the time', async () => {
    const it = await create()
    const id = await it.loan()
    await it.pay('feb', '2026-02-20', instalment)
    await it.db.sourceRecord.create({ data: { id: 'feb', source: 'cmb-debit', sourceAccount: bankKey, providerId: 'feb', contentHash: 'feb', occurrence: 1 } })
    await it.db.transaction.update({ where: { id: 'feb' }, data: { sourceRecordId: 'feb' } })
    await it.type(id, '2026-02-28', 797_400_00)
    await it.type(id, '2026-03-31', 794_792_20)
    expect(await it.questions()).toEqual([])
    expect(await left(it, id, '2026-03')).toEqual([794_792_20, false, true])
    await it.statement('2026-02-01', '2026-03-31')
    const [question] = await it.questions()
    expect(question).toMatchObject({ type: 'loan_check', title: '合成房贷', accountId: id, month: '2026-03' })
    expect((await it.loans.view(id)).principals[0].state).toBe('question')
    await expect(it.answer(question.id, 'other')).rejects.toThrow('Invalid inbox action')
    // The instalment that the books do not have was paid from elsewhere.
    await it.loans.addPayment(id, { date: '2026-03-20', cents: instalment })
    expect(await it.questions()).toEqual([])
    expect((await it.loans.view(id)).principals[0]).toMatchObject({ state: 'clear', interestCents: 2_392_20 })
    const [payment] = (await it.loans.view(id)).payments
    await it.loans.removePayment(id, payment.id)
    expect(await it.questions()).toHaveLength(1)
    await it.answer(question.id, 'accept')
    expect(await it.questions()).toEqual([])
    expect(await it.bridge('2026-03')).toMatchObject({ unexplained: 0, loan_repaid: 2_607_80 })
  })

  it('asks about a payment after the end, and about one that the rule does not know', async () => {
    const it = await create()
    const id = await it.loan({ principalCents: 6_000_00 })
    await it.pay('feb', '2026-02-20', instalment)
    await it.pay('march', '2026-03-20', instalment)
    await it.pay('april', '2026-04-20', instalment)
    expect(await left(it, id, '2026-04')).toEqual([0, true, false])
    expect(await it.bridge('2026-04')).toMatchObject({ change: -5_000_00, spending: 5_000_00, unexplained: 0 })
    const [question] = await it.questions()
    expect([question.id, question.actions.map(({ id }) => id)]).toEqual(['loan_payment:april', ['none']])
    expect(question.detail).toContain('已经还清')
    await it.answer(question.id, 'none')
    expect(await it.questions()).toEqual([])
    // Rent has the same category. Only what says that it repays a loan is asked about.
    await it.pay('rent', '2026-02-10', 3_000_00, { counterparty: '合成房东' })
    await it.pay('said', '2026-02-11', 3_100_00, { counterparty: '别的银行', description: '贷款还款' })
    await it.pay('old', '2026-01-11', 3_100_00, { counterparty: '别的银行', description: '贷款还款' })
    expect((await it.questions()).map(({ id }) => id)).toEqual(['loan_payment:said'])
    await it.answer('loan_payment:said', `usual:${id}`)
    expect((await it.loans.view(id)).payees).toHaveLength(2)
  })
})
