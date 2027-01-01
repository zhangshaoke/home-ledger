import { columns, rows } from '../boc-credit-pdf/sample.test-helper'
import { csvBytes, type Sample } from '../sample.test-helper'

// bill-parser writes the title of the bill above the names, and leaves out a fee that the bank has waived.
const cells = (from?: string, to?: string) => [['中国银行信用卡账单(2026年01月)'], columns, ...rows(from, to).filter(row => row[4] || row[5])]
const whole = cells()

export default {
  file: '信用卡账单.csv', cells, write: csvBytes, amounts: ['存入', '支出'],
  rejects: {
    'no title': whole.slice(1),
    'an unknown currency': whole.map(row => row.map(cell => cell === 'USD' ? 'XXX' : cell)),
    'a currency that is not booked': whole.map(row => row.map(cell => cell === 'USD' ? 'EUR' : cell)),
    'both paid and received': whole.map((row, i) => i === 3 ? row.map((cell, k) => k === 4 ? '1.00' : cell) : row),
  },
} satisfies Sample
