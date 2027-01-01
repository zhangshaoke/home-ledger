import { pdf, type Text } from '../../parsers/cmb-debit.test-helper'
import { inDays, type Sample, yuan } from '../sample.test-helper'

export const columns = ['交易日期', '交易时间', '交易摘要', '交易金额', '本次余额', '对手信息', '日 志 号', '交易渠道', '交易附言']
type Payment = { day: string; time?: string; cents: number; type: string; party?: string; number: string; channel?: string; note?: string }
// Every name, number and amount is invented. The oldest payment comes first.
const payments: Payment[] = [
  { day: '2026-01-02', time: '090501', cents: 1_200_000, type: '工资', party: '示例科技有限公司', number: '100000001', channel: '批量', note: '工资' },
  { day: '2026-01-03', time: '121314', cents: -2_350, type: '财付通', party: '微信支付示例面包店', number: '100000002', channel: '电子商务', note: 'UA0000000000000001微信支付-示例面包店' },
  // The same payment twice, in the same second.
  { day: '2026-01-03', time: '121314', cents: -2_350, type: '财付通', party: '微信支付示例面包店', number: '100000003', channel: '电子商务', note: 'UA0000000000000002微信支付-示例面包店' },
  { day: '2026-01-05', time: '183000', cents: -12_800, type: '支付宝', party: '示例超市', number: 'S10000004', channel: '电子商务', note: '支付宝-示例超市' },
  { day: '2026-01-07', time: '101010', cents: -6_600, type: '消费', party: '示例书店', number: '100000005' },
  { day: '2026-01-08', time: '080000', cents: -350_000, type: '转支', party: '测试甲', number: '100000006', channel: '掌上银行', note: '转账' },
  { day: '2026-01-09', time: '080100', cents: -50_000, type: '转支', party: '测试乙', number: '100000007', channel: '掌上银行', note: '示例附言' },
  { day: '2026-01-12', time: '140000', cents: 12_800, type: '退款', party: '示例超市', number: '100000008', channel: '电子商务', note: '支付宝-示例超市' },
  // The bank prints no time for what it books by itself, and for the loan only the number of its account.
  { day: '2026-01-15', cents: -410_123, type: '正常还款', party: '20000000000001234', number: '100000009' },
  { day: '2026-01-20', time: '125257', cents: -195_325, type: '转支', party: '示例住房公积金管理中心分理处', number: '100000010', note: '摘要' },
  { day: '2026-01-21', cents: 367, type: '结息', party: '--', number: '0000000000', note: '个人活期结息' },
  { day: '2026-01-21', cents: 0, type: '利息税', party: '--', number: '0000000000', note: '个人活期结息' },
  { day: '2026-01-25', time: '200000', cents: 30_000, type: '转存', party: '测试乙', number: '100000011', channel: '超级网银', note: '转账' },
  { day: '2026-01-28', time: '090000', cents: -230_000, type: '转支', party: '示例银行', number: '100000012', channel: '掌上银行', note: '信用卡还款' },
]

/** The rows as both formats print them. */
export const rows = (from?: string, to?: string) => {
  let balance = 1_000_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  return inDays(booked, from, to).map(({ day, time = '', cents, type, party = '', number, channel = '', note = '', balance }) =>
    [day.replaceAll('-', ''), time, type, (cents < 0 ? '' : '+') + yuan(cents), yuan(balance), party, number, channel, note])
}

const places = [47, 93, 135, 176, 218, 259, 317, 358, 400]
const heads = (from = '2026-01-01', to = '2026-01-31') => [
  ['户名：测试甲', '账户：9000000000000009876'], ['币种：人民币', '钞汇标识：本币'],
  [`起止日期：${from.replaceAll('-', '')}-${to.replaceAll('-', '')}`, '电子流水号：00000000000000000001'],
]
const cells = (from?: string, to?: string) => [...heads(from, to), columns, ...rows(from, to)]
const perPage = 8

export function draw(cells: string[][], options: { title?: string; radicals?: boolean } = {}) {
  const [title, radicals] = [options.title ?? '中国农业银行账户活期交易明细清单', options.radicals]
  const at = cells.findIndex(row => row.includes('交易日期') || row.includes('本次余额'))
  const [top, names, body] = [cells.slice(0, at), cells[at], cells.slice(at + 1)]
  const pages = Array.from({ length: Math.max(1, Math.ceil(body.length / perPage)) }, (_, page): Text[] => {
    const head = page ? 802 : 721
    const part = body.slice(page * perPage, (page + 1) * perPage)
    const drawn = part.flatMap((row, i) => row.flatMap((text, column): Text[] => {
      const y = head - 17 - i * 24
      // A name of more than eight characters goes on below, and both lines stand around the line of the row.
      const cut = column === 5 && text.length > 8 && /\p{Script=Han}$/u.test(text) ? [text.slice(0, 8), text.slice(8)] : [text]
      return cut.flatMap((text, line): Text[] => text ? [[places[column], cut.length > 1 ? y + 4 - line * 8 : y, text]] : [])
    }))
    return [
      ...page ? [] : [[220, 784, title] as Text, ...top.flatMap((row, i) => row.map((text, column): Text => [column ? 400 : 46, 770 - i * 14, text]))],
      ...drawn,
      // The bank draws the names of the columns at the end of a page, and its note twice.
      [46, 151, '该交易明细因不可预测的非人控技术原因可能导致数据缺失，明细内容仅供参考。'], [46.3, 151, '该交易明细因不可预测的非人控技术原因可能导致数据缺失，明细内容仅供参考。'],
      ...names.flatMap((text, column): Text[] => text ? [[places[column] ?? 480, head, text]] : []),
    ]
  })
  const forms: Record<string, string> = { 户: '⼾', 民: '⺠', 日: '⽇', 金: '⾦', 手: '⼿' }
  return radicals ? pages.map(texts => texts.map(([x, y, text]): Text => [x, y, text.replace(/[户民日金手]/g, c => forms[c])])) : pages
}

const whole = cells()
const change = (from: string | RegExp, to: string) => whole.map(row => row.map(cell => cell.replace(from, to)))

export default {
  file: '交易明细.pdf', cells, write: cells => pdf(draw(cells)), amounts: ['交易金额', '本次余额'],
  rejects: {
    'an account in another currency': change('人民币', '美元'),
    'an unknown currency': change('人民币', '示例币'),
    'no account number': change(/账户：\d+/, '账户：'),
    'no period': change(/起止日期：.+/, '起止日期：'),
    'a day after the period': change(/-20260131$/, '-20260120'),
    'an amount without a sign': change(/^\+12000\.00$/, '12000.00'),
    'a time that does not exist': change(/^121314$/, '251314'),
  },
} satisfies Sample
