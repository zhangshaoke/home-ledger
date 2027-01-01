import { csvBytes, inDays, type Sample, yuan } from '../sample.test-helper'

export const columns = ['交易时间', '商户名称', '交易说明', '金额', '收/付款方式', '交易状态', '收/支', '交易分类', '交易订单号', '商家订单号', '备注']
export interface Order {
  day: string; time?: string; shop?: string; goods: string; cents: number; mark?: string; paid?: string; status?: string; way?: string; sort?: string; order: string; number?: string
}
/** A file of 京东 with these orders, the newest first. period: what was asked for. */
export function file(orders: Order[], from = '2026-01-01', to = '2026-01-31') {
  const sum = (way: string) => `${orders.filter(item => (item.way ?? '支出') === way).length}笔，${yuan(orders.filter(item => (item.way ?? '支出') === way).reduce((total, item) => total + item.cents, 0))}元`
  return [
    ['导出信息：'], ['京东账号名：示例账号甲'], ['申请时间：2026-02-03 11:32:42'], [`日期区间：${from} 至 ${to}`], ['导出交易类型：全部'], ['导出交易场景：全部'], [],
    [`共：${orders.length}笔记录`], [`收入：${sum('收入')}`], [`支出：${sum('支出')}`], [`不计收支：${sum('不计收支')}`], [], ['特别提示'], ...Array.from({ length: 8 }, (_, i) => [`${i + 1}.示例说明。`]), [], columns,
    ...[...orders].reverse().map(({ day, time = '10:00:00', shop = '示例旗舰店', goods, cents, mark = '', paid = '工商银行储蓄卡(9876)', status = '交易成功', way = '支出', sort = '网购', order, number = `9${order}` }) =>
      [`${day} ${time}\t`, shop, goods, yuan(cents) + mark, paid, status, way, sort, `${order}\t`, `${number}\t`, ' ']),
  ]
}
export const back = (purchase: Order, day: string, cents: number): Order =>
  ({ ...purchase, day, time: '18:30:00', goods: `退款-${purchase.goods}`, cents, mark: '', status: '退款成功', way: '不计收支' })

const kettle: Order = { day: '2026-01-05', goods: '示例电水壶 1.7L', cents: 13_177, mark: '(已退款89.84)', order: '300000000001' }
const shoes: Order = { day: '2026-01-06', goods: '示例跑步鞋 42码', cents: 46_832, mark: '(已全额退款)', way: '不计收支', paid: '京东白条', order: '300000000002' }
const orders: Order[] = [
  { day: '2026-01-02', time: '08:15:00', shop: '京东平台商户', goods: '示例抽纸 24包', cents: 3_990, paid: '微信-招商银行信用卡', order: '300000000003' },
  { day: '2026-01-02', time: '08:15:00', shop: '京东平台商户', goods: '示例抽纸 24包', cents: 3_990, paid: '微信-招商银行信用卡', order: '300000000004' },
  kettle,
  { day: '2026-01-05', time: '12:00:00', goods: '示例台灯', cents: 8_900, paid: '先享后付', way: '不计收支', order: '300000000005' },
  shoes,
  back(kettle, '2026-01-08', 8_984),
  back(shoes, '2026-01-09', 7_048), { ...back(shoes, '2026-01-10', 39_784), number: '9300000000002-2' },
  { day: '2026-01-12', goods: '示例台灯', cents: 8_900, paid: '钱包余额', order: '300000000005' },
  { day: '2026-01-15', shop: '京东金融', goods: '白条还款', cents: 20_000, paid: '工商银行储蓄卡(9876)', way: '不计收支', sort: '还款', order: '300000000006' },
  { day: '2026-01-16', shop: '京东金融', goods: '京东小金库收益', cents: 12, paid: '小金库零用钱', way: '收入', sort: '理财', order: '300000000007' },
  { day: '2026-01-17', goods: '示例雨伞', cents: 4_500, status: '交易关闭', way: '不计收支', order: '300000000008' },
  { day: '2026-01-20', shop: '示例书店', goods: '示例词典', cents: 5_600, paid: '京东白条', order: '300000000009' },
  { day: '2026-01-21', shop: '示例书店', goods: '示例服务费', cents: 300, way: '不计收支', order: '300000000010' },
]
const cells = (from?: string, to?: string) => file(inDays(orders, from, to), from, to)
const whole = cells()
const change = (from: string, to: string) => whole.map(row => row.map(cell => cell === from ? to : cell))

export default {
  file: '京东交易流水.csv', cells, write: csvBytes, amounts: ['金额'],
  rejects: {
    'a state that nobody knows': change('退款成功', '示例状态'),
    'a direction that nobody knows': change('收入', '示例'),
    'a refund above the payment': change('131.77(已退款89.84)', '131.77(已退款231.77)'),
    'another remark behind the amount': change('131.77(已退款89.84)', '131.77(示例89.84)'),
    'a refund that was paid': whole.map(row => row[5] === '退款成功' ? row.map((cell, i) => i === 6 ? '支出' : cell) : row),
    'an amount with a sign': change('56.00', '-56.00'),
    'another number of rows': whole.map(row => row[0] === `共：${orders.length}笔记录` ? [`共：${orders.length + 1}笔记录`] : row),
    'no number of rows': whole.filter(row => !row[0]?.startsWith('共：')),
    'a payment outside of the period': whole.map(row => row[0]?.startsWith('日期区间') ? ['日期区间：2026-01-03 至 2026-01-31'] : row),
  },
} satisfies Sample
