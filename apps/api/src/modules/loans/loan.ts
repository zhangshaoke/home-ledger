/** Payments that belong to a loan without a question. fallsFrom: the day of this amount, if the payment falls a little every month. */
export interface Rule { payee: string; cents: bigint; fallsFrom: string | null }

/** A loan as the owner set it up. Its account holds the typed remaining principals. */
export interface Loan {
  /** of its account */
  id: string
  dueDay: number | null
  /** Thousandths of a percent a year, oldest first. Without one nothing is estimated. */
  rates: { from: string; rate: number }[]
  rules: Rule[]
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
  /** An ordinary month by a rule of the loan. */
  usual?: boolean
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
/**
 * With the same principal every month the payment falls by the same small amount, the interest of what was repaid. Says which
 * payments are such ordinary months, seen from one that is known. What a month takes off is learned from the payments near it.
 */
export function falling(from: { day: string; cents: bigint }, payments: { day: string; cents: bigint }[], dueDay: number) {
  const start = Number(from.cents)
  const away = (day: string) => periodOf(day, dueDay) - periodOf(from.day, dueDay)
  const points = payments.map(({ day, cents }) => ({ months: away(day), cents: Number(cents) }))
  // The bank rounds to the cent, so the difference can grow by one cent a month.
  const on = (step: number, months: number, cents: number) => months ? Math.abs(start - months * step - cents) <= step / 2 + Math.abs(months) : cents === start
  let best: { step: number; months: number; count: number } | undefined
  for (const { months, cents } of points) {
    const step = (start - cents) / months
    // More than one percent a month would be a loan with more than 12 % a year.
    if (!months || Math.abs(months) > 3 || step < 1 || step > start / 100) continue
    const found = { step, months: Math.abs(months), count: points.filter(point => on(step, point.months, point.cents)).length }
    if (!best || (found.count - best.count || best.months - found.months || best.step - found.step) > 0) best = found
  }
  const line = (day: string, cents: bigint) => on(best?.step ?? 0, away(day), Number(cents)) && (best !== undefined || cents === from.cents && !away(day))
  return Object.assign(line, { step: best ? Math.round(best.step) : null })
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
  // Of payments that fall, the first ones are larger than what the rule names.
  const usual = [...loan.rules, ...payments.filter(payment => payment.usual)].reduce((sum, { cents }) => most(sum, cents), 0n)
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
