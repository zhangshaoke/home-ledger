import { csvBytes, inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['交易日期', '记账日期', '摘要', '交易场所', '交易国家或地区简称', '交易金额(收入)', '交易金额(支出)', '交易币种',
  '记账金额(收入)', '记账金额(支出)', '记账币种', '余额', '对方户名']
type Payment = { day: string; posted?: string; cents: number; type: string; place?: string; name?: string; abroad?: [string, string] }
// Every name, number and amount is invented.
const payments: Payment[] = [
  { day: '2026-01-02', cents: -3_450, type: '消费', place: '财付通-示例面包店' },
  { day: '2026-01-02', cents: -3_450, type: '消费', place: '财付通-示例面包店' },
  { day: '2026-01-04', posted: '2026-01-05', cents: -12_900, type: '消费', place: '支付宝-示例超市' },
  { day: '2026-01-06', cents: -1_235, type: 'ETC', place: '示例高速收费' },
  { day: '2026-01-08', posted: '2026-01-10', cents: -7_180, type: '消费', place: 'EXAMPLE SHOP', abroad: ['美元', '10.00'] },
  { day: '2026-01-13', cents: 12_900, type: '退款', place: '支付宝-示例超市' },
  { day: '2026-01-15', cents: 230_000, type: '人民币自动转帐还款', place: '示例分行银行卡中心', name: '测试甲' },
  { day: '2026-01-16', cents: -8_800, type: '银联在线支付', place: '示例旗舰店' },
  { day: '2026-01-18', cents: -2_945, type: '********************', place: '示例高速收费' },
  { day: '2026-01-20', posted: '2026-01-21', cents: 7_180, type: '退货', place: 'EXAMPLE SHOP', abroad: ['美元', '10.00'] },
  { day: '2026-01-22', cents: 888, type: '刷卡返现', name: '示例活动' },
  { day: '2026-01-24', cents: -1_500, type: '分期手续费' },
  { day: '2026-01-26', cents: -50_000, type: '取现', place: '示例自助银行' },
  { day: '2026-01-28', cents: 100, type: '贷方调整' },
]

const cells = (from?: string, to?: string) => {
  let balance = -250_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  const chosen = inDays(booked, from, to)
  const sum = (sign: number) => yuan(Math.abs(chosen.reduce((sum, { cents }) => cents * sign > 0 ? sum + cents : sum, 0)))
  const commas = (text: string) => text.replace(/\B(?=(\d{3})+\.)/g, ',')
  const inAndOut = (cents: number, text = commas(yuan(Math.abs(cents)))) => cents > 0 ? [text, ''] : ['', text]
  const totals = [commas(sum(1)), commas(sum(-1)), '']
  return [
    ['明细查询文件下载'],
    [''],
    ['卡号: 1234****5678', '卡别名: '],
    [''],
    ['子账户类别:'],
    [''],
    columns,
    ...chosen.reverse().map(({ day, posted = day, cents, type, place = '', name = '', abroad, balance }) =>
      [day, posted, type, place, 'CHN', ...inAndOut(cents, abroad?.[1]), abroad?.[0] ?? '人民币', ...inAndOut(cents), '人民币', commas(yuan(balance)), name, '']),
    [''],
    ['合计金额', '', '', '', '', ...totals, ...totals],
  ]
}
const whole = cells()
const first = 7

export default {
  file: 'hisdetail.csv', cells, write: cells => csvBytes(cells.map((row, i) => i < first ? row : row.map(cell => cell && cell.padEnd(20) + '\t'))),
  amounts: ['记账金额(收入)', '记账金额(支出)', '余额'],
  rejects: {
    'no totals': whole.slice(0, -1),
    'a row after the totals': [...whole, whole[first]],
    'an unreadable card number': whole.map(row => row.map(cell => cell.startsWith('卡号') ? '卡号: 1234****98x6' : cell)),
    'a debit account': whole.map(row => row.map(cell => cell.replace('子账户类别:', '子账户类别: 活期'))),
    'an unknown currency': whole.map((row, i) => i === first ? row.map(cell => cell === '人民币' ? '示例币' : cell) : row),
    'a row in another currency': whole.map((row, i) => i === first ? row.map(cell => cell === '人民币' ? '美元' : cell) : row),
    'no currency of the purchase': whole.map((row, i) => i === first ? row.map((cell, i) => i === 7 ? '' : cell) : row),
    'no day of booking': whole.map((row, i) => i === first ? row.map((cell, i) => i === 1 ? '' : cell) : row),
  },
} satisfies Sample
