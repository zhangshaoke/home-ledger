import type { UtilityReadingInput, UtilityTier } from '@ledger/shared'
import { shiftDay } from '../investments/dates'
import { monthEnd, monthOffset } from '../metrics/metrics.service'
import { readBills } from './bills'
import { dateOf, dayOf } from './days'
import { utilityOf } from './detect'
import { estimate, rough } from './estimate'
import { Model, type Payment, type UtilityFacts } from './model'
import { commonPrice, Prices, type Tariff } from './tariff'

const tiers: UtilityTier[] = [
  { upTo: 2760, price: .538, peak: .568, valley: .288 }, { upTo: 4800, price: .588, peak: .618, valley: .338 }, { upTo: null, price: .838, peak: .868, valley: .588 },
]
const tariff: Tariff = { validFrom: '2024-05-30', tiers, timeOfUse: false, valleyShare: .4 }
const pay = (date: string, yuan: number, hidden = false): Payment => ({ date, cents: Math.round(yuan * 100), hidden })
const facts = (values: Partial<UtilityFacts>): UtilityFacts => ({ kind: 'electricity', payments: [], tariffs: [], readings: [], today: '2026-06-30', ...values })
const reading = (values: Partial<UtilityReadingInput>): UtilityReadingInput => ({ kind: 'electricity', type: 'balance', date: '2026-06-20', fromDate: null, cents: null, units: null, ...values })
const between = (model: Model, from: string, to: string) => model.between(dayOf(from), dayOf(to) + 1)!

/** Lives through the days: pays when the money is used up. */
function live(from: string, to: string, use: (month: number) => number, topUp: (index: number) => number, prices = new Prices([tariff])) {
  const payments: Payment[] = []
  const months = new Map<string, number>()
  let left = 0, used = 0
  for (let date = from; date <= to; date = shiftDay(date, 1)) {
    if (date.endsWith('01-01')) used = 0
    while (left <= 0) {
      const amount = topUp(payments.length)
      payments.push(pay(date, amount))
      left += amount * 100
    }
    const units = use(Number(date.slice(5, 7)))
    const cost = prices.cost(dayOf(date), used, units)
    left -= cost
    used += units
    months.set(date.slice(0, 7), (months.get(date.slice(0, 7)) ?? 0) + cost)
  }
  return { payments, months, left, used }
}
const seasons = (month: number) => [18, 17, 13, 7, 7, 10, 17, 18, 12, 7, 9, 15][month - 1]

it('knows a utility by its text and payee and leaves look-alikes alone', () => {
  const cases: [string, string, ReturnType<typeof utilityOf>][] = [
    ['电费-我家', '国网浙江省电力有限公司', 'electricity'], ['生活缴费', '合成市供电局', 'electricity'], ['水费', '合成水务有限公司', 'water'], ['缴费', '合成自来水公司', 'water'],
    ['燃气缴费', '合成燃气有限公司', 'gas'], ['话费充值', '合成商户', 'phone'], ['缴费', '中国移动', 'phone'], ['手机充值', '微信', 'phone'],
    ['充电', '国网电动汽车服务', null], ['充电费', '合成充电', null], ['酒水费', '合成酒馆', null], ['燃气灶', '合成燃气具店', null], ['宽带续费', '中国电信', null], ['午餐', '合成餐厅', null],
  ]
  for (const [description, name, kind] of cases) expect([description, utilityOf({ description, counterparty: name })]).toEqual([description, kind])
})

it('spreads regular top-ups over the time until the next one and leaves the edges out', () => {
  const payments = ['01-11', '02-10', '03-12', '04-11', '05-11', '06-10'].map(day => pay('2026-' + day, 100))
  const result = estimate(facts({ kind: 'gas', payments }))
  expect(result).toMatchObject({ prepaid: true, last: { date: '2026-06-10', cents: 10_000 }, tier: null, monthly: { cents: 10_000, months: ['2026-02', '2026-03', '2026-04', '2026-05'], certainty: 'rough' } })
  expect(result.monthly!.lowCents).toBeLessThan(10_000)
  expect(result.months.map(month => [month.month, month.open])).toEqual([['2026-02', false], ['2026-03', false], ['2026-04', false], ['2026-05', false], ['2026-06', true]])
  expect(result.notes).toEqual(expect.arrayContaining([expect.stringContaining('没有单价'), expect.stringContaining('去年同期')]))
  expect(result.runsOut!.from < '2026-07-09' && result.runsOut!.to > '2026-07-11').toBe(true)
  expect(result.next).toEqual({ date: '2026-07-10', cents: 10_000 })
})

