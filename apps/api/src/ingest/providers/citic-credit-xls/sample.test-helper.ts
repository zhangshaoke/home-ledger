import { utils, write } from 'xlsx'
import { inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['交易日期', '入账日期', '交易描述', '卡末四位', '交易币种', '结算币种', '交易金额', '结算金额']
// Every name, number and amount is invented. What is owed is above zero.
const payments: { day: string; posted: string; text: string; owed: number; abroad?: [string, number]; card?: string }[] = [
  { day: '2026-01-04', posted: '2026-01-05', text: '财付通-示例咖啡店', owed: 2_800 },
  { day: '2026-01-04', posted: '2026-01-05', text: '财付通-示例咖啡店', owed: 2_800 },
  { day: '2026-01-07', posted: '2026-01-08', text: '支付宝-示例外卖', owed: 4_350 },
  { day: '2026-01-10', posted: '2026-01-10', text: '信用卡还款', owed: -50_000 },
  { day: '2026-01-12', posted: '2026-01-14', text: 'EXAMPLE SHOP', owed: 7_255, abroad: ['美元', 1_000] },
  { day: '2026-01-15', posted: '2026-01-16', text: '支付宝-示例外卖', owed: -4_350 },
  { day: '2026-01-18', posted: '2026-01-19', text: '示例加油站', owed: 30_000, card: '5678' },
  { day: '2026-01-20', posted: '2026-01-20', text: '笔笔返现金奖励', owed: -188 },
  { day: '2026-01-22', posted: '2026-01-22', text: '分期手续费', owed: 1_200 },
]

const cells = (from?: string, to?: string) => [
  ['本期账单明细(人民币)'], columns,
  ...inDays(payments, from, to).map(({ day, posted, text, owed, abroad = ['人民币', owed], card = '4321' }) =>
    [day, posted, text, card, abroad[0], '人民币', yuan(abroad[1]), yuan(owed)]),
]
const whole = cells()

export default {
  file: '账单明细.xls', cells, amounts: ['结算金额'],
  write(cells) {
    const book = utils.book_new()
    utils.book_append_sheet(book, utils.aoa_to_sheet(cells), '示例')
    return write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer
  },
  rejects: {
    'another title': [['分期账单'], ...whole.slice(1)],
    'an unknown currency': whole.map((row, i) => i === 3 ? row.map(cell => cell === '人民币' ? '示例币' : cell) : row),
    'a line of text below the rows': [...whole, ['示例文字']],
  },
} satisfies Sample
