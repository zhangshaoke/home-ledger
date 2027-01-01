import { columns, rows } from '../bocom-debit-pdf/sample.test-helper'
import { csvBytes, type Sample } from '../sample.test-helper'

// bill-parser leaves out the last cell of a row when it is empty.
const cells = (from?: string, to?: string) => [columns, ...rows(from, to).map(row => row[10] ? row : row.slice(0, 10))]
const whole = cells()

export default {
  file: '交易清单.csv', cells, write: csvBytes, amounts: ['交易金额', '余额'],
  rejects: {
    'a row that is neither paid nor received': whole.map((row, i) => i === 3 ? row.map(cell => cell.replace('借 Dr', '示例')) : row),
    'an amount with a sign': whole.map((row, i) => i === 3 ? row.map((cell, k) => k === 5 ? `-${cell}` : cell) : row),
    'numbers that do not follow': whole.map((row, i) => i === 3 ? ['9', ...row.slice(1)] : row),
    'a first row that is missing': [columns, ...whole.slice(2)],
  },
} satisfies Sample