it('finds the months of irregular top-ups within the range it names', () => {
  const life = live('2025-01-01', '2026-06-30', seasons, i => [200, 500, 200, 300][i % 4])
  const result = estimate(facts({ payments: life.payments, tariffs: [tariff] }))
  const truth = [...life.months].filter(([month]) => result.monthly!.months.includes(month)).map(([, cents]) => cents)
  const average = truth.reduce((sum, cents) => sum + cents, 0) / truth.length
  expect(result.monthly!.months).toHaveLength(12)
  expect(average).toBeGreaterThan(result.monthly!.lowCents)
  expect(average).toBeLessThan(result.monthly!.highCents)
  expect(Math.abs(result.monthly!.cents / average - 1)).toBeLessThan(.05)
  expect(Math.abs(result.tier!.used / life.used - 1)).toBeLessThan(.08)
  // The open time follows the summer of the year before.
  const july = live('2025-07-01', '2025-07-31', seasons, () => 1000).months.get('2025-07')!
  expect(Math.abs(result.coming[0].cents / july - 1)).toBeLessThan(.25)
  expect([result.notes, result.note]).toEqual([[], null])
})

it('takes a split top-up as one and keeps the sum', () => {
  const once = [pay('2026-01-05', 100), pay('2026-03-06', 100), pay('2026-05-05', 100)]
  const split = [pay('2026-01-05', 100), pay('2026-03-06', 50), pay('2026-03-06', 50), pay('2026-05-05', 50), pay('2026-05-07', 50)]
  const [a, b] = [once, split].map(payments => estimate(facts({ kind: 'phone', payments })))
  expect(b).toEqual({ ...a, last: { date: '2026-05-05', cents: 10_000 } })
})

it('lets an uneven amount among round ones settle the time before it', () => {
  const model = new Model(facts({ kind: 'gas', payments: [pay('2026-01-01', 100), pay('2026-03-02', 23.4), pay('2026-03-02', 100), pay('2026-05-01', 100), pay('2026-06-30', 100)] }))
  expect(between(model, '2026-01-01', '2026-03-01').cents).toBeCloseTo(12_340, 3)
  expect(between(model, '2026-03-02', '2026-04-30').cents).toBeCloseTo(10_000, 3)
  // Settled alone, the next top-up also pays for the days since.
  const alone = new Model(facts({ kind: 'gas', payments: [pay('2026-01-01', 100), pay('2026-03-02', 23.4), pay('2026-03-22', 100), pay('2026-05-01', 100)] }))
  expect(between(alone, '2026-03-02', '2026-04-30').cents).toBeCloseTo(10_000, 3)
  // A small discount is still a top-up.
  expect(between(new Model(facts({ kind: 'gas', payments: [pay('2026-01-01', 99.6), pay('2026-03-02', 100)] })), '2026-01-01', '2026-03-01').cents).toBeCloseTo(9960, 3)
})

it('changes the tier within a top-up and starts again on January 1', () => {
  const prices = new Prices([tariff])
  expect(prices.cost(dayOf('2026-08-01'), 2700, 100)).toBeCloseTo(60 * 53.8 + 40 * 58.8, 6)
  const flat = () => 15
  const life = live('2025-01-01', '2026-03-31', flat, () => 1000)
  const model = new Model(facts({ payments: life.payments, tariffs: [tariff], today: '2026-03-31' }))
  // The payments only fit an even use when both the steps and January 1 are counted.
  for (const month of ['2025-03', '2025-06', '2025-09', '2025-11', '2025-12', '2026-01']) {
    const { units } = between(model, month + '-01', month + '-28')
    expect([month, Math.abs(units / (28 * 15) - 1) < .02]).toEqual([month, true])
  }
  const tier = estimate(facts({ payments: life.payments, tariffs: [tariff], today: '2025-12-15' })).tier!
  expect(tier).toMatchObject({ year: '2025', number: 3, count: 3, price: .838, left: null, nextPrice: null, nextMonth: null, resetPrice: .538, assumedDays: 0 })
  const early = estimate(facts({ payments: life.payments.filter(row => row.date <= '2025-05-31'), tariffs: [tariff], today: '2025-05-31' }))
  expect(early.tier).toMatchObject({ number: 1, nextPrice: .588, nextMonth: '2025-07' })
  const december = estimate(facts({ payments: life.payments.filter(row => row.date <= '2025-12-15'), tariffs: [tariff], today: '2025-12-15' })).coming
  expect(december.map(month => [month.month, month.tier])).toEqual([['2026-01', 1], ['2026-02', 1], ['2026-03', 1]])
  expect(december[0].cents).toBeLessThan(15 * 31 * 60)
})

