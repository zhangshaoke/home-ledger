import { columns, rows } from '../bocom-credit-mail/sample.test-helper'
import { csvBytes, type Sample } from '../sample.test-helper'

const cells = (from?: string, to?: string) => [columns, ...rows(from, to)]
const whole = cells()
const change = (from: RegExp, to: string) => whole.map(row => row.map(cell => cell.replace(from, to)))

export default {
  file: '信用卡账单.csv', cells, write: csvBytes, amounts: ['入账币种/金额'],
  rejects: {
    'a kind of payment that nobody knows': change(/^分期扣款 /, '示例交易 '),
    'an unknown currency': change(/^USD/, 'XXX'),
    'a currency that is not booked': change(/^USD/, 'EUR'),
    'an amount with a sign': change(/^USD /, 'USD -'),
    'an amount without a currency': change(/^USD /, ''),
  },
} satisfies Sample
