import { csvBytes, type Sample } from '../sample.test-helper'
import { columns, rows } from '../abc-debit-pdf/sample.test-helper'

// bill-parser writes no empty cells at the end of a row.
const cells = (from?: string, to?: string) => [columns, ...rows(from, to).map(row => row.slice(0, row.filter((_, i) => row.slice(i).some(Boolean)).length))]
const whole = cells()
const change = (from: RegExp, to: string) => whole.map(row => row.map(cell => cell.replace(from, to)))

export default {
  file: '交易明细.csv', cells, write: csvBytes, amounts: ['交易金额', '本次余额'],
  rejects: {
    'an amount without a sign': change(/^\+12000\.00$/, '12000.00'),
    'a time that has lost its zero': change(/^090501$/, '90501'),
    'a row without its number': whole.map((row, i) => i === 5 ? row.slice(0, 6) : row),
  },
} satisfies Sample
