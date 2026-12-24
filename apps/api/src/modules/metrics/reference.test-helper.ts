// A test-only replay model. It orders mutations by instant and applies them to a
// running balance. The implementation under test instead aggregates since each snapshot.
export type Event = { id: string; date: string; kind: 'income' | 'expense' | 'transfer' | 'refund' | 'fee'; cents: number;
  account: string; state?: 'unresolved'; mergedIntoId?: string; parentId?: string }
export type Leg = { account: string; event: string; date: string; cents: number }
export type Snapshot = { account: string; date: string; cents: number; acknowledged: boolean }
type Adjustment = { date: string; cents: number }
export type Scenario = {
  events: Event[]; legs: Leg[]; snapshots: Snapshot[]; clearing: Adjustment[];
  returns: Adjustment[]; investments: Adjustment[]; linked: string[]
}

const instant = (time: string) => time.length === 10 ? Date.parse(time + 'T23:59:59.999Z') : Date.parse(time.replace(' ', 'T') + 'Z')
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)

export function scenario(seed: number): Scenario {
  let state = seed
  const random = (n: number) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return Math.floor(state / 2 ** 32 * n)
  }
  const result: Scenario = { events: [], legs: [], snapshots: [
    { account: 'auto', date: '2025-12-31', cents: 10000 + random(5000), acknowledged: false },
    { account: 'manual', date: '2025-12-31', cents: 2000 + random(4000), acknowledged: false },
  ], clearing: [], returns: [], investments: [], linked: [] }
  const add = (id: string, date: string, kind: Event['kind'], cents: number, account = 'auto', extra: Partial<Event> = {}) => {
    result.events.push({ id, date, kind, cents, account, ...extra })
    if (kind !== 'transfer') result.legs.push({ account, event: id, date, cents: kind === 'fee' ? -cents : cents })
  }
  const january = '2026-01-31'
  const february = '2026-02-01'
  const stamp = () => (random(2) ? january : february) + ['', ' 08:00:00', ' 12:00:00', ' 19:00:00'][random(4)]
  const original = 200 + random(1000)
  add('purchase', january, 'expense', -original)
  add('purchase-copy', january, 'expense', -original, 'auto', { mergedIntoId: 'purchase' })
  add('refund', february, 'refund', 1 + random(original), 'auto', { parentId: 'purchase' })
  add('disputed', stamp(), 'expense', -99 - random(100), 'auto', { state: 'unresolved' })
  add('salary', stamp(), 'income', random(4000), random(2) ? 'manual' : 'auto')
  for (let i = 0; i < 4; i++) {
    add('purchase-' + i, stamp(), 'expense', -1 - random(500))
  }
  const principal = 100 + random(300)
  const transferDirection = random(2) ? 1 : -1
  const debit = transferDirection === 1 ? 'auto' : 'manual'
  const credit = debit === 'auto' ? 'manual' : 'auto'
  add('transfer', january, 'transfer', principal)
  add('fee', january, 'fee', 1 + random(50), debit, { parentId: 'transfer' })
  result.legs.push(
    { account: debit, event: 'transfer', date: january, cents: -principal },
    { account: 'in-transit', event: 'transfer', date: january, cents: principal },
    { account: 'in-transit', event: 'transfer', date: february, cents: -principal },
    { account: credit, event: 'transfer', date: february, cents: principal },
  )
  const buy = random(2) === 0
  const cashDate = random(2) ? january : february
  const tradeDate = cashDate === january ? february : january
  const value = (100 + random(900)) * (buy ? 1 : -1)
  const fee = 1 + random(20)
  add('trade', cashDate, buy ? 'expense' : 'income', -value)
  add('trade:fee', cashDate, 'fee', fee, 'auto', { parentId: 'trade' })
  result.legs.push({ account: 'invest', event: 'trade', date: cashDate, cents: value + fee })
  result.linked.push('trade', 'trade:fee')
  result.clearing.push({ date: cashDate, cents: value + fee }, { date: tradeDate, cents: -value - fee })
  result.returns.push({ date: tradeDate, cents: -fee })
  result.investments.push({ date: '2025-12-31', cents: 2000 }, { date: tradeDate, cents: value })
  for (const date of ['2026-01-31 09:00:00.000', '2026-01-31 15:00:00.000', january, '2026-02-01 11:00:00.000', february]) {
    if (random(4) !== 0) result.snapshots.push({
      account: random(3) ? 'auto' : 'manual', date, cents: 5000 + random(8500), acknowledged: random(3) === 0,
    })
  }
  // Every third ledger learns its first real balance only after rows were booked.
  if (seed % 3 === 0) result.snapshots.shift()
  return result
}

