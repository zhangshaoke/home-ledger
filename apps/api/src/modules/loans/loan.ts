/** A loan as the owner set it up. Its account holds the typed remaining principals. */
export interface Loan {
  /** of its account */
  id: string
  dueDay: number | null
  /** Thousandths of a percent a year, oldest first. Without one nothing is estimated. */
  rates: { from: string; rate: number }[]
  rules: { payee: string; cents: bigint }[]
  /** Paid from outside the books. */
  outside: { id: string; date: string; cents: bigint }[]
  converted: boolean
  previousGroup: string | null
  previousRepaymentDay: number | null
}

/** One payment of a loan. Minus is money that came back. */
export interface Payment {
  /** The transaction, or the payment from outside. */
  id: string
  day: string
  cents: bigint
  /** An instalment pays the interest of its due period first. A prepayment is principal only, on its own day. */
  kind: 'instalment' | 'prepayment'
  /** Whether it counts as spending. */
  spending: boolean
  /** The payment that came back. */
  of?: string
}
/** What the owner typed from the bank. It means the end of that day. */
export interface Principal { id: string; day: string; cents: bigint; accepted: boolean }

export interface Paid { payment: Payment; /** By how much the debt falls. */ fall: bigint }
/** From one typed principal to the next. */
export interface Stretch {
  from: Principal
  to: Principal
  paid: bigint
  /** What the payments and the two figures say together. */
  interest: bigint
  /** What the rate says. null: no rate. */
  expected: bigint | null
  /** What the estimate missed, booked on the day of the later figure. */
  correction: bigint
  /** The part of it that nothing explains yet, or with a minus sign what is explained by now. */
  open: bigint
  /** false: a payment is missing in the books, or too much is there. */
  clear: boolean
  /** It was not clear, until a late payment came. */
  explained: boolean
}
export interface Course {
  start: Principal
  paid: Paid[]
  stretches: Stretch[]
  /** After the debt was gone. They belong to nothing until the owner says so. */
  late: Payment[]
  /** The last day that the owner typed, and what is left by the estimate since then. */
  last: Principal
  left: bigint
}

const daysOf = (day: string) => Date.parse(day) / 86_400_000
const pad = (value: number) => String(value).padStart(2, '0')
const abs = (value: bigint) => value < 0n ? -value : value
const least = (a: bigint, b: bigint) => a < b ? a : b
const most = (a: bigint, b: bigint) => a > b ? a : b

/** The due day in a month, counted in months since year 0. A short month ends earlier. */
function dueIn(index: number, dueDay: number) {
  const [year, month] = [Math.floor(index / 12), index % 12 + 1]
  return `${year}-${pad(month)}-${pad(Math.min(dueDay, new Date(Date.UTC(year, month, 0)).getUTCDate()))}`
}
/** The due period of a day: the nearest due day. A payment is late more often than early. */
export function periodOf(day: string, dueDay: number) {
  const month = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1
  const away = (index: number) => Math.abs(daysOf(dueIn(index, dueDay)) - daysOf(day))
  return [month - 1, month, month + 1].reduce((best, index) => away(index) < away(best) ? index : best)
}
/** How many due days lie after the one day, up to the other. */
function dueDays(from: string, to: string, dueDay: number) {
  const index = (day: string) => {
    const month = Number(day.slice(0, 4)) * 12 + Number(day.slice(5, 7)) - 1
    return dueIn(month, dueDay) <= day ? month : month - 1
  }
  return index(to) - index(from)
}
/** One month of interest. */
export const interestOf = (principal: bigint, rate: number) => (principal * BigInt(rate) + 600_000n) / 1_200_000n

/**
 * How the debt went. On a typed day it is the typed figure. In between, and after the last one, it is estimated:
 * interest once per due period on what was left when the period began, and never more debt because of a payment.
 */