it('says when the year before the first payment is assumed', () => {
  const result = estimate(facts({ payments: [pay('2026-04-01', 200), pay('2026-05-01', 200), pay('2026-06-01', 200)], tariffs: [tariff] }))
  expect(result.tier!.assumedDays).toBe(90)
  expect(result.notes.join()).toContain('今年前 90 天')
})

it('uses more units for the same money with 峰谷 prices', () => {
  const payments = [pay('2026-01-01', 200), pay('2026-02-01', 200), pay('2026-03-01', 200)]
  const use = (timeOfUse: boolean) => between(new Model(facts({ payments, tariffs: [{ ...tariff, timeOfUse, valleyShare: .5 }] })), '2026-01-01', '2026-01-31').units
  expect(use(false)).toBeCloseTo(200 / .538, 3)
  expect(use(true)).toBeCloseTo(200 / .428, 3)
})

it('goes through a balance, says how far it was off, and trusts it for what is left', () => {
  const payments = [pay('2026-01-01', 300), pay('2026-03-02', 300), pay('2026-05-01', 300)]
  const readings = [reading({ date: '2026-05-30', cents: 9000 })]
  const model = new Model(facts({ payments, readings, today: '2026-05-31' }))
  expect(model.balance(dayOf('2026-05-31'))).toBeCloseTo(9000, 3)
  const result = estimate(facts({ payments, readings, today: '2026-05-31' }))
  expect(result.anchor).toEqual({ type: 'balance', date: '2026-05-30', estimated: 15_000, actual: 9000, unit: 'cents' })
  const without = estimate(facts({ payments, today: '2026-05-31' }))
  expect(result.next!.date < without.next!.date).toBe(true)
  // More than was paid last: the rest was there before, and the use stays as expected.
  const rich = new Model(facts({ payments, readings: [reading({ date: '2026-05-30', cents: 45_000 })], today: '2026-05-31' }))
  expect(rich.balance(dayOf('2026-05-31'))).toBeCloseTo(45_000, 3)
  expect(between(rich, '2026-05-01', '2026-05-30').cents).toBeCloseTo(15_000, 0)
  // Two balances give the exact cost between them.
  const two = new Model(facts({ payments, readings: [reading({ date: '2026-02-10', cents: 10_000 }), reading({ date: '2026-05-10', cents: 25_000 })], today: '2026-05-31' }))
  expect(between(two, '2026-02-11', '2026-05-10').cents).toBeCloseTo(10_000 + 60_000 - 25_000, 2)
  // A top-up after the figure is added to it.
  const later = new Model(facts({ payments: [...payments, pay('2026-06-05', 300)], readings, today: '2026-06-05' }))
  expect(later.balance(dayOf('2026-06-05'))!).toBeLessThanOrEqual(30_000)
})

it('goes through two meter readings', () => {
  const payments = [pay('2026-01-01', 300), pay('2026-03-02', 300), pay('2026-05-01', 300)]
  const first = reading({ type: 'meter', date: '2026-01-31', units: 1000 })
  const readings = [first, reading({ type: 'meter', date: '2026-02-20', units: 1300 })]
  const model = new Model(facts({ payments, tariffs: [tariff], readings }))
  expect(between(model, '2026-02-01', '2026-02-20').units).toBeCloseTo(300, 3)
  expect(between(model, '2026-01-01', '2026-03-01').cents).toBeCloseTo(30_000, 0)
  expect(estimate(facts({ payments, tariffs: [tariff], readings })).anchor).toEqual({ type: 'meter', date: '2026-02-20', estimated: 190, actual: 300, unit: 'units' })
  const single = estimate(facts({ payments, tariffs: [tariff], readings: [first] }))
  expect(single.anchor).toBeNull()
  expect(single.notes.join()).toContain('两次')
  expect(single.note).not.toContain('两次')
})

