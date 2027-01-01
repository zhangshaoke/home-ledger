import { csvBytes, inDays, type Sample, yuan } from '../sample.test-helper'

type Payment = { day: string; cents: number; text: string }
// Every name, number and amount is invented.
const payments: Payment[] = [
  { day: '2026-01-02', cents: 332_220, text: 'EXAMPLE PAY  PAY' },
  { day: '2026-01-05', cents: -530, text: 'E T SUPERMARKET   _M' },
  { day: '2026-01-05', cents: -530, text: 'E T SUPERMARKET   _M' },
  { day: '2026-01-08', cents: -23_913, text: 'SEND E-TFR ***Ab1' },
  { day: '2026-01-12', cents: 1_000, text: 'E-TRANSFER ***Cd2' },
  { day: '2026-01-16', cents: -1_000, text: 'PTS TO:  09000000587' },
  { day: '2026-01-21', cents: 1, text: 'EXAMPLE          MSP' },
  { day: '2026-01-27', cents: -3_500, text: 'EXAMPLE AGENT #942' },
]

const cells = (from?: string, to?: string) => {
  let balance = -2_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  return inDays(booked, from, to).reverse().map(({ day, cents, text, balance }) => {
    const [year, month, date] = day.split('-')
    return [`${month}/${date}/${year}`, text, cents < 0 ? yuan(-cents) : '', cents > 0 ? yuan(cents) : '', yuan(balance)]
  })
}
const whole = cells()
const change = (at: number, text: string, line = 1) => whole.map((row, i) => i === line ? row.map((cell, i) => i === at ? text : cell) : row)

export default {
  file: 'accountactivity.csv', cells, write: csvBytes, columns: ['Date', 'Description', 'Withdrawals', 'Deposits', 'Balance'], amounts: ['Withdrawals', 'Deposits', 'Balance'],
  rejects: {
    'money in and out in one row': change(3, '1.00', 2),
    'no amount': change(3, ''),
    'an unreadable day': change(0, '02/31/2026'),
    'day and month the other way round': change(0, '21/01/2026'),
    'another order of the first day': change(0, '2026-01-27', 0),
    'a line with words': [...whole, ['Total', '', '', '', '']],
    // The same bank gives this table for a credit card, where the last column is what is owed.
    'a credit card': whole.map(row => [...row.slice(0, 4), yuan(-Number(row[4]) * 100)]),
  },
} satisfies Sample
