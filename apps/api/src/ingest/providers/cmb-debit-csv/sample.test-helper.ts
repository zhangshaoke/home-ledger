import { csvBytes, inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息', '客户摘要']
type Payment = { day: string; cents: number; type: string; party?: string; note?: string }
// Every name, number and amount is invented.
const payments: Payment[] = [
  { day: '2026-01-02', cents: 850_000, type: '代发工资', party: '示例科技有限公司' },
  { day: '2026-01-03', cents: -2_350, type: '快捷支付', party: '财付通-示例面包店', note: '微信支付-示例面包店' },
  { day: '2026-01-03', cents: -2_350, type: '快捷支付', party: '财付通-示例面包店', note: '微信支付-示例面包店' },
  { day: '2026-01-05', cents: -12_800, type: '快捷支付', party: '支付宝-示例超市' },
  { day: '2026-01-06', cents: -6_600, type: '一网通支付', party: '示例书店' },
  { day: '2026-01-08', cents: -50_000, type: '转账汇款', party: '测试甲 6225880000003333', note: '示例附言' },
  { day: '2026-01-09', cents: 12_800, type: '快捷退款', party: '支付宝-示例超市' },
  { day: '2026-01-12', cents: -100_000, type: '快捷支付', party: '示例基金销售有限公司' },
  { day: '2026-01-15', cents: -230_000, type: '信用卡自动还款' },
  { day: '2026-01-16', cents: 50_000, type: '代发住房公积金', party: '示例住房公积金管理中心', note: '约定提取' },
  { day: '2026-01-18', cents: -300_000, type: '大额存单', note: '示例' },
  { day: '2026-01-19', cents: -120_000, type: '贷款还款', party: '示例贷款' },
  { day: '2026-01-20', cents: -30_000, type: '示例ATM取款', note: '示例 ATM 取款，示例银行' },
  { day: '2026-01-21', cents: 367, type: '账户结息' },
  { day: '2026-01-22', cents: -9_900, type: '代扣保险费', party: '示例人寿股份有限公司' },
  { day: '2026-01-28', cents: 20_000, type: '汇入汇款', party: '测试乙' },
]
const grouped = (cents: number) => yuan(cents).replace(/\B(?=(\d{3})+\.)/g, ',')

const cells = (from?: string, to?: string) => {
  let balance = 1_000_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  return [columns, ...inDays(booked, from, to).map(({ day, cents, balance, type, party = '', note = '' }) => [day, 'CNY', grouped(cents), grouped(balance), type, party, note])]
}
const whole = cells()

export default {
  file: 'CMB_records.csv', cells, write: csvBytes, amounts: ['交易金额', '联机余额'],
  rejects: {
    'no currency': whole.map(row => row.filter((_, i) => i !== 1)),
    'an account in another currency': whole.map(row => row.map(cell => cell === 'CNY' ? 'USD' : cell)),
    'a line in another order': [whole[0], whole[2], whole[1], ...whole.slice(3)],
  },
} satisfies Sample