it('goes through a bill with its use and amount', () => {
  const payments = [pay('2026-01-01', 300), pay('2026-04-01', 300), pay('2026-06-01', 300)]
  const readings = [reading({ type: 'bill', fromDate: '2026-02-01', date: '2026-02-28', cents: 15_000, units: 270 })]
  const model = new Model(facts({ payments, tariffs: [tariff], readings }))
  expect(between(model, '2026-02-01', '2026-02-28').cents).toBeCloseTo(15_000, 2)
  expect(between(model, '2026-02-01', '2026-02-28').units).toBeCloseTo(270, 3)
  expect(between(model, '2026-01-01', '2026-03-31').cents).toBeCloseTo(30_000, 0)
  expect(estimate(facts({ payments, tariffs: [tariff], readings })).anchor).toEqual({ type: 'bill', date: '2026-02-28', estimated: 9500, actual: 15_000, unit: 'cents' })
  // Without a price in the table, the bill has one.
  expect(estimate(facts({ kind: 'gas', payments, readings: [{ ...readings[0], kind: 'gas', cents: 9300, units: 30 }] })).derivedPrice).toBe(3.1)
  // A bill alone is enough.
  expect(estimate(facts({ readings, today: '2026-03-10' })).monthly!.cents).toBe(16_000)
})

it('finds the price of water in its bills, and shows only money when they do not agree on one', () => {
  const cubic = [12, 11, 13, 12, 14, 15, 13, 17]
  const bills = (price: number) => cubic.map((units, i) => pay(`2025-${String(i + 1).padStart(2, '0')}-12`, units * price))
  const result = estimate(facts({ kind: 'water', payments: bills(3.15), today: '2025-08-20' }))
  expect(result).toMatchObject({ prepaid: false, unit: '立方米', derivedPrice: 3.15, tier: null, runsOut: null, monthly: { certainty: 'good' } })
  expect(result.months.find(month => month.month === '2025-04')!.units).toBeGreaterThan(11)
  expect(result.next!.date.slice(0, 7)).toBe('2025-09')
  const uneven = estimate(facts({ kind: 'water', payments: bills(3.15).map((row, i) => ({ ...row, cents: row.cents + i })), today: '2025-08-20' }))
  expect(uneven.derivedPrice).toBeNull()
  expect(uneven.months.every(month => month.units === null)).toBe(true)
  expect(uneven.notes.join()).toContain('没有单价')
  expect(commonPrice([630, 1260, 945, 1575], 0)).toBeNull()
  // An entered price comes first, with its tiers.
  const entered: Tariff = { validFrom: '2025-01-01', timeOfUse: false, valleyShare: 0, tiers: [{ upTo: 60, price: 3, peak: null, valley: null }, { upTo: null, price: 5, peak: null, valley: null }] }
  expect(estimate(facts({ kind: 'water', payments: bills(3.15), tariffs: [entered], today: '2025-08-20' }))).toMatchObject({ derivedPrice: null, tier: { number: 2, price: 5, resetPrice: 3 } })
})

it('says little with one payment and nothing without', () => {
  expect(estimate(facts({}))).toMatchObject({ last: null, monthly: null, months: [], coming: [], next: null, notes: [expect.stringContaining('没有找到')] })
  for (const kind of ['electricity', 'phone'] as const) {
    expect(estimate(facts({ kind, payments: [pay('2026-06-01', 200)], tariffs: kind === 'electricity' ? [tariff] : [] })))
      .toMatchObject({ last: { cents: 20_000 }, monthly: null, runsOut: null, tier: null, notes: [expect.stringContaining('只有一次')] })
  }
  const known = estimate(facts({ payments: [pay('2026-06-01', 200)], readings: [reading({ date: '2026-06-20', cents: 10_000 })] }))
  expect(known.monthly!.cents).toBe(15_000)
  expect(known.runsOut!.to > '2026-07-09').toBe(true)
  expect(estimate(facts({ kind: 'water', payments: [pay('2026-06-01', 37.6)] })).monthly).toMatchObject({ certainty: 'rough' })
})

