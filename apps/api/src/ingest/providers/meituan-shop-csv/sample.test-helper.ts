import { csvBytes, inDays, type Sample, yuan } from '../sample.test-helper'

export const columns = ['交易创建时间', '交易成功时间', '交易类型', '订单标题', '收/支', '支付方式', '订单金额', '实付金额', '交易单号', '商家单号', '备注']
export interface Order { day: string; time?: string; done?: string; type?: string; title: string; way?: string; paid?: string; full?: number; cents: number; order: string }
/** A file of 美团 with these orders, the newest first. */
export function file(orders: Order[], from = '2026-01-01', to = '2026-01-31') {
  const sum = (way: string) => `${orders.filter(item => (item.way ?? '支出') === way).length}笔 ${yuan(orders.filter(item => (item.way ?? '支出') === way).reduce((total, item) => total + item.cents, 0))}元`
  return [
    ['美团交易账单明细'], ['美团用户名：[示例用户乙]'], [`起始时间：[${from}] 终止时间：[${to}]`], ['导出交易类型：[全部]'], ['导出时间：[2026-02-03 17:43:31]'], [''],
    [`共：${orders.length}笔记录`], [`支出：${sum('支出')}`], [`收入：${sum('收入')}`], [`不计收支：${sum('不计收支')}`], [''], ['特别提示：'], ['1、示例说明'], [''], ['【美团交易账单明细列表】'], columns,
    ...[...orders].reverse().map(({ day, time = '12:00:00', done = `${day} ${time}`, type = '支付', title, way = '支出', paid = '美团月付', full, cents, order }) =>
      [`${day} ${time}\t`, `${done}\t`, type, title, way, paid, `¥${yuan(full ?? cents)}`, `¥${yuan(cents)}`, `${order}\t`, `8${order}\t`, '/']),
  ]
}
export const back = (purchase: Order, day: string, order: string, cents = purchase.cents): Order =>
  ({ ...purchase, day, time: '19:00:00', done: undefined, type: '退款', way: '收入', full: undefined, cents, order })

const noodles: Order = { day: '2026-01-03', title: '示例面馆(示例路店)外卖订单', cents: 2_590, full: 3_290, order: '400000000001' }
const film: Order = { day: '2026-01-08', title: '示例影城电影票', cents: 7_980, paid: '工商银行储蓄卡(9876)', order: '400000000002' }
const orders: Order[] = [
  { ...noodles, time: '11:50:00' }, { ...noodles, time: '11:50:00', order: '400000000003' },
  { day: '2026-01-04', title: '示例药房', cents: 1_850, paid: '微信支付', order: '400000000004' },
  film, back(film, '2026-01-09', '400000000005'),
  { day: '2026-01-10', title: '示例单车骑行', cents: 150, paid: '美团余额', order: '400000000006' },
  { day: '2026-01-11', title: '示例代金券', cents: 0, full: 1_000, order: '400000000007' },
  { day: '2026-01-12', title: '示例水果店', cents: 3_300, done: '/', order: '400000000008' },
  back({ ...noodles, time: '11:50:00' }, '2026-01-13', '400000000009', 590),
  { day: '2026-01-20', type: '还款', title: '【美团月付】主动还款2026年1月账单', cents: 5_000, paid: '工商银行储蓄卡(9876)', order: '400000000010' },
  { day: '2026-01-22', type: '提现', title: '余额提现', cents: 1_000, way: '不计收支', paid: '工商银行储蓄卡(9876)', order: '400000000011' },
]
const cells = (from?: string, to?: string) => file(inDays(orders, from, to), from, to)
const whole = cells()
const change = (from: string, to: string) => whole.map(row => row.map(cell => cell === from ? to : cell))

export default {
  file: '美团账单.csv', cells, write: csvBytes, amounts: ['订单金额', '实付金额'],
  rejects: {
    'a direction that nobody knows': change('收入', '示例'),
    'a refund that was paid': whole.map(row => row[2] === '退款' ? row.map((cell, i) => i === 4 ? '支出' : cell) : row),
    'a payment that was received': whole.map(row => row[2] === '支付' ? row.map((cell, i) => i === 4 ? '收入' : cell) : row),
    'an amount with a sign': change('¥1.50', '¥-1.50'),
    'another number of rows': whole.map(row => row[0] === `共：${orders.length}笔记录` ? [`共：${orders.length - 1}笔记录`] : row),
    'a payment outside of the period': whole.map(row => row[0]?.startsWith('起始时间') ? ['起始时间：[2026-01-04] 终止时间：[2026-01-31]'] : row),
  },
} satisfies Sample
