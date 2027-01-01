import { inDays, type Sample, yuan } from '../sample.test-helper'

export const columns = ['交易日期', '记账日期', '交易说明', '交易币种/金额', '入账币种/金额']
type Payment = { day: string; posted: string; text: string; cents: number; currency?: 'CNY' | 'USD'; abroad?: string }
// Every name, number and amount is invented. Money that comes back is above zero.
const payments: Payment[] = [
  { day: '2026-01-03', posted: '2026-01-04', text: '消费 支付宝-示例面包店', cents: -2_580 },
  // The same payment twice.
  { day: '2026-01-03', posted: '2026-01-04', text: '消费 支付宝-示例面包店', cents: -2_580 },
  { day: '2026-01-05', posted: '2026-01-06', text: '退货 支付宝-示例面包店', cents: 2_580 },
  { day: '2026-01-07', posted: '2026-01-08', text: '消费 微信支付（财付通）-示例平台商户', cents: -10_000 },
  { day: '2026-01-09', posted: '2026-01-11', text: '消费 EXAMPLE Charge', cents: -4_985, abroad: 'JPY 1000.00' },
  { day: '2026-01-12', posted: '2026-01-12', text: '信用卡还款 转账还款-测试甲 9001 支付宝-测试甲', cents: 50_000 },
  { day: '2026-01-14', posted: '2026-01-14', text: '刷卡金返还', cents: 188 },
  { day: '2026-01-16', posted: '2026-01-16', text: '分期扣款 示例分期', cents: -12_345 },
  { day: '2026-01-19', posted: '2026-01-20', text: '消费 示例超市有限公司', cents: -30_000 },
  { day: '2026-01-21', posted: '2026-01-21', text: '红包还款', cents: 500 },
  { day: '2026-01-10', posted: '2026-01-11', text: '消费 EXAMPLE STORE', cents: -1_999, currency: 'USD', abroad: 'EUR 18.00' },
  { day: '2026-01-24', posted: '2026-01-26', text: '退货 EXAMPLE STORE', cents: 999, currency: 'USD' },
]

const printed = ({ day, posted, text, cents, currency = 'CNY', abroad }: Payment) => {
  const amount = `${currency} ${yuan(Math.abs(cents))}`
  return [day, posted, text, abroad ?? amount, amount]
}
// A bill has the payments that were booked in its days, whenever they were made.
const booked = (from?: string, to?: string) => inDays(payments.map(payment => ({ payment, day: payment.posted })), from, to).map(({ payment }) => payment)
/** The two tables of the bill, one after the other: what came back, and what was paid. Each has yuan first. */
const tables = (from?: string, to?: string) => [1, -1].map(sign => (['CNY', 'USD'] as const).map(currency =>
  booked(from, to).filter(({ cents, currency: own = 'CNY' }) => cents * sign > 0 && own === currency).map(printed)))
/** The rows as bill-parser writes them, without anything between them. */
export const rows = (from?: string, to?: string) => tables(from, to).flat(2)

const cells = (from = '2026-01-01', to = '2026-01-31') => {
  const [back, paid] = tables(from, to)
  const sum = (rows: string[][]) => rows.reduce((sum, row) => sum + Math.round(Number(row[4].slice(4)) * 100), 0)
  const overview = (name: string, i: number, before: number) => {
    if (!back[i].length && !paid[i].length) return [name, ...Array.from({ length: 6 }, () => ['---', '']).flat().slice(0, -1)]
    const [into, out] = [sum(back[i]), sum(paid[i])]
    return [name, yuan(before - into + out), '', yuan(before), '', yuan(into), '', yuan(out), '', '0.00', '', '0.00']
  }
  const table = ([yuanRows, dollarRows]: string[][][]) => [columns, ...[['人民币账户明细', yuanRows], ['美元账户明细', dollarRows]].flatMap(([name, rows]) =>
    rows.length ? [[name as string], ['主卡 卡号末四位 9876'], ...rows as string[][]] : [])]
  return [
    ['尊敬的测试甲先生您好！'], ['感谢您使用交通银行信用卡，以下是您2026年01月份的信用卡电子账单。'], ['交通银行信用卡', '卡号：', '900000******9876'],
    [`账单周期：${from.replaceAll('-', '/')}-${to.replaceAll('-', '/')}`], ['到期还款日', '2026-02-25', '', ''], ['本期应还款额', '¥ 1000.00', '$---', ''],
    ['', '本期账单应还款额', '=', '上期账单应还款额', '-', '还款/退货/费用返还', '+', '本期本金', '+', '本期费用', '+', '本期利息'],
    overview('人民币账户', 0, 100_000), overview('美元账户', 1, 0), ['', '本期账务明细'],
    ['', '以下是您的还款、退货及费用返还明细'], ...table(back), ['', '以下是您的消费、取现及其他费用明细'], ...table(paid),
    ['感谢您对交通银行信用卡业务的支持。自2023年12月8日起，信用卡最低还款额=5%当期一般消费余额。'], ['', '示例客服热线： 000-000-0000', '', ''],
  ]
}

const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;')
export const mail = (cells: string[][], subject = '交通银行信用卡电子账单') => Buffer.from(`From: "Example" <card@example.invalid>\r\nSubject: =?utf-8?B?${Buffer.from(subject).toString('base64')}?=\r\n` +
  'Content-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: base64\r\n\r\n' +
  Buffer.from(`<html><style>td { color: black }</style><body>${cells.map(row => `<table><tr>${row.map(cell => `<td><span>${escaped(cell)}</span></td>`).join('')}</tr></table>`).join('\n')}</body></html>`).toString('base64') + '\r\n')

const whole = cells()
const change = (from: string | RegExp, to: string) => whole.map(row => row.map(cell => cell.replace(from, to)))

export default {
  file: '信用卡账单.eml', cells, write: cells => mail(cells), amounts: ['入账币种/金额'],
  rejects: {
    'no card number': change(/^900000.+/, '示例'),
    'no period': change(/^账单周期.+/, '示例'),
    'no sums': whole.filter(row => row[0] !== '人民币账户'),
    'sums that do not fit to each other': whole.map(row => row[0] === '人民币账户' ? row.map((cell, i) => i === 3 ? '1000.01' : cell) : row),
    'a table that does not say what it is': change(/^以下是您的消费.+/, '示例文字'),
    'a payment in the table of what came back': change(/^退货 支付宝/, '消费 支付宝'),
    'a currency that does not fit to its account': change('美元账户明细', '人民币账户明细'),
    'rows behind something unknown': change('美元账户明细', '欧元账户明细'),
    'a row without a description': change(/^刷卡金返还$/, ''),
  },
} satisfies Sample
