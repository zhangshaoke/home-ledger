import { fuelEstimate } from './fuel'

const fill = (date: string, yuan: number, hidden = false) => ({ date, cents: yuan * 100, hidden })
const today = '2026-06-30'

it('spreads a fill over the time until the next one', () => {
  const steady = Array.from({ length: 14 }, (_, i) => fill(new Date(Date.UTC(2025, 4, 1 + i * 30)).toISOString().slice(0, 10), 300))
  const result = fuelEstimate(steady, today)
  expect(result).toMatchObject({ kind: 'fuel', name: '加油费', unit: null, monthly: { cents: 30_000, lowCents: 27_000, highCents: 33_000, certainty: 'good' }, fills: { times: 11, usualCents: 30_000 }, notes: [] })
  expect(result.monthly!.months).toHaveLength(12)
  // The last fill already lasts longer than the others did.
  expect(result.months.at(-1)).toEqual({ month: '2026-06', cents: 25_000, units: null, open: false, bill: false })
  expect(new Set(result.months.slice(0, -1).map(month => month.cents))).toEqual(new Set([28_000, 30_000, 31_000]))
})

it('says that few fills are few, and nothing more than it knows', () => {
  expect(fuelEstimate([], today)).toMatchObject({ last: null, monthly: null, fills: null, notes: ['流水里还没有找到加油。'] })
  expect(fuelEstimate([fill('2026-05-01', 300)], today)).toMatchObject({ last: { cents: 30_000 }, monthly: null, fills: { times: 1 }, notes: ['只找到 1 笔，可能不全。', expect.stringContaining('还算不出')] })
  const two = fuelEstimate([fill('2026-02-01', 300), fill('2026-05-12', 280)], today)
  expect(two).toMatchObject({ monthly: { cents: 9000, certainty: 'rough' }, fills: { times: 2, usualCents: 29_000 }, notes: ['只找到 2 笔，可能不全。'] })
  // Two fills on neighbouring days are no reason to expect one every day.
  expect(fuelEstimate([fill('2026-06-20', 300), fill('2026-06-21', 300)], today).monthly).toBeNull()
  expect(fuelEstimate([fill('2026-01-01', 300), fill('2026-01-02', 300)], today).monthly!.cents).toBe(10_000)
  expect(fuelEstimate([fill('2024-01-01', 300), fill('2024-03-01', 300)], today)).toMatchObject({ monthly: null, fills: null, notes: ['近 12 个月没有找到加油。'] })
})

it('counts a hidden fill in the cost and nowhere else', () => {
  const fills = [fill('2026-01-01', 300), fill('2026-02-01', 777, true), fill('2026-03-01', 300), fill('2026-04-01', 300)]
  const [hidden, shown] = [fuelEstimate(fills, today), fuelEstimate(fills.map(row => ({ ...row, hidden: false })), today)]
  expect(hidden.monthly!.cents).toBe(shown.monthly!.cents)
  expect([hidden.fills, shown.fills]).toEqual([{ times: 3, usualCents: 30_000 }, { times: 4, usualCents: 30_000 }])
  expect(fuelEstimate([...fills, fill('2026-05-01', 555, true)], today).last).toEqual({ date: '2026-04-01', cents: 30_000 })
})
