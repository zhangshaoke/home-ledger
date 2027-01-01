import { csvBytes, inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['交易日期', '摘要', '交易详情', '交易场所', '交易国家或地区简称', '钞/汇', '交易金额(收入)', '交易金额(支出)', '交易币种',
  '记账金额(收入)', '记账金额(支出)', '记账币种', '余额', '对方户名', '对方账户', '']
type Payment = { day: string; cents: number; type: string; detail?: string; place?: string; name?: string; number?: string; abroad?: [string, string] }
// Every name, number and amount is invented.
const payments: Payment[] = [
  { day: '2026-01-02', cents: 850_000, type: '工资', name: '示例科技有限公司', number: '****0001' },
  { day: '2026-01-03', cents: -2_350, type: '消费', place: '示例面包店', name: '财付通支付科技有限公司' },
  { day: '2026-01-03', cents: -2_350, type: '消费', place: '示例面包店', name: '财付通支付科技有限公司' },
  { day: '2026-01-05', cents: -12_800, type: '消费', place: '支付宝', name: '示例超市' },
  { day: '2026-01-06', cents: -6_600, type: '消费', place: '示例书店' },
  { day: '2026-01-08', cents: -50_000, type: '跨行汇款', detail: '示例附言', place: '手机银行', name: '测试甲', number: '6225****3333' },
  { day: '2026-01-09', cents: 12_800, type: '退款', place: '支付宝', name: '示例超市' },
  { day: '2026-01-12', cents: -100_000, type: '基金申购', name: '示例基金管理有限公司' },
  { day: '2026-01-15', cents: -230_000, type: '信用卡还款', place: '手机银行' },
  { day: '2026-01-18', cents: -7_210, type: '消费', place: 'EXAMPLE STORE', abroad: ['美元', '10.00'] },
  { day: '2026-01-20', cents: 30_000, type: '提现', name: '财付通支付科技有限公司' },
  { day: '2026-01-21', cents: 367, type: '利息' },
  { day: '2026-01-25', cents: -900, type: '工本', detail: '示例' },
  { day: '2026-01-28', cents: 1_500, type: '消费返现', place: '示例活动' },
]

const cells = (from?: string, to?: string) => {
  let balance = 1_000_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  const chosen = inDays(booked, from, to)
  const sum = (sign: number) => yuan(Math.abs(chosen.reduce((sum, { cents }) => cents * sign > 0 ? sum + cents : sum, 0)))
  const inAndOut = (cents: number, text = yuan(Math.abs(cents))) => cents > 0 ? [text, ''] : ['', text]
  return [
    ['明细查询文件下载'],
    [''],
    ['卡号: 1234****9876', '卡别名: 示例'],
    [''],
    ['子账户序号: 00001', '子账户类别: 活期', '子账户别名: '],
    [''],
    columns,
    ...chosen.reverse().map(({ day, cents, type, detail = '', place = '', name = '', number = '', abroad, balance }) =>
      [day, type, detail, place, 'CHN', '钞', ...(abroad ? [...inAndOut(cents, abroad[1]), abroad[0]] : ['-', '-', '-']), ...inAndOut(cents), '人民币', yuan(balance).replace(/\B(?=(\d{3})+\.)/g, ','), name, number, '']),
    [''],
    ['人民币合计', '', '', '', '', '', '', '', '', sum(1), sum(-1), '', '', '', '', ''],
  ]
}
const whole = cells()

export default {
  file: 'hisdetail.csv', cells, write: cells => csvBytes(cells.map(row => row.map(cell => cell.padEnd(12) + '\t'))), amounts: ['记账金额(收入)', '记账金额(支出)', '余额'],
  rejects: {
    'no totals': whole.slice(0, -1),
    'a row after the totals': [...whole, whole[8]],
    'an unreadable card number': whole.map(row => row.map(cell => cell.startsWith('卡号') ? '卡号: 1234****98x6' : cell)),
    'an unknown currency': whole.map((row, i) => i === 8 ? row.map(cell => cell === '人民币' ? '示例币' : cell) : row),
    'an account in another currency': whole.map(row => row.map(cell => cell.replace('人民币', '美元'))),
  },
} satisfies Sample