it('does not go below zero when the money lasted longer, and suspects a missing payment', () => {
  const payments = [pay('2026-01-01', 100), pay('2026-02-01', 100), pay('2026-03-01', 100)]
  const late = estimate(facts({ kind: 'gas', payments, today: '2026-04-05' }))
  expect(late.runsOut).toMatchObject({ from: '2026-04-05', due: true })
  expect(late.next).toEqual({ date: '2026-04-05', cents: 10_000 })
  const missing = estimate(facts({ kind: 'gas', payments, today: '2026-06-20' }), '2026-03-02')
  expect(missing).toMatchObject({ runsOut: null, next: null })
  expect(missing.notes.join()).toMatch(/流水只到 2026-03-02.*少了一次充值/)
})

it('notices a month far above the same season', () => {
  const life = live('2025-01-01', '2026-05-31', month => month === 4 ? 6 : 7, () => 100)
  const jump = [...life.payments.filter(row => row.date < '2026-04-01'), ...['04-01', '04-08', '04-15', '04-22', '05-01', '05-20'].map(day => pay('2026-' + day, 100))]
  expect(estimate(facts({ payments: jump, tariffs: [tariff], today: '2026-05-22' })).unusual).toMatchObject({ month: '2026-04' })
  expect(estimate(facts({ payments: life.payments, tariffs: [tariff], today: '2026-05-31' })).unusual).toBeNull()
})

it('never shows a hidden payment as the last one', () => {
  const payments = [pay('2026-01-01', 100), pay('2026-03-01', 100), pay('2026-05-01', 100, true)]
  expect(estimate(facts({ kind: 'gas', payments })).last).toEqual({ date: '2026-03-01', cents: 10_000 })
})

it('rounds to what can be known', () => {
  expect([26_743, 9_870, 5_730, 1_240].map(rough)).toEqual([27_000, 10_000, 5500, 1200])
  expect(dateOf(dayOf('2024-02-29'))).toBe('2024-02-29')
})

