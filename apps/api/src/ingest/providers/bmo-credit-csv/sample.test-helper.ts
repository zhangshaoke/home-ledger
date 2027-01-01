import { inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['Item #', 'Card #', 'Transaction Date', 'Posting Date', 'Transaction Amount', 'Description']
type Payment = { day: string; posted?: string; cents: number; text: string }
// Every name, number and amount is invented.
const payments: Payment[] = [
  { day: '2026-01-02', posted: '2026-01-03', cents: -327, text: 'EXAMPLE WHOLESALE W54 EXAMPLE CITY BC' },
  { day: '2026-01-02', posted: '2026-01-03', cents: -327, text: 'EXAMPLE WHOLESALE W54 EXAMPLE CITY BC' },
  { day: '2026-01-06', posted: '2026-01-09', cents: -600, text: 'E&T SUPERMARKET #026 EXAMPLE CITY BC' },
  { day: '2026-01-12', cents: 92_700, text: 'PAYMENT RECEIVED - THANK YOU' },
  { day: '2026-01-15', posted: '2026-01-16', cents: 327, text: 'EXAMPLE WHOLESALE W54 EXAMPLE CITY BC' },
  { day: '2026-01-20', posted: '2026-01-21', cents: 0, text: 'EXAMPLE PARKING' },
  { day: '2026-01-27', posted: '2026-01-28', cents: -123_456, text: 'EXAMPLE AIRLINES EXAMPLE CITY BC' },
]

const cells = (from?: string, to?: string) => [
  ['Following data is valid as of 20260203101112:'], [''], columns,
  // What is owed stands above zero, and the bank writes 6.0 for six dollars.
  ...inDays(payments, from, to).map(({ day, posted = day, cents, text }, i) =>
    [String(i + 1), "'5000000000008765'", day.replaceAll('-', ''), posted.replaceAll('-', ''), yuan(-cents).replace(/^-(?=0\.00$)/, '').replace(/0$/, ''), text]),
]
const whole = cells()
const first = 3
const change = (at: number, text: string) => whole.map((row, i) => i === first ? row.map((cell, i) => i === at ? text : cell) : row)

export default {
  file: 'statement.csv', cells, amounts: ['Transaction Amount'], write: cells => Buffer.from(cells.map(row => row.join(',')).join('\r\n')),
  rejects: {
    'no title': whole.slice(1),
    'an unreadable card number': change(1, "'50000000000087x5'"),
    'an unreadable day': change(2, '20260231'),
    'no day of booking': change(3, ''),
  },
} satisfies Sample