export function replay(s: Scenario, cutoff: string) {
  const until = instant(cutoff)
  const active = s.events.filter(event => event.state !== 'unresolved' && !event.mergedIntoId)
  const events = new Set(active.map(event => event.id))
  const legs = s.legs.filter(leg => events.has(leg.event))
  const balances: Record<string, number> = {}
  const adjustments: { instant: number; cents: number }[] = []
  for (const account of ['auto', 'manual']) {
    const timeline = [
      ...legs.filter(leg => leg.account === account && account !== 'manual').map(leg => ({ at: instant(leg.date), cents: leg.cents, set: false })),
      ...s.snapshots.filter(snapshot => snapshot.account === account).map(snapshot => ({ at: instant(snapshot.date), cents: snapshot.cents, set: true })),
    ].sort((a, b) => a.at - b.at || Number(a.set) - Number(b.set))
    // An account with rows starts with whatever makes its first balance true.
    const first = timeline.findIndex(item => item.set)
    const derived = account === 'auto' && first >= 0
    let running = derived ? timeline[first].cents - sum(timeline.slice(0, first).map(item => item.cents)) : 0
    for (const [index, item] of timeline.entries()) {
      if (item.at > until) break
      if (item.set && !(derived && index === first)) {
        adjustments.push({ instant: item.at, cents: item.cents - running })
        running = item.cents
      } else if (!item.set) running += item.cents
    }
    balances[account] = running
  }
  const transit = sum(legs.filter(leg => ['in-transit', 'invest'].includes(leg.account) && !s.linked.includes(leg.event) && instant(leg.date) <= until)
    .map(leg => leg.cents)) + sum(s.clearing.filter(item => instant(item.date) <= until).map(item => item.cents))
  const investments = sum(s.investments.filter(item => instant(item.date) <= until).map(item => item.cents))
  return { balances, total: sum(Object.values(balances)) + investments + transit, adjustments }
}

export function bridge(s: Scenario, openingDate: string, closingDate: string) {
  const opening = replay(s, openingDate).total
  const close = replay(s, closingDate)
  const inWindow = (date: string) => instant(date) > instant(openingDate) && instant(date) <= instant(closingDate)
  const events = s.events.filter(event => !event.state && !event.mergedIntoId && !s.linked.includes(event.id) && inWindow(event.date))
  const income = sum(events.filter(event => event.kind === 'income').map(event => event.cents))
  const expense = sum(events.map(event => event.kind === 'expense' || event.kind === 'refund' ? -event.cents : event.kind === 'fee' ? event.cents : 0))
  const investmentReturn = sum(s.returns.filter(item => inWindow(item.date)).map(item => item.cents))
  const adjustments = sum(close.adjustments.filter(item => item.instant > instant(openingDate)).map(item => item.cents))
  // A manual account does not follow its rows, so a transfer reaches it only with its next balance.
  const transfers = s.events.filter(event => event.kind === 'transfer').map(event => event.id)
  const unrecorded = sum(s.legs.filter(leg => leg.account === 'manual' && transfers.includes(leg.event) && inWindow(leg.date)).map(leg => 0 - leg.cents))
  const unexplained = close.total - (opening + income - expense + investmentReturn + adjustments + unrecorded)
  return { opening, closing: close.total, income, expense, investmentReturn, adjustments, unrecorded, unexplained }
}
