import { falling, follow, interestOf, periodOf, type Loan, type Payment, type Principal } from './loan'

const loan = (change: Partial<Loan> = {}): Loan => ({ id: 'home', dueDay: 20, rates: [{ from: '', rate: 3600 }], rules: [{ payee: 'bank', cents: 500_000n, fallsFrom: null }], outside: [],
  converted: false, previousGroup: null, previousRepaymentDay: null, ...change })
const typed = (day: string, yuan: number, accepted = false): Principal => ({ id: 'typed ' + day, day, cents: BigInt(Math.round(yuan * 100)), accepted })
const paid = (day: string, yuan = 5000, change: Partial<Payment> = {}): Payment => ({ id: 'paid ' + day, day, cents: BigInt(Math.round(yuan * 100)), kind: 'instalment', spending: true, ...change })
const ahead = (day: string, yuan: number): Payment => paid(day, yuan, { kind: 'prepayment', spending: false })
const yuan = (cents: bigint) => Number(cents) / 100
const months = (count: number, first = 2) => Array.from({ length: count }, (_, i) => `${2026 + Math.floor((first + i - 1) / 12)}-${String((first + i - 1) % 12 + 1).padStart(2, '0')}-20`)
/** Interest of each stretch between two typed figures, and whether it is clear. */
const stretches = (...input: Parameters<typeof follow>) => follow(...input)!.stretches.map(({ interest, clear }) => [yuan(interest), clear])
const noRate = loan({ rates: [] })
const start = typed('2026-01-20', 800_000)

describe('typed principals say the interest to the cent', () => {
  it.each<[string, Loan, Principal[], Payment[], [number, boolean][]]>([
    ['a normal month', loan(), [start, typed('2026-02-20', 797_400)], [paid('2026-02-20')], [[2400, true]]],
    ['two months', loan(), [start, typed('2026-02-20', 797_400), typed('2026-03-20', 794_792.20)], [paid('2026-02-20'), paid('2026-03-20')], [[2400, true], [2392.20, true]]],
    ['a prepayment, marked', loan(), [typed('2026-02-20', 797_400), typed('2026-03-20', 494_392.72)], [ahead('2026-03-12', 300_000), paid('2026-03-20')], [[1992.72, true]]],
    ['a prepayment, not marked', loan(), [typed('2026-02-20', 797_400), typed('2026-03-20', 494_392.72)], [paid('2026-03-12', 300_000), paid('2026-03-20')], [[1992.72, true]]],
    ['an instalment in two parts', loan(), [start, typed('2026-02-21', 797_400)], [paid('2026-02-20', 3000), paid('2026-02-21', 2000)], [[2400, true]]],
    ['a first instalment after 41 days', loan(), [typed('2026-01-10', 800_000), typed('2026-02-20', 798_280)], [paid('2026-02-20')], [[3280, true]]],
    ['a year', loan(), [start, typed('2027-01-20', 768_280.03)], months(12).map(day => paid(day)), [[28_280.03, true]]],
    ['the same day twice: the payment of the day is in the figure', loan(), [typed('2026-02-20', 797_400), typed('2026-03-20', 794_792.20)], [paid('2026-02-20'), paid('2026-03-20')], [[2392.20, true]]],
    ['no rate', noRate, [start, typed('2026-02-20', 797_400)], [paid('2026-02-20')], [[2400, true]]],
  ])('%s', (_, loan, principals, payments, expected) => {
    expect(stretches(loan, principals, payments)).toEqual(expected)
    // The debt of a typed day is the typed figure.
    const course = follow(loan, principals, payments)!
    const falls = [...course.paid.map(({ fall }) => fall), ...course.stretches.map(({ correction }) => correction)].reduce((a, b) => a + b, 0n)
    expect(principals[0].cents - falls).toBe(principals.at(-1)!.cents)
    expect(course.left).toBe(principals.at(-1)!.cents)
  })

  it('two loans', () => {
    const [a, b] = [loan({ rules: [{ payee: 'bank', cents: 350_000n, fallsFrom: null }] }), loan({ rates: [{ from: '', rate: 2850 }], rules: [{ payee: 'bank', cents: 200_000n, fallsFrom: null }] })]
    expect(stretches(a, [typed('2026-01-20', 600_000), typed('2026-02-20', 598_300)], [paid('2026-02-20', 3500)])).toEqual([[1800, true]])
    expect(stretches(b, [typed('2026-01-20', 400_000), typed('2026-02-20', 398_950)], [paid('2026-02-20', 2000)])).toEqual([[950, true]])
  })

  it('a rate of 4.20 % for 12 months', () => {
    expect(stretches(loan({ rates: [{ from: '', rate: 4200 }], rules: [{ payee: 'bank', cents: 530_000n, fallsFrom: null }] }), [typed('2026-01-20', 830_000), typed('2027-01-20', 800_700.23)], months(12).map(day => paid(day, 5300))))
      .toEqual([[34_300.23, true]])
  })
})

