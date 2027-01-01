import { inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['First Bank Card', 'Transaction Type', 'Date Posted', ' Transaction Amount', 'Description']
// Every name, number and amount is invented.
const payments = [
  { day: '2026-01-02', cents: 1, text: '[DN]EXAMPLE         MSP/DIV' },
  { day: '2026-01-05', cents: -6_832, text: '[CW]EXAMPLE MOBILE' },
  { day: '2026-01-05', cents: -6_832, text: '[CW]EXAMPLE MOBILE' },
  { day: '2026-01-08', cents: -5_000, text: '[CW]EXAMPLE HYDRO' },
  { day: '2026-01-12', cents: 0, text: '[DN]EXAMPLE NOTICE' },
  { day: '2026-01-15', cents: 250_000, text: '[DN]EXAMPLE COMPANY PAY/PAY' },
  { day: '2026-01-20', cents: -4_000, text: '[IB]           9000 #3 EXAMPLE ROAD' },
  { day: '2026-01-27', cents: -12_345, text: '[CW]INTERAC ETRNSFR SENT TEST PERSON 202601270000001234' },
]

const cells = (from?: string, to?: string) => [
  ['Following data is valid as of 20260203101112 (Year/Month/Day/Hour/Minute/Second)'], [''], [''],
  columns.map(name => name.trim()), [''], [''],
  // The bank writes -50.0 for fifty dollars.
  ...inDays(payments, from, to).map(({ day, cents, text }) => ["'5000000000004321'", cents < 0 ? 'DEBIT' : 'CREDIT', day.replaceAll('-', ''), yuan(cents).replace(/0$/, ''), text]),
]
const whole = cells()
const first = 6
const change = (at: number, text: string) => whole.map((row, i) => i === first ? row.map((cell, i) => i === at ? text : cell) : row)

export default {
  file: 'statement.csv', cells, amounts: ['Transaction Amount'],
  write: cells => Buffer.from(cells.map(row => row.map((cell, i) => cell === 'Transaction Amount' ? ' ' + cell : i === 4 ? cell.padEnd(75) : cell).join(',')).join('\r\n')),
  rejects: {
    'no title': whole.slice(1),
    'a sign that contradicts the type': change(1, 'DEBIT'),
    'an unknown type': change(1, 'EXAMPLE'),
    'an unreadable card number': change(0, "'50000000000043x1'"),
    'an unreadable day': change(2, '20260231'),
    'no day': change(2, ''),
  },
} satisfies Sample
