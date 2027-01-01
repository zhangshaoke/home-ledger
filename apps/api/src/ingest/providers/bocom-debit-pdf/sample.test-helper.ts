import type { Text } from '../../parsers/cmb-debit.test-helper'
import { wide } from '../boc-debit-pdf/sample.test-helper'
import { inDays, type Sample, yuan } from '../sample.test-helper'

export const columns = ['序号', '交易日期', '交易时间', '交易类型', '借贷', '交易金额', '余额', '对方账号', '对方户名', '交易地点', '摘要']
type Payment = { day: string; time: string; cents: number; type: string; account?: string; party?: string; place?: string; text?: string }
// Every name, number and amount is invented. The oldest payment comes first.
const payments: Payment[] = [
  { day: '2026-01-02', time: '09:00:01', cents: 800_000, type: '代发工资', account: '900000000000000000001', party: '示例科技有限公司', place: '批处理', text: '工资' },
  { day: '2026-01-03', time: '12:30:05', cents: -2_580, type: '网上支付', account: '900000000000002', party: '支付宝（中国）网络技术有限公司', place: '网络支付', text: '网上支付 示例面包店 交易流水号 9000000000000000000000000001' },
  // The same payment twice, in the same second.
  { day: '2026-01-03', time: '12:30:05', cents: -2_580, type: '网上支付', account: '900000000000002', party: '支付宝（中国）网络技术有限公司', place: '网络支付', text: '网上支付 示例面包店 交易流水号 9000000000000000000000000001' },
  { day: '2026-01-05', time: '10:29:34', cents: -50_000, type: '信用卡转账还款', account: '9000000000000003', party: '测试甲', place: '其他' },
  { day: '2026-01-07', time: '18:00:00', cents: -6_575, type: '异地跨行消费', account: '900000000000000004', party: '示例商场', place: '示例商场' },
  { day: '2026-01-09', time: '08:10:00', cents: 2_580, type: '网上支付退货', account: '900000000000002', party: '支付宝（中国）网络技术有限公司', place: '网络支付', text: '退货' },
  { day: '2026-01-12', time: '11:46:44', cents: 10_000, type: '其他交易', account: '9000000000001234', party: '测试甲', place: '网络支付', text: '银联入账(测试甲/其它)转账' },
  { day: '2026-01-15', time: '20:00:00', cents: -260_000, type: '手机银行转账', account: '9000000000000005', party: '测试乙', place: '手机银行', text: '示例附言' },
  { day: '2026-01-19', time: '11:30:54', cents: -10_079, type: '网上支付', account: '90000000000006', party: '示例基金销售有限公司', place: '示例科技有限公司', text: '网上支付 基金理财产品申购 订单编号90000000000000000000000000002' },
  { day: '2026-01-21', time: '04:25:57', cents: 367, type: '存款利息', account: '900000000000000000000007', party: '应付个人活期储蓄存款利息', place: '批处理' },
  { day: '2026-01-26', time: '03:00:00', cents: -200, type: '短信服务费', place: '批处理' },
]

/** The rows as both formats print them, numbered from 1. */
export const rows = (from?: string, to?: string) => {
  let balance = 500_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  return inDays(booked, from, to).map(({ day, time, cents, balance, type, account = '', party = '', place = '', text = '' }, i) =>
    [String(i + 1), day, time, type, cents < 0 ? '借 Dr' : '贷 Cr', yuan(Math.abs(cents)).replace(/\B(?=(?:\d{3})+\.)/g, ','), yuan(balance), account, party, place, text])
}

const sum = (rows: string[][], way: string) => rows.filter(row => row[4] === way).reduce((sum, row) => sum + Math.round(Number(row[5].replaceAll(',', '')) * 100), 0)
const cells = (from = '2026-01-01', to = '2026-01-31') => {
  const all = rows(from, to)
  return [
    ['账号/卡号Account/Card No:', '9000000000000009876', '户名Account Name:', '测试甲'], ['查询起日Query Starting Date:', from, '查询止日Query Ending Date:', to],
    ['查询时间Query Time:', '2026年02月03日', '09:08:07', '查询柜员Search Teller:', 'EEA0000', '币种Currency:', '人民币 CNY'],
    // These two stand below the last row of the file.
    ['借方发生额汇总', yuan(sum(all, '借 Dr'))], ['贷方发生额汇总', yuan(sum(all, '贷 Cr'))], columns, ...all,
  ]
}