describe('monthly bills', () => {
  const night: Tariff = { ...tariff, timeOfUse: true, valleyShare: null }
  const share = (i: number) => .62 + [.01, -.012, 0, .008, -.006][i % 5]
  /** Bills as the provider writes them, for an invented use. */
  function charge(from: string, to: string, use = seasons, table: Tariff = night) {
    const bills: UtilityReadingInput[] = []
    let used = 0
    for (let month = from, i = 0; month <= to; month = monthOffset(month, 1), i++) {
      if (month.endsWith('-01')) used = 0
      const units = use(Number(month.slice(5))) * Number(monthEnd(month).slice(8))
      bills.push(reading({ type: 'bill', fromDate: month + '-01', date: monthEnd(month), units, cents: Math.round(new Prices([table], share(i)).cost(dayOf(month + '-01'), used, units)) }))
      used += units
    }
    return bills
  }
  const topUps = live('2025-01-10', '2026-11-20', seasons, () => 500, new Prices([night], .62)).payments
  const all = facts({ payments: topUps, tariffs: [night], readings: charge('2025-01', '2026-10'), today: '2026-11-20' })

  it('shows a bill as it is and works out only the months without one', () => {
    const result = estimate(all)
    const october = all.readings.at(-1)!
    expect(result.months.find(month => month.month === '2026-10')).toEqual({ month: '2026-10', cents: october.cents, units: october.units, open: false, bill: true })
    expect(result.months.filter(month => !month.bill).map(month => month.month)).toEqual(['2026-11'])
    const exact = all.readings.slice(-12).reduce((sum, bill) => sum + bill.cents!, 0) / 12
    expect(result.monthly).toMatchObject({ bills: 12, certainty: 'good', cents: Math.round(exact / 100) * 100, lowCents: Math.round(exact / 100) * 100 })
    expect(result.valley!.source).toBe('bills')
    expect(Math.abs(result.valley!.share - .62)).toBeLessThan(.015)
    expect(result.misfits).toEqual([])
    const used = seasons(11) * 20 + all.readings.slice(-10).reduce((sum, bill) => sum + bill.units!, 0)
    expect(result.tier).toMatchObject({ year: '2026', basis: 'bills', number: 2, peak: .618, valley: .338, assumedDays: 0 })
    expect(Math.abs(result.tier!.used / used - 1)).toBeLessThan(.02)
    expect(result.tier!.price).toBeCloseTo(.618 * .38 + .338 * .62, 2)
    expect(result.tier!.resetPrice).toBeCloseTo(.568 * .38 + .288 * .62, 2)
  })

  it('derives the use before the first bill from the month in which the tier changes', () => {
    const steep = (month: number) => seasons(month) + 6
    const bills = charge('2026-01', '2026-10', steep)
    const before = bills.slice(0, 3).reduce((sum, bill) => sum + bill.units!, 0)
    const read = readBills(bills.slice(3).map(bill => ({ from: dayOf(bill.fromDate!), to: dayOf(bill.date) + 1, units: bill.units!, cents: bill.cents! })), [night])
    expect(read.derived).toHaveLength(1)
    expect(Math.abs(read.derived[0].units - before)).toBeLessThan(120)
    expect(Math.abs(read.share! - .62)).toBeLessThan(.02)
    const result = estimate({ ...all, readings: bills.slice(3) })
    expect(result.tier).toMatchObject({ basis: 'derived', number: 3 })
    // Bills within one tier do not tell which one it is.
    const small = estimate({ ...all, readings: charge('2026-01', '2026-06', () => 5).slice(3), today: '2026-07-05' })
    expect(small.tier!.basis).toBe('estimated')
    expect(small.valley).toEqual({ share: .5, source: 'guess' })
    expect(small.notes.join()).toContain('先按各一半猜')
  })

  it('names the months that the price table does not explain and leaves their bills alone', () => {
    const dearer: Tariff = { ...night, tiers: tiers.map(tier => ({ ...tier, price: tier.price * 1.08, peak: tier.peak! * 1.08, valley: tier.valley! * 1.08 })) }
    const readings = [...charge('2026-01', '2026-10').slice(0, 8), ...charge('2026-01', '2026-10', seasons, dearer).slice(8)]
    const result = estimate({ ...all, readings })
    expect(result.misfits).toEqual(['2026-09', '2026-10'])
    expect(result.months.find(month => month.month === '2026-10')!.cents).toBe(readings.at(-1)!.cents)
  })

  it('takes the balance from top-ups minus bills, and an entered one before it', () => {
    const life = live('2025-01-10', '2026-11-20', seasons, () => 500, new Prices([night], .62))
    const model = new Model({ ...all, payments: life.payments })
    expect(Math.abs(model.balance(dayOf('2026-11-21'))! - life.left)).toBeLessThan(6000)
    const entered = new Model({ ...all, readings: [...all.readings, reading({ date: '2026-11-15', cents: 12_345 })] })
    expect(entered.balance(dayOf('2026-11-16'))).toBeCloseTo(12_345 + topUps.filter(row => row.date > '2026-11-15').reduce((sum, row) => sum + row.cents, 0), 3)
    const result = estimate(all)
    expect(result.runsOut!.from <= result.next!.date && result.next!.date <= result.runsOut!.to).toBe(true)
  })

  it('works with bills but no payment, and with a hole between them', () => {
    const none = estimate({ ...all, payments: [] })
    expect(none).toMatchObject({ last: null, runsOut: null, next: null, monthly: { bills: 12 } })
    const hole = estimate({ ...all, readings: all.readings.filter(bill => !bill.date.startsWith('2026-04')) })
    const april = hole.months.find(month => month.month === '2026-04')!
    expect(april.bill).toBe(false)
    expect(Math.abs(april.cents / all.readings[15].cents! - 1)).toBeLessThan(.5)
    expect(hole.monthly!.lowCents).toBeLessThan(hole.monthly!.cents)
    // The hole is after the last top-up, whose end nobody knows yet.
    const late = estimate({ ...all, payments: topUps.filter(row => row.date < '2026-08-20'), readings: all.readings.filter(bill => !bill.date.startsWith('2026-09')) })
    const september = late.months.find(month => month.month === '2026-09')!
    expect(september).toMatchObject({ bill: false, open: false })
    expect(Math.abs(september.cents / all.readings.find(bill => bill.date.startsWith('2026-09'))!.cents! - 1)).toBeLessThan(.5)
    // Without bills for longer than two months, nothing is said about the months between.
    expect(estimate({ ...all, payments: [], tariffs: [], readings: all.readings.filter(bill => !/^2026-0[4-6]/.test(bill.date)) }).months.some(month => month.month === '2026-05')).toBe(false)
  })
})