describe('the estimate', () => {
  const left = (loan: Loan, principals: Principal[], payments: Payment[]) => yuan(follow(loan, principals, payments)!.left)
  it('a month, two months and half a year after the last figure', () => {
    expect([1, 2, 6].map(count => left(loan(), [start], months(count).map(day => paid(day))))).toEqual([797_400, 794_792.20, 784_282.54])
  })
  it('stays with the months inside a year that is typed at its end', () => {
    const { paid: falls } = follow(loan(), [start, typed('2027-01-20', 768_280.03)], months(12).map(day => paid(day)))!
    expect(yuan(start.cents - falls.slice(0, 6).reduce((sum, { fall }) => sum + fall, 0n))).toBe(784_282.54)
  })
  it('takes a marked prepayment on its own day, and the interest of the period as before', () => {
    const course = follow(loan(), [typed('2026-02-20', 797_400)], [ahead('2026-03-12', 300_000), paid('2026-03-20')])!
    expect(course.paid.map(({ fall }) => yuan(fall))).toEqual([300_000, 2607.80])
    expect(yuan(course.left)).toBe(494_792.20)
    // What the bank says later is a correction on that day, not a change of the past.
    const later = follow(loan(), [typed('2026-02-20', 797_400), typed('2026-03-20', 494_392.72)], [ahead('2026-03-12', 300_000), paid('2026-03-20')])!
    expect(later.paid).toEqual(course.paid)
    expect(yuan(later.stretches[0].correction)).toBe(399.48)
  })
  it('with the old rate for a year is corrected on one day, and asks', () => {
    const five = loan({ rules: [{ payee: 'bank', cents: 530_000n, fallsFrom: null }] })
    const payments = months(12).map(day => paid(day, 5300))
    expect(left(five, [typed('2026-01-20', 830_000)], payments)).toBe(795_718.02)
    const [stretch] = follow(five, [typed('2026-01-20', 830_000), typed('2027-01-20', 800_700.23)], payments)!.stretches
    expect([yuan(stretch.correction), yuan(stretch.open), stretch.clear]).toEqual([-4982.21, -4982.21, false])
  })
  it('uses a new rate from its day on and leaves the months before', () => {
    const changed = loan({ rates: [{ from: '', rate: 3600 }, { from: '2026-03-01', rate: 3000 }] })
    expect(follow(changed, [start], months(2).map(day => paid(day)))!.paid.map(({ fall }) => yuan(fall))).toEqual([2600, 5000 - 1993.50])
  })
  it('counts the interest of a period once, however many parts are paid, and never raises the debt', () => {
    expect(follow(loan(), [start], [paid('2026-02-19', 1000), paid('2026-02-20', 1000), paid('2026-02-22', 3000)])!.paid.map(({ fall }) => yuan(fall))).toEqual([0, 0, 2600])
  })
  it('without a rate only a marked prepayment counts before the next figure', () => {
    const payments = [ahead('2026-03-12', 300_000), paid('2026-03-20')]
    expect(left(noRate, [typed('2026-02-20', 797_400)], payments)).toBe(497_400)
    const [stretch] = follow(noRate, [typed('2026-02-20', 797_400), typed('2026-03-20', 494_392.72)], payments)!.stretches
    expect([yuan(stretch.correction), yuan(stretch.open), stretch.clear]).toEqual([3007.28, 0, true])
  })
  it('a payment from outside pays the interest of its period too', () => {
    const [step] = follow(loan({ rates: [{ from: '', rate: 2850 }] }), [typed('2026-01-20', 400_000)], [paid('2026-02-20', 2000, { spending: false })])!.paid
    expect(yuan(step.fall)).toBe(1050)
  })
  it('a payment that came back is taken out of its period', () => {
    const back = paid('2026-03-08', -5000, { of: 'paid 2026-02-20' })
    const course = follow(loan(), [start], [paid('2026-02-20'), back, paid('2026-03-20')])!
    expect(course.paid.map(({ fall }) => yuan(fall))).toEqual([2600, -2600, 2600])
    expect(stretches(loan(), [start, typed('2026-02-28', 800_000)], [paid('2026-02-20'), paid('2026-02-22', -5000, { of: 'paid 2026-02-20' })])[0][0]).toBe(0)
  })
  it('starts with the payment of the first day in the figure, and with one that comes late outside of it', () => {
    expect(follow(loan(), [start], [paid('2026-01-20')])!.paid).toEqual([])
    expect(follow(loan(), [start], [paid('2026-01-22')])!.paid.map(({ fall }) => yuan(fall))).toEqual([2600])
    // Two parts around the first figure: its interest was paid with the first one.
    expect(follow(loan(), [start], [paid('2026-01-20', 3000), paid('2026-01-22', 2000)])!.paid.map(({ fall }) => yuan(fall))).toEqual([2000])
  })
})

