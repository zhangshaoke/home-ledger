import { inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['Date', 'Description', 'Billing amount', 'Billing currency', 'Balance', 'Balance currency']
type Payment = { day: string; cents: number; currency?: string; text: string; more?: string }
// Every name, number and amount is invented.
const payments: Payment[] = [
  { day: '2026-01-02', cents: 1_250_000, text: 'SALARY PAYMENT', more: 'EXAMPLE COMPANY LTD' },
  { day: '2026-01-03', cents: -7_550, text: 'POS PURCHASE', more: 'EXAMPLE SUPERMARKET' },
  { day: '2026-01-03', cents: -7_550, text: 'POS PURCHASE', more: 'EXAMPLE SUPERMARKET' },
  { day: '2026-01-05', cents: 300_000, currency: 'CNY', text: 'FUND TRANSFER FROM', more: '90-876543-1 TEST PERSON' },
  { day: '2026-01-07', cents: -100_000, text: 'ATM WITHDRAWAL', more: 'EXAMPLE BRANCH' },
  { day: '2026-01-08', cents: -7_550, currency: 'CNY', text: 'POS PURCHASE', more: 'EXAMPLE SUPERMARKET' },
  { day: '2026-01-12', cents: 50_000, text: 'FUND TRANSFER FROM', more: '90-876543-1 TEST PERSON' },
  { day: '2026-01-15', cents: -200_000, text: 'ONLINE TRANSFER', more: 'TO 90-876543-2' },
  { day: '2026-01-15', cents: 20_000, currency: 'USD', text: 'ONLINE TRANSFER', more: 'FROM 90-876543-2' },
  { day: '2026-01-19', cents: 7_550, text: 'POS REFUND', more: 'EXAMPLE SUPERMARKET' },
  { day: '2026-01-20', cents: -35_000, text: 'BILL PAYMENT', more: 'ELECTRICITY' },
  { day: '2026-01-21', cents: 0, text: 'EXAMPLE NOTICE' },
  { day: '2026-01-22', cents: -4_000, currency: 'USD', text: 'TEST PERSON', more: 'HC1260100000000017   22JAN' },
  { day: '2026-01-26', cents: -12_000, currency: 'CNY', text: 'MOBILE WITHDRAWAL', more: '(26JAN26)' },
  { day: '2026-01-27', cents: 45, currency: 'USD', text: 'INTEREST CREDIT' },
  { day: '2026-01-28', cents: 545, text: 'INTEREST CREDIT' },
]
const commas = (cents: number) => yuan(cents).replace(/\B(?=(\d{3})+\.)/g, ',')

const cells = (from?: string, to?: string) => {
  const balances: Record<string, number> = { HKD: 361_217, CNY: 0, USD: -150 }
  const booked = payments.map(({ currency = 'HKD', ...payment }) => ({ ...payment, currency, balance: balances[currency] += payment.cents }))
  return [columns, ...inDays(booked, from, to).reverse().map(({ day, cents, currency, text, more, balance }) =>
    [day.split('-').reverse().join('/'), more ? text.padEnd(25) + more : text, commas(cents), currency, commas(balance), currency])]
}
const whole = cells()
const change = (at: number, text: string) => whole.map((row, i) => i === 1 ? row.map((cell, i) => i === at ? text : cell) : row)

export default {
  file: 'TransactionHistory.csv', cells, amounts: ['Billing amount', 'Balance'],
  // The bank puts a tab behind every amount.
  write: cells => Buffer.from(cells.map((row, i) => row.map((cell, at) => i && (at === 2 || at === 4) ? `"${cell}"\t` : cell).join(',')).join('\r\n')),
  rejects: {
    'an unknown currency': whole.map((row, i) => i === 1 ? row.map(cell => cell === 'HKD' ? 'XXX' : cell) : row),
    'no currency': change(3, ''),
    'a balance in another currency': change(5, 'CNY'),
    'month and day the other way round': change(0, '01/28/2026'),
    'a row in the wrong account': whole.map((row, i) => i === 2 ? row.map(cell => cell === 'USD' ? 'CNY' : cell) : row),
  },
} satisfies Sample
