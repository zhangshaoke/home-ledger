import { utils, write } from 'xlsx'
import { inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['顺序号', '交易日期', '交易类型', '存入金额', '取出金额', '余额', '交易对手名称', '交易对手账号', '附言']
type Payment = { day: string; time: string; cents: number; type: string; name?: string; number?: string; note?: string }
// Every name, number and amount is invented.
const payments: Payment[] = [
  { day: '2026-01-02', time: '09:00:00', cents: 880_000, type: '代发工资', name: '示例科技有限公司', number: '4300000000000001' },
  { day: '2026-01-03', time: '08:06:51', cents: -1_450, type: '网上支付-支付宝', name: '示例早餐店', number: '2088000000000002' },
  { day: '2026-01-03', time: '08:07:10', cents: -1_450, type: '网上支付-支付宝', name: '示例早餐店', number: '2088000000000002' },
  { day: '2026-01-05', time: '12:22:32', cents: -3_200, type: '网上支付-财付通', name: '示例打车' },
  { day: '2026-01-07', time: '10:00:00', cents: 3_200, type: '退款-财付通', name: '示例打车' },
  { day: '2026-01-09', time: '18:30:00', cents: -25_990, type: '消费', name: '示例超市' },
  { day: '2026-01-12', time: '20:10:00', cents: -70_000, type: '转账', name: '测试甲', number: '6225000000003333', note: '示例附言' },
  { day: '2026-01-13', time: '07:22:32', cents: 1_000, type: '汇入外', name: '测试甲', number: '6225000000003333' },
  { day: '2026-01-15', time: '06:00:00', cents: -180_000, type: '信用卡还款', name: '示例银行信用卡中心' },
  { day: '2026-01-16', time: '06:00:00', cents: -90_000, type: '信用卡还款', name: '浦发银行信用卡中心' },
  { day: '2026-01-18', time: '05:00:00', cents: -260_000, type: '贷款还款' },
  { day: '2026-01-21', time: '01:00:00', cents: 198, type: '结息' },
  { day: '2026-01-22', time: '09:30:00', cents: -40_000, type: '基金申购', name: '示例基金管理有限公司' },
  { day: '2026-01-24', time: '09:30:00', cents: 0, type: '账户查询' },
  { day: '2026-01-26', time: '03:00:00', cents: -300, type: '短信手续费' },
  { day: '2026-01-28', time: '15:45:00', cents: -20_000, type: '取款', note: '示例自助银行' },
]

const cells = (from = '2026-01-01', to = '2026-01-31') => {
  let balance = 400_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  return [
    ['账号', '6217000000001230', '账户类型', '借记卡', '日期范围', `${from}-${to}`.replace(/(\d{4})-(\d\d)-(\d\d)/g, '$1$2$3')],
    columns,
    ...inDays(booked, from, to).map(({ day, time, cents, type, name = '', number = '', note = '', balance }, i) =>
      [String(i + 1), `${day.replaceAll('-', '/')}  ${time}`, type, cents > 0 ? yuan(cents) : '', cents > 0 ? '' : yuan(-cents), yuan(balance), name, number, note]),
  ]
}
const whole = cells()
const put = (row: string[], at: number, text: string) => row.map((cell, i) => i === at ? text : cell)
const change = (at: number, text: string) => whole.map((row, i) => i === 2 ? row.map((cell, i) => i === at ? text : cell) : row)

export default {
  file: '交易明细.xls', cells, amounts: ['存入金额', '取出金额', '余额'],
  write(cells) {
    const book = utils.book_new()
    utils.book_append_sheet(book, utils.aoa_to_sheet(cells), 'sheet')
    return write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer
  },
  rejects: {
    'another kind of account': whole.map(row => row.map(cell => cell === '借记卡' ? '示例账户' : cell)),
    'an unreadable account number': whole.map((row, i) => i ? row : put(row, 1, '6217****12x0')),
    'an unreadable period': whole.map((row, i) => i ? row : put(row, 5, '202601-202602')),
    'a period with one digit more': whole.map((row, i) => i ? row : put(row, 5, '20260101-202601311')),
    'a day outside of the period': whole.map((row, i) => i ? row : put(row, 5, '20260110-20260131')),
    'money in and out in one row': change(4, '1.00'),
    'no amount at all': change(3, ''),
    'an unreadable day': change(1, '2026/02/31  09:00:00'),
    'a row after the end': [...whole, ['合计'], whole[2]],
  },
} satisfies Sample