describe('a payment that is not in the books', () => {
  const second = typed('2026-02-20', 797_400)
  const third = typed('2026-03-20', 794_792.20)
  const opens = (...input: Parameters<typeof follow>) => follow(...input)!.stretches.map(({ open, clear }) => [yuan(open), clear])
  it.each([['with a rate', loan()], ['without a rate', noRate]])('%s: is open until it comes, and then taken back', (_, loan) => {
    expect(stretches(loan, [start, second], [])).toEqual([[-2600, false]])
    expect(opens(loan, [start, second], [])).toEqual([[2600, false]])
    // Booked on the 1st of the next month: -2,600.00, then 7,392.20, together the right 4,792.20.
    const late = [paid('2026-03-01'), paid('2026-03-20')]
    expect(stretches(loan, [start, second, third], late)).toEqual([[-2600, false], [7392.20, true]])
    expect(opens(loan, [start, second, third], late)).toEqual([[2600, false], [-2600, true]])
    // The statement of the month came: nothing was ever open.
    expect(opens(loan, [start, second, third], [paid('2026-02-20'), paid('2026-03-20')])).toEqual([[0, true], [0, true]])
  })
  it('a later month that is fine does not become open too', () => {
    expect(opens(loan(), [start, second, third], [paid('2026-03-20')])).toEqual([[2600, false], [0, true]])
  })
  it('in the second month', () => {
    expect(stretches(loan(), [start, second, third], [paid('2026-02-20')])).toEqual([[2400, true], [-2607.80, false]])
  })
  it('in a year is noticed with a rate only', () => {
    const payments = months(12).filter((_, i) => i !== 5).map(day => paid(day))
    const end = typed('2027-01-20', 768_280.03)
    expect(stretches(loan(), [start, end], payments)).toEqual([[23_280.03, false]])
    expect(stretches(noRate, [start, end], payments)).toEqual([[23_280.03, true]])
    // The owner says the figure is right.
    expect(opens(loan(), [start, { ...end, accepted: true }], payments)).toEqual([[0, true]])
  })
  it('a figure typed on the due day, before the bank booked the instalment, asks nothing', () => {
    const early = typed('2026-02-20', 800_000)
    expect(opens(loan({ rates: [{ from: '', rate: 4900 }] }), [start, early], [])).toEqual([[0, true]])
    expect(follow(loan(), [start, early], [paid('2026-02-22')])!.paid.map(({ fall }) => yuan(fall))).toEqual([2600])
  })
})

describe('the end', () => {
  it('stops at zero, and a later payment belongs to nothing', () => {
    const course = follow(loan(), [typed('2026-01-20', 6000)], [paid('2026-02-20'), paid('2026-03-20'), paid('2026-04-20')])!
    expect(course.paid.map(({ fall }) => yuan(fall))).toEqual([4982, 1018])
    expect([course.left, course.late.map(({ day }) => day)]).toEqual([0n, ['2026-04-20']])
  })
  it('typed as zero', () => {
    const course = follow(loan(), [typed('2026-01-20', 6000), typed('2026-02-25', 0)], [paid('2026-02-20', 6018), paid('2026-03-20')])!
    expect([course.stretches[0].clear, course.late.length, course.left]).toEqual([true, 1, 0n])
  })
  it('a figure above zero shows that the estimate ended too early', () => {
    const payments = [paid('2026-02-20'), paid('2026-03-20'), paid('2026-04-20')]
    const course = follow(loan(), [typed('2026-01-20', 6000), typed('2026-04-20', 100)], payments)!
    expect([course.late, yuan(course.left)]).toEqual([[], 100])
  })
})

it('puts a payment into the nearest due period', () => {
  const period = (day: string, due = 20) => periodOf(day, due) - 2026 * 12 + 1
  expect(['2026-02-19', '2026-02-20', '2026-03-01', '2026-03-06', '2026-03-07', '2026-03-20'].map(day => period(day))).toEqual([2, 2, 2, 2, 3, 3])
  expect([period('2026-02-28', 31), period('2026-03-01', 31), period('2026-01-02', 1), period('2025-12-31', 1)]).toEqual([2, 2, 1, 1])
})
it('rounds one month of interest to the cent', () => {
  expect([interestOf(80_000_000n, 3600), interestOf(79_740_000n, 3600), interestOf(1n, 3600), interestOf(167n, 3600)]).toEqual([240_000n, 239_220n, 0n, 1n])
})
it('is the same for every order of the payments', () => {
  const principals = [start, typed('2026-04-20', 492_000)]
  const payments = [...months(3).map(day => paid(day)), ahead('2026-03-12', 300_000)]
  expect(follow(loan(), principals, [...payments].reverse())).toEqual(follow(loan(), principals, payments))
})
it('is nothing without a typed principal', () => { expect(follow(loan(), [], [paid('2026-02-20')])).toBeUndefined() })

