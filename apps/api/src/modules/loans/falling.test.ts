import type { LoanInput } from '@ledger/shared'
import { bankKey, lender, loanLedgers, type LoanLedger } from './loans.test-helper'

jest.setTimeout(60_000)
const ledgers = loanLedgers()
beforeAll(() => ledgers.before())
afterEach(() => ledgers.close())
afterAll(() => ledgers.after())
const create = () => ledgers.create()
const day = (month: number, of = 20) => `2026-${String(month).padStart(2, '0')}-${of}`
/** 3,000.00 of principal every month and the interest of the rest: 5,160.00 in February and 9.00 less each month. */
const falls = (month: number) => 5_160_00 - (month - 2) * 9_00
const home: Partial<LoanInput> = { principalCents: 720_000_00, payments: [{ payee: lender, cents: falls(3), falling: true }] }
const pay = async (it: LoanLedger, months: number[], cents = falls, prefix = 'm') => { for (const month of months) await it.pay(prefix + month, day(month), cents(month)) }
const asked = async (it: LoanLedger) => (await it.questions()).map(({ id }) => id).sort()
const left = async (it: LoanLedger, id: string) => (await it.loans.view(id)).cents

describe('the same principal every month', () => {
  it('is proposed as one series that falls, beside payments that stay the same', async () => {
    const it = await create()
    await pay(it, [1, 2, 3, 4, 5])
    for (const month of [1, 2, 3]) await it.pay('rent' + month, day(month, 21), 3_000_00, { counterparty: '合成房东' })
    await it.pay('early', day(4, 25), 50_000_00)
    expect((await it.loans.proposal()).payments).toEqual([
      { payee: lender, name: lender, cents: falls(5), count: 5, last: day(5), day: 20, fallCents: 9_00 },
      { payee: lender, name: lender, cents: 50_000_00, count: 1, last: day(4, 25), day: 25, fallCents: null },
      { payee: '合成房东', name: '合成房东', cents: 3_000_00, count: 3, last: day(3, 21), day: 21, fallCents: null },
    ])
  })

  it('asks nothing in ordinary months, also for the ones that come later', async () => {
    const it = await create()
    await pay(it, [2, 3])
    const id = await it.loan(home)
    await pay(it, [4, 5, 6, 7, 8, 9, 10, 11, 12])
    expect(await asked(it)).toEqual([])
    const view = await it.loans.view(id)
    expect(view.cents).toBe(720_000_00 - 11 * 3_000_00)
    expect(view.payments.map(({ repaidCents }) => repaidCents)).toEqual(Array(11).fill(3_000_00))
    expect(view.payees).toEqual([{ payee: lender, cents: falls(12), falling: true }])
    for (let month = 2; month <= 12; month++) expect(await it.bridge(day(month).slice(0, 7))).toMatchObject({ spending: falls(month), loan_repaid: 3_000_00, unexplained: 0, adjustments: 0 })
    await it.type(id, '2026-12-31', 687_000_00)
    expect((await it.loans.view(id)).principals[0]).toMatchObject({ state: 'clear', correctionCents: 0 })
  })

  it('still asks about an early repayment and a foreign payment to the same bank', async () => {
    const it = await create()
    await pay(it, [2, 3, 4])
    const id = await it.loan(home)
    await it.pay('early', day(5, 12), 100_000_00)
    await it.pay('foreign', day(5, 13), 888_00)
    await it.pay('close', day(5, 14), falls(5) - 60_00)
    await pay(it, [5])
    expect(await asked(it)).toEqual(['loan_payment:close', 'loan_payment:early', 'loan_payment:foreign'])
    expect(await left(it, id)).toBe(708_000_00)
  })

  it('goes on after a month that is missing, and takes it when it comes', async () => {
    const it = await create()
    await pay(it, [2, 3])
    const id = await it.loan(home)
    await pay(it, [5, 6])
    expect(await asked(it)).toEqual([])
    expect((await it.loans.view(id)).payments).toHaveLength(4)
    await pay(it, [4])
    expect(await asked(it)).toEqual([])
    expect(await left(it, id)).toBe(705_000_00)
  })

  it('asks once about a new rate, and then knows the new series', async () => {
    const it = await create()
    await pay(it, [2, 3, 4, 5])
    const id = await it.loan(home)
    // 3.0 % from June on: 708,000.00 are left.
    const lower = (month: number) => 3_000_00 + 1_770_00 - (month - 6) * 7_50
    await it.loans.setRate(id, { rate: 3, from: '2026-06-01' })
    await pay(it, [6], lower)
    const [question] = await it.questions()
    expect([question.id, question.actions.map(({ id, label }) => [id.split(':')[0], label])]).toEqual(['loan_payment:m6', [
      ['loan', '是「合成房贷」的还款'], ['usual', '是「合成房贷」的还款，以后每月都是这个金额'], ['falling', '是「合成房贷」的还款，以后每月递减'], ['none', '不是还贷款']]])
    await it.answer(question.id, `falling:${id}`)
    await pay(it, [7, 8, 9], lower)
    expect(await asked(it)).toEqual([])
    const view = await it.loans.view(id)
    expect([view.cents, view.payments.length]).toEqual([720_000_00 - 8 * 3_000_00, 8])
    expect(view.payees).toEqual([{ payee: lender, cents: lower(9), falling: true }])
  })

  it('can be chosen later for a loan that was set up with one payment as always the same', async () => {
    const it = await create()
    await pay(it, [2])
    const id = await it.loan({ ...home, payments: [{ payee: lender, cents: falls(2) }] })
    await pay(it, [3])
    expect(await asked(it)).toEqual(['loan_payment:m3'])
    await it.answer('loan_payment:m3', `falling:${id}`)
    await pay(it, [4, 5])
    expect(await asked(it)).toEqual([])
    expect(await left(it, id)).toBe(708_000_00)
  })

  it('keeps two loans at one bank apart', async () => {
    const it = await create()
    // 1,500.00 of principal and 2.85 %: the bank rounds.
    const second = (month: number) => Math.round(1_500_00 + (360_000_00 - (month - 2) * 1_500_00) * 2.85 / 1200)
    await pay(it, [2, 3, 4])
    await pay(it, [2, 3, 4], second, 'f')
    expect((await it.loans.proposal()).payments.map(({ cents, count, fallCents }) => [cents, count, fallCents])).toEqual([[falls(4), 3, 9_00], [second(4), 3, 3_56]])
    const a = await it.loan(home)
    expect((await it.loans.proposal()).payments.map(({ cents }) => cents)).toEqual([second(4)])
    const b = await it.loan({ name: '合成公积金贷', principalCents: 360_000_00, rate: 2.85, payments: [{ payee: lender, cents: second(4), falling: true }] })
    expect((await it.loans.proposal()).payments).toEqual([])
    await pay(it, [5, 6, 7])
    await pay(it, [5, 6, 7], second, 'f')
    expect(await asked(it)).toEqual([])
    expect([await left(it, a), await left(it, b)]).toEqual([702_000_00, 351_000_00])
    // The same series cannot be a second loan, whatever month it is taken from.
    await expect(it.loan({ ...home, name: '再来一次', principalCents: 100_00, payments: [{ payee: lender, cents: falls(6), falling: true }] })).rejects.toThrow('已经属于「合成房贷」')
  })

  it.each([
    ['to somebody else', { counterparty: '合成房东' }], ['that the owner said belong to no loan', {}], ['of principal only', { principal: true }],
  ])('learns nothing from other payments %s', async (name, more) => {
    const it = await create()
    await pay(it, [3])
    await it.loan(home)
    for (const month of [4, 5, 6, 7, 8]) {
      await it.pay('other' + month, day(month, 21), falls(3) - (month - 3) * 30_00, more)
      if (name.includes('no loan')) await it.db.loanChoice.create({ data: { transactionId: 'other' + month, loanId: null } })
    }
    await pay(it, [4, 5])
    expect(await asked(it)).toEqual([])
  })

  it('asks when a payment fits two loans', async () => {
    const it = await create()
    await pay(it, [2, 3, 4])
    await it.loan(home)
    await it.loan({ name: '合成车贷', principalCents: 90_000_00, payments: [{ payee: lender, cents: falls(5) }] })
    await pay(it, [5])
    expect(await asked(it)).toEqual(['loan_payment:m5'])
  })

  it('says 等账单 without a rate only while something is missing', async () => {
    const it = await create()
    // 1,000.00 of principal, so that the interest of June is more than the principal of May. The last payment is the smallest one.
    const slow = (month: number) => 3_160_00 - (month - 2) * 3_00
    await pay(it, [2, 3, 4, 6, 7], slow)
    const id = await it.loan({ ...home, rate: null, payments: [{ payee: lender, cents: slow(7), falling: true }] })
    await it.type(id, '2026-02-28', 719_000_00)
    await it.type(id, '2026-04-30', 717_000_00)
    expect((await it.loans.view(id))).toMatchObject({ openCents: 0, repaidCents: 3_000_00, interestCents: 2_160_00 + 2_157_00 + 2_154_00 })
    // May is missing. June is ordinary and does not explain it.
    await it.type(id, '2026-05-31', 716_000_00)
    await it.type(id, '2026-06-30', 715_000_00)
    expect((await it.loans.view(id)).principals.map(({ state }) => state)).toEqual(['clear', 'waiting', 'clear', 'clear', 'first'])
  })

  it('finds the statements of the paying account', async () => {
    const it = await create()
    await pay(it, [2, 3])
    await it.db.sourceRecord.create({ data: { id: 'm2', source: 'cmb-debit', sourceAccount: bankKey, providerId: 'm2', contentHash: 'm2', occurrence: 1 } })
    await it.db.transaction.update({ where: { id: 'm2' }, data: { sourceRecordId: 'm2' } })
    const id = await it.loan({ ...home, date: '2026-03-31', principalCents: 714_000_00 })
    await it.type(id, '2026-04-30', 711_000_00)
    expect(await asked(it)).toEqual([])
    await it.statement('2026-04-01', '2026-04-30')
    expect((await it.questions()).map(({ type }) => type)).toEqual(['loan_check'])
  })

  it('waits for the statements of its own account, whatever is known about another loan', async () => {
    const it = await create()
    const from = 'bank:合成银行:0022'
    await it.db.account.create({ data: { id: from, name: '合成银行 0022', kind: 'bank' } })
    for (const month of [2, 3]) await it.pay('m' + month, day(month), falls(month), { from })
    const id = await it.loan({ ...home, date: '2026-03-31', principalCents: 714_000_00 })
    await it.loan({ name: '合成车贷', principalCents: 90_000_00, payments: [{ payee: '合成银行', cents: 2_000_00 }] })
    await it.pay('car', day(2), 2_000_00, { counterparty: '合成银行' })
    await it.db.sourceRecord.create({ data: { id: 'car', source: 'cmb-debit', sourceAccount: bankKey, providerId: 'car', contentHash: 'car', occurrence: 1 } })
    await it.db.transaction.update({ where: { id: 'car' }, data: { sourceRecordId: 'car' } })
    await it.statement('2026-04-01', '2026-04-30')
    await it.type(id, '2026-04-30', 711_000_00)
    expect((await it.loans.view(id)).principals[0].state).toBe('waiting')
  })

  it('refuses a series that starts with no payment of the books', async () => {
    const it = await create()
    await expect(it.loan(home)).rejects.toMatchObject({ status: 400 })
    for (const falling of ['yes', 1, null]) await expect(it.loan({ payments: [{ payee: lender, cents: 5_000_00, falling: falling as never }] })).rejects.toMatchObject({ status: 400 })
    expect(await it.db.loan.count()).toBe(0)
  })
})

describe('the same instalment every month', () => {
  it('asks once about a new rate, and nothing after a month that is missing', async () => {
    const it = await create()
    await pay(it, [2, 3], () => 5_000_00)
    const id = await it.loan()
    await pay(it, [5], () => 5_000_00)
    expect(await asked(it)).toEqual([])
    await pay(it, [6], () => 4_880_00)
    expect(await asked(it)).toEqual(['loan_payment:m6'])
    await it.answer('loan_payment:m6', `usual:${id}`)
    await pay(it, [7, 8], () => 4_880_00)
    expect(await asked(it)).toEqual([])
    const view = await it.loans.view(id)
    expect(view.payments).toHaveLength(6)
    expect(view.payees).toEqual([{ payee: lender, cents: 4_880_00, falling: false }, { payee: lender, cents: 5_000_00, falling: false }])
  })

  it('is not proposed as a series that falls after its rate went down', async () => {
    const it = await create()
    await pay(it, [1, 2, 3, 4, 5], () => 5_000_00)
    await pay(it, [6], () => 4_990_00)
    expect((await it.loans.proposal()).payments.map(({ cents, count, fallCents }) => [cents, count, fallCents])).toEqual([[5_000_00, 5, null], [4_990_00, 1, null]])
  })
})