export function follow(loan: Loan, principals: Principal[], payments: Payment[]): Course | undefined {
  // Of one day only the end counts.
  const typed = principals.filter(({ day }, i) => principals[i + 1]?.day !== day)
  const [start] = typed
  if (!start) return undefined
  const ordered = [...payments].sort((a, b) => a.day < b.day ? -1 : a.day > b.day ? 1 : a.kind === b.kind ? 0 : a.kind === 'prepayment' ? -1 : 1)
  const dueDay = loan.dueDay ?? Number((ordered.find(({ kind }) => kind === 'instalment')?.day ?? start.day).slice(8))
  const usual = loan.rules.reduce((most, { cents }) => cents > most ? cents : most, 0n)
  const rateOn = (day: string) => loan.rates.filter(({ from }) => from <= day).at(-1)?.rate ?? null
  const known = loan.rates.length > 0

  let debt = start.cents
  /** base: what was left when the period began. counted: its interest is in an expectation already. */
  const periods = new Map<number, { base: bigint; paid: bigint; counted: boolean }>()
  let current = periodOf(start.day, dueDay)
  periods.set(current, { base: debt, paid: 0n, counted: false })
  const periodFor = (payment: Payment) => {
    const parent = payment.of && payments.find(({ id }) => id === payment.of)
    return periodOf(parent ? parent.day : payment.day, dueDay)
  }
  // What was paid up to the first figure is in it.
  const before = ordered.filter(({ day }) => day <= start.day)
  for (const payment of before) if (payment.kind === 'instalment' && periodFor(payment) === current) periods.get(current)!.counted = true
  const settled = new Set(periods.get(current)!.counted ? [current] : [])

  let expected = 0n
  const interestIn = (index: number) => {
    const rate = rateOn(dueIn(index, dueDay))
    return rate === null || settled.has(index) ? 0n : interestOf(periods.get(index)!.base, rate)
  }
  const count = (index: number) => {
    const period = periods.get(index)!
    if (!period.counted) expected += interestIn(index)
    period.counted = true
  }
  const enter = (day: string) => {
    for (const next = periodOf(day, dueDay); current < next;) {
      // Nothing was paid in a period that is over. Its interest was due all the same.
      if (dueIn(current, dueDay) > start.day) count(current)
      periods.set(++current, { base: debt, paid: 0n, counted: false })
    }
  }

  const course: Course = { start, paid: [], stretches: [], late: [], last: typed.at(-1)!, left: 0n }
  let position = before.length
  // Stretches that are not clear yet, together with the next one.
  const waiting = { interest: 0n, expected: 0n, open: 0n }
  for (let i = 0; i < typed.length; i++) {
    const from = typed[i]
    const to = typed.at(i + 1)
    let paid = 0n
    let instalments = 0n
    expected = 0n
    for (; position < ordered.length && (!to || ordered[position].day <= to.day); position++) {
      const payment = ordered[position]
      enter(payment.day)
      if (debt === 0n && payment.cents > 0n && !(to && (from.cents || to.cents))) {
        course.late.push(payment)
        continue
      }
      if (course.late.some(({ id }) => id === payment.of)) continue
      paid += payment.cents
      if (payment.kind === 'instalment') instalments += payment.cents
      let fall = payment.cents
      if (payment.kind === 'instalment') {
        const index = periodFor(payment)
        const period = periods.get(index)
        if (!known || !period) fall = 0n
        else {
          const interest = interestIn(index)
          count(index)
          const principal = (sum: bigint) => most(0n, sum - interest)
          fall = principal(period.paid + payment.cents) - principal(period.paid)
          period.paid += payment.cents
          // What comes back from an earlier period was owed when this one began.
          if (index < current) periods.get(current)!.base -= fall
        }
      }
      fall = least(fall, debt)
      debt -= fall
      course.paid.push({ payment, fall })
    }
    if (!to) break

    enter(to.day)
    const correction = debt - to.cents
    const interest = paid - (from.cents - to.cents)
    const fits = (interest: bigint, expected: bigint) => interest >= 0n && (!known || abs(interest - expected) * 2n <= (usual || expected))
    // Without a rate only the payments can tell that a late one has come: there are more than the due days ask for.
    const came = !known && waiting.open > 0n && interest + waiting.interest >= 0n && instalments > usual * BigInt(dueDays(from.day, to.day, dueDay))
    const own = to.accepted || !came && fits(interest, expected)
    if (!own) {
      // The bank has taken the instalment of this period. Only the books do not have it.
      const due = dueIn(current, dueDay)
      if (interest < 0n && due > start.day && due <= to.day) count(current)
    }
    const together = !own && waiting.open !== 0n && fits(interest + waiting.interest, expected + waiting.expected)
    let open = 0n
    if (together) {
      open = -waiting.open
      for (const stretch of course.stretches) stretch.explained ||= !stretch.clear
      Object.assign(waiting, { interest: 0n, expected: 0n, open: 0n })
    } else if (!own) {
      open = known ? correction : most(0n, -(interest + waiting.interest)) - waiting.open
      waiting.interest += interest
      waiting.expected += expected
      waiting.open += open
    }
    course.stretches.push({ from, to, paid, interest, expected: known ? expected : null, correction, open, clear: own || together, explained: false })
    debt = to.cents
    // A figure from before the instalment of its period says best what the interest is for.
    const period = periods.get(current)!
    if (period.paid === 0n && !period.counted) period.base = debt
  }
  course.left = debt
  return course
}