const english: [x: number, y: number, text: string][] = [[47, 18.7, 'Serial'], [53, 9.6, 'Num'], [75, 9.1, 'Trans Date'], [120, 9.1, 'Trans Time'], [165, 9.1, 'Trading Type'], [220, 9.1, 'Dc Flg'],
  [258, 9.1, 'Trans Amt'], [337, 9.1, 'Balance'], [411, 18.7, 'Payment Receipt'], [411, 9.6, 'Account'], [496, 18.7, 'Payment Receipt'], [496, 9.6, 'Account Name'], [583, 9.1, 'Trading Place'], [667, 9.1, 'Abstract']]
const nameAt = [51, 75, 120, 165, 220, 258, 337, 411, 496, 583, 667, 740]
const cellAt = [56.5, 75, 120, 165, 220, 253, 332, 412, 497, 581, 667]
const widths = [20, 45, 45, 49, 30, 70, 70, 80, 80, 80, 80]
const topAt = [[43, 153, 392, 474], [43, 165, 392, 506], [43, 126, 190, 285, 381, 578, 638]]
const size = (text: string) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 3.5 : 7), 0)
function wrap(text: string, width: number) {
  const lines = ['']
  for (const c of text) {
    if (size(lines[lines.length - 1] + c) > width) lines.push('')
    lines[lines.length - 1] += c
  }
  return lines.map(line => line.trim())
}

export function draw(cells: string[][], options: { title?: string; perPage?: number; noEnd?: boolean } = {}) {
  const perPage = options.perPage ?? 6
  const at = cells.findIndex(row => row.includes('交易金额') || row.includes('余额'))
  const [head, names, body] = [cells.slice(0, at), cells[at], cells.slice(at + 1)]
  const count = Math.max(1, Math.ceil(body.length / perPage))
  return Array.from({ length: count }, (_, page): Text[] => {
    let y = 418 - 10
    const lines = body.slice(page * perPage, (page + 1) * perPage).flatMap(row => {
      const wrapped = row.map((text, column) => wrap(text, widths[column]))
      const height = Math.max(...wrapped.map(lines => lines.length)) * 9 + 9
      y -= height
      // A cell with several lines stands around the line of the row.
      return wrapped.flatMap((lines, column) => lines.flatMap((text, k): Text[] => text ? [[cellAt[column], y + height / 2 + (lines.length - 1) * 4.6 - k * 9.2, text]] : []))
    })
    return [
      [495.5, 37, String(count)], [469.5, 37, String(page + 1)], [453, 37, '第'], [485, 37, '/'], [511.5, 37, '页'],
      [357, 568, options.title ?? '交通银行个人客户交易清单'], [342, 553, 'Bocom Personal Account Details'],
      [43, 504.6, '部门Department:'], [108, 504.6, '90000000000'], [43, 454.6, '证件种类 ID Type:'], [125, 454.6, '示例证件'],
      ...head.slice(0, 3).flatMap((row, i) => row.map((text, column): Text => [topAt[i][column], 492.6 - i * 14, text])),
      ...names.flatMap((text, column): Text[] => text ? [[nameAt[column], [0, 7, 8].includes(column) ? 413.4 : 418, text]] : []),
      ...english.map(([x, above, text]): Text => [x, ([47, 53, 411, 496].includes(x) ? 413.4 : 418) + above, text]),
      ...lines,
      ...page === count - 1 && !options.noEnd ? [[412, y - 20, '打印完毕'] as Text, ...head.slice(3).flatMap(([name, sum], i): Text[] =>
        [[210, y - 50 - i * 25, sum], [80, y - 50 - i * 25, name], [192, y - 50 - i * 25, ':'], [80, y - 61 - i * 25, `(Total amount of ${i ? 'credit' : 'debit'} incurred)`]])] : [],
      [74, y - 8, '* '.repeat(90).trim()],
    ]
  })
}

const whole = cells()
const change = (from: string | RegExp, to: string) => whole.map(row => row.map(cell => cell.replace(from, to)))

export default {
  file: '交易清单.pdf', cells, write: cells => wide(draw(cells)), amounts: ['交易金额', '余额'],
  rejects: {
    'an account in US dollars': change('人民币 CNY', '美元 USD'),
    'an unknown currency': change('人民币 CNY', '示例币 XXX'),
    'no card number': change(/^9000000000000009876$/, ''),
    'no period': change(/^查询止日.+/, '示例文字'),
    'another sum': whole.map((row, i) => i === 4 ? [row[0], '0.01'] : row),
    'a row that is neither paid nor received': whole.map((row, i) => i === 8 ? row.map(cell => cell.replace('借 Dr', '示例')) : row),
    'an amount with a sign': whole.map((row, i) => i === 8 ? row.map((cell, k) => k === 5 ? `-${cell}` : cell) : row),
    'numbers that do not follow': whole.map((row, i) => i === 8 ? ['9', ...row.slice(1)] : row),
  },
} satisfies Sample
