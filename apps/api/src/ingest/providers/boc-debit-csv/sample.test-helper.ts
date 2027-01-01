import { rows, columns } from '../boc-debit-pdf/sample.test-helper'
import { csvBytes, type Sample } from '../sample.test-helper'

// bill-parser writes the title above the names, and the card behind every row.
const cells = (from?: string, to?: string) => [['中国银行交易流水明细单'], [...columns, '借记卡号'], ...rows(from, to).map(row => [...row, '9876'])]
const whole = cells()

export default {
  file: '交易流水明细.csv', cells, write: csvBytes, amounts: ['金额', '余额'],
  rejects: {
    'no title': whole.slice(1),
    'an account in Korean won': whole.map(row => row.map(cell => cell === '人民币' ? '韩元' : cell)),
    'a row in the wrong account': whole.map((row, i) => i === 5 ? row.map(cell => cell === '人民币' ? '美元' : cell) : row),
    'an unknown currency': whole.map(row => row.map(cell => cell === '人民币' ? '示例币' : cell)),
    'no card number': whole.map(row => row.map(cell => cell === '9876' ? '' : cell)),
  },
} satisfies Sample