describe('a payment that falls every month', () => {
  /** What the bank asks for with the same principal every month: 3,000.00 and the interest of what is left. */
  const fallingPayments = (count: number, { debt = 720_000, principal = 3000, rate = 3.6, first = 2 } = {}) =>
    months(count, first).map((day, i) => ({ day, cents: BigInt(Math.round((principal + (debt - i * principal) * rate / 1200) * 100)) }))
  const all = fallingPayments(240)
  const fits = (anchor: number, known: typeof all) => { const line = falling({ ...all[anchor] }, known, 20); return all.map(({ day, cents }) => line(day, cents)) }

  it('is known in every month of 20 years, before and after the one the owner confirmed', () => {
    expect([all[0].cents, all[1].cents]).toEqual([516_000n, 515_100n])
    for (const anchor of [0, 7, 120, 239]) expect(fits(anchor, all)).toEqual(all.map(() => true))
    // With three known payments the whole rest is known too, although the bank rounds.
    const odd = fallingPayments(240, { debt: 361_111, principal: 1504.63, rate: 2.85 })
    const line = falling(odd[2], odd.slice(0, 3), 20)
    expect(odd.every(({ day, cents }) => line(day, cents))).toBe(true)
  })

  it('is known after a month that is missing, and when it is paid some days late', () => {
    const known = all.filter((_, i) => i < 12 && i !== 4 && i !== 7)
    const line = falling(all[3], known, 20)
    expect(known.every(({ day, cents }) => line(day, cents))).toBe(true)
    expect(line('2026-06-28', all[4].cents)).toBe(true)
    // The amount of one month is wrong in another.
    expect(line(all[4].day, all[6].cents)).toBe(false)
  })

  it.each([
    ['an early repayment', 5_000_000n], ['a small payment', 20_000n], ['more than before', 516_500n], ['a little less', 510_000n], ['a new rate', 480_300n], ['the amount of the month before', 513_300n],
  ])('does not take %s for an ordinary month', (_, cents) => {
    const known = all.slice(0, 4)
    expect(falling(all[3], [...known, { day: '2026-06-20', cents }], 20)('2026-06-20', cents)).toBe(false)
  })

  it('needs no second payment to know the first, and learns from the next one', () => {
    const line = (known: typeof all) => falling(all[0], known, 20)
    expect(line([all[0]])(all[0].day, all[0].cents)).toBe(true)
    expect(line([all[0]])(all[1].day, all[1].cents)).toBe(false)
    expect(line(all.slice(0, 2))(all[1].day, all[1].cents)).toBe(true)
    // More than one percent a month is no such loan, and neither is the same amount.
    for (const cents of [510_000n, 516_000n, 517_000n]) expect(line([all[0], { day: all[1].day, cents }])(all[1].day, cents)).toBe(false)
  })

  it('stays known for 20 years when the fall is small and learned from two rounded payments', () => {
    const small = fallingPayments(240, { debt: 119_664, principal: 498.6, rate: 2.85 })
    for (let i = 0; i < 20; i++) {
      const line = falling(small[i], small.slice(i, i + 2), 20)
      expect(small.every(({ day, cents }) => line(day, cents))).toBe(true)
    }
  })

  it('learns from the nearest payment when nothing else decides, and from none that is far away', () => {
    const two = { day: all[2].day, cents: 510_000n }
    for (const known of [[all[0], all[1], two], [two, all[1], all[0]]]) expect([all[1], two].map(({ day, cents }) => falling(all[0], known, 20)(day, cents))).toEqual([true, false])
    // Two months away, with a smaller fall.
    const further = { day: all[2].day, cents: 515_400n }
    expect(falling(all[0], [further, all[1], all[0]], 20)(all[1].day, all[1].cents)).toBe(true)
    const far = { day: all[8].day, cents: 490_000n }
    expect(falling(all[0], [all[0], far], 20)(far.day, far.cents)).toBe(false)
  })

  it('is the same for every order, and one odd payment does not lead the others astray', () => {
    const known = [...all.slice(0, 6), { day: '2026-04-21', cents: 514_900n }]
    for (const list of [known, [...known].reverse()]) expect(all.slice(0, 6).every(({ day, cents }) => falling(all[1], list, 20)(day, cents))).toBe(true)
  })
})
