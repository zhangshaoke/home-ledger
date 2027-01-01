import { columns, rows } from '../boc-credit-pdf/sample.test-helper'
import { csvBytes, type Sample } from '../sample.test-helper'

// bill-parser writes the title of the bill above the names, and leaves out a fee that the bank has waived.
const file = (all: string[][]) => [['中国银行信用卡账单(2026年01月)'], columns, ...all.filter(row => row[4] || row[5])]
const cells = (from?: string, to?: string) => file(rows(from, to).filter(row => row[6] === 'CNY'))
const whole = cells()

export default {
  file: '信用卡账单.csv', cells, write: csvBytes, amounts: ['存入', '支出'],
  rejects: {
    'no title': whole.slice(1),
    // bill-parser writes USD for every account that is not in yuan.
    'rows in a foreign currency': file(rows()),
    'an unknown currency': whole.map((row, i) => i === 3 ? row.map(cell => cell === 'CNY' ? 'XXX' : cell) : row),
    'no currency': whole.map((row, i) => i === 3 ? row.map(cell => cell === 'CNY' ? '' : cell) : row),
    'both paid and received': whole.map((row, i) => i === 3 ? row.map((cell, k) => k === 4 ? '1.00' : cell) : row),
  },
} satisfies Sample
