import { csvBytes, inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['交易日期', '入账日期', '交易摘要', '交易金额', '交易货币', '入账金额', '入账货币']
// Every name, number and amount is invented. What is owed is above zero. The newest row comes first.
const payments: { day: string; posted: string; text: string; owed: number; abroad?: [string, number] }[] = [
  { day: '2026-01-03', posted: '2026-01-04', text: '（消费）财付通-示例咖啡店', owed: 2_600 },
  { day: '2026-01-03', posted: '2026-01-04', text: '（消费）财付通-示例咖啡店', owed: 2_600 },
  { day: '2026-01-06', posted: '2026-01-07', text: '（消费）支付宝-示例外卖', owed: 4_150 },
  { day: '2026-01-08', posted: '2026-01-08', text: '（还款）云闪付 银联入账-测试甲', owed: -120_000 },
  { day: '2026-01-11', posted: '2026-01-13', text: '（消费）EXAMPLE SHOP', owed: 7_310, abroad: ['日元', 150_000] },
  { day: '2026-01-14', posted: '2026-01-15', text: '（退款）支付宝-示例外卖', owed: -4_150 },
  { day: '2026-01-17', posted: '2026-01-18', text: '(消费)示例加油站', owed: 28_000 },
  { day: '2026-01-19', posted: '2026-01-19', text: '（分期）银联分期00000000000/10/12期', owed: 38_742 },
  { day: '2026-01-21', posted: '2026-01-21', text: '（取现）示例自助银行', owed: 50_000 },
  { day: '2026-01-21', posted: '2026-01-21', text: '（手续费）取现手续费', owed: 1_250 },
  { day: '2026-01-22', posted: '2026-01-22', text: '（消费）示例免单', owed: 0 },
  { day: '2026-01-25', posted: '2026-01-25', text: '（入账）示例活动', owed: -500 },
]

const cells = (from?: string, to?: string) => [
  columns,
  ...inDays(payments, from, to).reverse().map(({ day, posted, text, owed, abroad = ['人民币', owed] }) =>
    [day.replaceAll('-', '/'), posted.replaceAll('-', '/'), text, yuan(abroad[1]), abroad[0], yuan(owed), '人民币']),
]
const whole = cells()
const put = (row: string[], at: number, text: string) => row.map((cell, i) => i === at ? text : cell)
const change = (at: number, text: string) => whole.map((row, i) => i === 1 ? put(row, at, text) : row)

export default {
  file: '账单明细.csv', cells, write: csvBytes, amounts: ['入账金额'],
  rejects: {
    'no kind of payment': change(2, '示例活动'),
    'an empty kind of payment': change(2, '（）示例活动'),
    'an unknown currency': change(6, '示例币'),
    'an unknown currency of the purchase': change(4, '示例币'),
    'an account in another currency': change(6, '日元'),
    'an unreadable day': change(0, '2026/02/31'),
    'no day of booking': change(1, ''),
    'a line of text below the rows': [...whole, ['示例文字']],
  },
} satisfies Sample
