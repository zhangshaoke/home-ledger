import { csvBytes, inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['Transaction date', 'Post date', 'Description', 'Billing amount', 'Billing currency', 'Transaction status', 'Merchant name', 'Country / region', 'Area / district', 'Credit / Debit']
type Payment = { day: string; posted?: string; cents: number; currency?: string; how?: string; shop?: string; text?: string; status?: string }
// Every name, number and amount is invented.
const payments: Payment[] = [
  { day: '2026-01-02', posted: '2026-01-03', cents: -2_790, currency: 'CNY', how: 'SALES:', shop: 'EXAMPLE BURGERS' },
  { day: '2026-01-02', posted: '2026-01-03', cents: -2_790, currency: 'CNY', how: 'SALES:', shop: 'EXAMPLE BURGERS' },
  { day: '2026-01-02', posted: '2026-01-03', cents: -2_790, how: 'SALES:', shop: 'EXAMPLE BURGERS' },
  { day: '2026-01-05', posted: '2026-01-07', cents: -109_914, currency: 'CNY', how: 'QR', shop: 'EXAMPLE CATERING CO.,LTD.' },
  { day: '2026-01-08', posted: '2026-01-09', cents: -101, how: 'APPLEPAY', shop: 'EXAMPLE METRO' },
  { day: '2026-01-10', cents: 326_616, currency: 'CNY', text: 'PAYMENT - THANK YOU' },
  { day: '2026-01-10', cents: 50_000, text: 'PAYMENT - THANK YOU' },
  { day: '2026-01-13', posted: '2026-01-14', cents: 2_500, currency: 'CNY', how: 'RETURN:', shop: 'EXAMPLE PLATFORM' },
  { day: '2026-01-16', posted: '2026-01-17', cents: 0, how: 'SALES:', shop: 'EXAMPLE HOTEL' },
  { day: '2026-01-19', posted: '2026-01-20', cents: 1_000, text: 'EXAMPLE CASH REBATE' },
  { day: '2026-01-22', posted: '2026-01-23', cents: -30_000, text: 'EXAMPLE ANNUAL CHARGE' },
  { day: '2026-01-26', posted: '2026-01-27', cents: -17_950, how: 'SALES:', shop: 'EXAMPLE RESTAURANT' },
  { day: '2026-01-28', cents: -8_800, how: 'SALES:', shop: 'EXAMPLE BOOKS', status: 'PENDING' },
]
const print = (day: string) => day.split('-').reverse().join('/')

const cells = (from?: string, to?: string) => [columns, ...inDays(payments, from, to).reverse().map(({ day, posted = day, cents, currency = 'HKD', how = '', shop = '', text, status = 'POSTED' }) =>
  [print(day), print(posted), text ?? `${how.padEnd(9)}${shop.padEnd(26)}CHN          CN`, yuan(cents).replace(/\B(?=(\d{3})+\.)/g, ','), currency, status,
    shop, shop && 'CHINA', shop && 'CHN', cents < 0 ? 'DEBIT' : 'CREDIT'])]
const whole = cells()
const change = (at: number, text: string) => whole.map((row, i) => i === 2 ? row.map((cell, i) => i === at ? text : cell) : row)

export default {
  file: 'TransactionHistory.csv', cells, write: csvBytes, amounts: ['Billing amount'],
  rejects: {
    'an unknown currency': change(4, 'XXX'),
    'an account in pounds': change(4, 'GBP'),
    'no currency': change(4, ''),
    'a sign that contradicts the last column': change(9, 'CREDIT'),
    'no last column': change(9, ''),
    'an unknown status': change(5, 'EXAMPLE'),
    'an unreadable day of booking': change(1, '31/02/2026'),
    'month and day the other way round': change(0, '01/26/2026'),
  },
} satisfies Sample
