import { utils, write } from 'xlsx'
import { inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['记账日', '交易日期', '交易时间', '支出', '收入', '账户余额', '币种', '摘要', '对方账号', '对方户名', '交易地点']
const amounts = ['支出', '收入', '账户余额']
type Payment = { day: string; paid?: string; time: string; cents: number; type: string; number?: string; name?: string; place?: string }
// Every name, number and amount is invented. day is the day of booking.
const payments: Payment[] = [
  { day: '2026-01-02', time: '09:00:00', cents: 920_000, type: '代发工资', number: '4300****0001', name: '示例科技有限公司' },
  { day: '2026-01-03', time: '08:15:20', cents: -1_650, type: '消费', number: '2088****0002', name: '示***有限公司', place: '支付宝-支付宝外部商户-示例早餐店' },
  { day: '2026-01-03', time: '08:15:40', cents: -1_650, type: '消费', number: '2088****0002', name: '示***有限公司', place: '支付宝-支付宝外部商户-示例早餐店' },
  { day: '2026-01-05', time: '12:30:00', cents: -4_000, type: '消费', number: '1000****0003', name: '财***有限公司', place: '财付通-示例打车' },
  { day: '2026-01-06', time: '17:12:28', cents: -51_502, type: '无卡自助交易', number: '8020****0015', name: '示***有限公司', place: '示例铁路（云闪付APP）' },
  { day: '2026-01-08', paid: '2026-01-07', time: '23:59:10', cents: -8_860, type: '消费', place: '示例超市' },
  { day: '2026-01-09', time: '10:00:00', cents: 4_000, type: '消费退款', number: '1000****0003', name: '财***有限公司', place: '财付通-示例打车' },
  { day: '2026-01-11', time: '20:10:00', cents: -60_000, type: '转账', number: '6225****3333', name: '测试甲', place: '手机银行' },
  { day: '2026-01-13', time: '20:11:00', cents: 30_000, type: '转入', number: '6225****3333', name: '测试甲' },
  { day: '2026-01-15', time: '06:00:00', cents: -210_000, type: '信用卡还款', name: '示例银行信用卡中心' },
  { day: '2026-01-16', time: '06:00:00', cents: -120_000, type: '信用卡还款', name: '中国建设银行信用卡中心' },
  { day: '2026-01-18', time: '05:00:00', cents: -300_000, type: '贷款还款' },
  { day: '2026-01-20', time: '14:00:00', cents: 20_000, type: '提现', number: '1000****0003', name: '财付通支付科技有限公司' },
  { day: '2026-01-21', time: '01:00:00', cents: 245, type: '利息' },
  { day: '2026-01-22', time: '09:30:00', cents: -50_000, type: '基金申购', name: '示例基金管理有限公司' },
  { day: '2026-01-23', paid: '2026-01-22', time: '23:50:00', cents: -2_100, type: '消费', number: '1000****0003', name: '财***有限公司', place: '财付通-示例茶馆' },
  { day: '2026-01-24', paid: '2026-01-22', time: '20:00:00', cents: -3_300, type: '消费', number: '1000****0003', name: '财***有限公司', place: '财付通-示例书店' },
  { day: '2026-01-25', time: '02:00:00', cents: 0, type: '余额查询' },
  { day: '2026-01-26', time: '03:00:00', cents: -200, type: '短信手续费' },
  { day: '2026-01-28', time: '15:45:00', cents: -10_000, type: '取款', place: '示例自助银行' },
]

const plain = (cents: number) => String(Number(yuan(cents)))
const cells = (from?: string, to?: string) => {
  let balance = 300_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  return [
    ['China Construction Bank'],
    ['开户机构：', '示例支行'],
    ['币　　种：', '人民币'],
    ['账　　号：', '6217*********2468'],
    [''],
    columns,
    ...inDays(booked, from, to).map(({ day, paid = day, time, cents, type, number = '', name = '', place = '', balance }) =>
      [day.replaceAll('-', ''), paid.replaceAll('-', ''), time, plain(Math.max(-cents, 0)), plain(Math.max(cents, 0)), plain(balance), '人民币', type, number, name, place]),
    ['以上数据仅供参考|具体内容请以柜台为准'],
  ]
}
const whole = cells()
const first = 6
const change = (at: number, text: (cell: string) => string) => whole.map((row, i) => i === first ? row.map((cell, i) => i === at ? text(cell) : cell) : row)

export default {
  file: '交易明细.xls', cells, amounts,
  write(cells) {
    const book = utils.book_new()
    // The names of the columns are padded, and the amounts are numbers.
    utils.book_append_sheet(book, utils.aoa_to_sheet(cells.map(row => row.includes('记账日') ? row.map(cell => cell.padEnd(16)) : row.map((cell, i) =>
      row.length === columns.length && amounts.includes(columns[i]) && /^-?\d+(?:\.\d+)?$/.test(cell) ? Number(cell) : cell))), '示例')
    return write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer
  },
  rejects: {
    'no title of the bank': whole.slice(1),
    'an unreadable account number': whole.map(row => row[0].startsWith('账') ? [row[0], '6217****24x8'] : row),
    'a row after the end': [...whole, whole[first]],
    'money in and out in one row': change(3, () => '1'),
    'no amount at all': whole.map((row, i) => i === first ? row.map((cell, i) => i === 3 || i === 4 ? '' : cell) : row),
    'an unreadable time': change(2, () => '25:00:00'),
    'an unreadable day of the payment': change(1, () => '20260231'),
    'an unknown currency': change(6, () => '示例币'),
    'an account in another currency': whole.map(row => row.map(cell => cell.replace('人民币', '美元'))),
  },
} satisfies Sample
