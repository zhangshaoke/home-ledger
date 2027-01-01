import { utils, write } from 'xlsx'
import { inDays, type Sample, yuan } from '../sample.test-helper'

const columns = ['交易时间', '记账日', '支出', '收入', '账户余额', '摘要', '对方户名', '对方银行', '对方账号', '用途', '交易渠道', '备注']
type Payment = { day: string; paid?: string; time: string; cents: number; type: string; back?: true; name?: string; bank?: string; number?: string; use?: string; channel?: string; note?: string }
// Every name, number and amount is invented. day is the day of booking. back: printed below zero in the column of the payment.
const payments: Payment[] = [
  { day: '2026-01-02', time: '09:00:00', cents: 760_000, type: '代发工资', name: '示例科技有限公司', bank: '示例银行', number: '4300000000000001' },
  { day: '2026-01-03', time: '08:06:51', cents: -1_250, type: '快捷支付', name: '财付通-示例早餐店' },
  { day: '2026-01-03', time: '08:07:10', cents: -1_250, type: '快捷支付', name: '财付通-示例早餐店' },
  { day: '2026-01-06', paid: '2026-01-05', time: '23:22:32', cents: -3_600, type: '快捷支付', name: '支付宝-示例书店' },
  { day: '2026-01-08', time: '10:00:00', cents: 3_600, type: '退款', name: '支付宝-示例书店' },
  { day: '2026-01-09', time: '18:30:00', cents: -45_070, type: '跨行消费', bank: '示例清算机构', number: '100000000004', use: '示例消费' },
  { day: '2026-01-10', time: '11:00:00', cents: -30_000, type: '转账转出', name: '测试乙', bank: '示例银行', number: '6225000000004444', use: '示例用途', channel: '手机银行' },
  { day: '2026-01-11', time: '02:00:00', cents: 30_000, back: true, type: '隔日冲账', name: '测试乙', bank: '示例银行', number: '6225000000004444', use: '冲正', channel: '手机银行' },
  { day: '2026-01-12', time: '20:10:00', cents: -60_000, type: '转账转出', name: '测试甲', bank: '示例银行', number: '6225000000003333', channel: '手机银行' },
  { day: '2026-01-13', time: '07:22:32', cents: 20_000, type: '汇款汇入', name: '测试乙', bank: '示例银行', number: '6225000000004444', note: '示例备注 测试甲' },
  { day: '2026-01-14', time: '10:22:32', cents: -50_000, type: '购汇', name: '测试甲', bank: '兴业银行', number: '6229000000001357', channel: '手机银行' },
  { day: '2026-01-15', time: '06:00:00', cents: -170_000, type: '信用卡还款', name: '示例银行信用卡中心' },
  { day: '2026-01-16', time: '06:00:00', cents: -80_000, type: '信用卡还款', name: '兴业银行信用卡中心' },
  { day: '2026-01-18', time: '05:00:00', cents: -240_000, type: '贷款还款' },
  { day: '2026-01-21', time: '', cents: 176, type: '存款利息' },
  { day: '2026-01-22', time: '09:30:00', cents: -35_000, type: '理财申购' },
  { day: '2026-01-24', time: '09:30:00', cents: 0, type: '账户查询' },
  { day: '2026-01-26', time: '03:00:00', cents: -250, type: '短信手续费' },
  { day: '2026-01-28', time: '15:45:00', cents: -15_000, type: '取款' },
]

const cells = (from = '2026-01-01', to = '2026-01-31') => {
  let balance = 500_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  return [
    ['兴业银行交易明细'],
    [''],
    ['账户别名'],
    ['账户户名', '测试甲'],
    ['账户账号', '6229000000001357'],
    ['卡内账户', '001 活期储蓄存款 人民币'],
    ['起始日期', from],
    ['截止日期', to],
    ['下载日期', '2026-02-03 02:54:19'],
    [''],
    columns,
    ...inDays(booked, from, to).map(({ day, paid = day, time, cents, back, type, name = '', bank = '', number = '', use = '', channel = '其他', note = '', balance }) =>
      [`${paid} ${time || '00:00:00'}`, day, back ? yuan(-cents) : cents > 0 ? '' : yuan(-cents), cents > 0 && !back ? yuan(cents) : '', yuan(balance), type, name, bank, number, use, channel, note]),
    ['说明', '示例说明，交易明细内容仅供个人参考。'],
  ]
}
const whole = cells()
const put = (row: string[], at: number, text: string) => row.map((cell, i) => i === at ? text : cell)
const first = 11
const change = (at: number, text: string) => whole.map((row, i) => i === first ? put(row, at, text) : row)
const top = (name: string, text: string) => whole.map(row => row[0] === name ? [name, text] : row)

export default {
  file: '兴业银行交易明细.xlsx', cells, amounts: ['支出', '收入', '账户余额'],
  write(cells) {
    const book = utils.book_new()
    utils.book_append_sheet(book, utils.aoa_to_sheet(cells), 'Sheet1')
    return write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  },
  rejects: {
    'an account in Hong Kong dollars': top('卡内账户', '002 活期储蓄存款 港币 现汇'),
    'an account in US dollars': top('卡内账户', '003 活期储蓄存款 美元 现汇'),
    'an unknown currency': top('卡内账户', '001 活期储蓄存款 示例币'),
    'no currency': top('卡内账户', '001 活期储蓄存款'),
    'a time deposit': top('卡内账户', '004 定期储蓄存款 人民币'),
    'an unreadable account number': top('账户账号', '6229****13x7'),
    'an unreadable first day': top('起始日期', '2026-02-31'),
    'no last day': top('截止日期', ''),
    'an unreadable day of the download': top('下载日期', '示例'),
    'a day outside of the period': top('起始日期', '2026-01-10'),
    'money in and out in one row': change(2, '1.00'),
    'no amount at all': change(3, ''),
    'an unreadable time': change(0, '2026-01-02 25:00:00'),
    'a row after the end': [...whole, whole[first]],
  },
} satisfies Sample
