import { pdf, type Text } from '../../parsers/cmb-debit.test-helper'
import { inDays, type Sample, yuan } from '../sample.test-helper'

// The PDF has one table for each currency and prints no column for it. bill-parser adds the last one.
export const columns = ['交易日', '银行记账日', '卡号后四位', '交易描述', '存入', '支出', '币种']
type Payment = { day: string; posted: string; text: string; cents: number; currency?: string; card?: string }
// Every name, number and amount is invented. Money that comes back is above zero.
const payments: Payment[] = [
  { day: '2026-01-04', posted: '2026-01-05', text: '财付通-示例咖啡店CHN', cents: -2_800 },
  // The same payment twice.
  { day: '2026-01-04', posted: '2026-01-05', text: '财付通-示例咖啡店CHN', cents: -2_800 },
  { day: '2026-01-06', posted: '2026-01-07', text: '支付宝-示例网络技术服务有限公司CHN', cents: -123_456 },
  { day: '2026-01-08', posted: '2026-01-09', text: '支付宝-示例网络技术服务有限公司CHN', cents: 23_456 },
  { day: '2026-01-10', posted: '2026-01-10', text: '存款利息', cents: 1, card: '' },
  // A repayment from another bank prints only the name of the payer.
  { day: '2026-01-12', posted: '2026-01-12', text: '测试甲', cents: 50_000 },
  { day: '2026-01-14', posted: '2026-01-14', text: '还款成功 , 谢谢 !', cents: 30_000 },
  { day: '2026-01-17', posted: '2026-01-18', text: '示例加油站CHN', cents: -30_000 },
  { day: '2026-01-19', posted: '2026-01-19', text: '减免本年度年费', cents: 0 },
  { day: '2026-01-20', posted: '2026-01-20', text: '笔笔返现金奖励', cents: 188 },
  { day: '2026-01-23', posted: '2026-01-23', text: '分期手续费', cents: -1_200 },
  { day: '2026-01-09', posted: '2026-01-11', text: 'EXAMPLE*GAMESJPN', cents: -664, currency: 'USD' },
  { day: '2026-01-16', posted: '2026-01-17', text: 'EXAMPLE*GAMESJPN', cents: 664, currency: 'USD' },
  { day: '2026-01-21', posted: '2026-01-23', text: 'EXAMPLE SHOPUSA', cents: -1_999, currency: 'USD' },
]

/** The rows as both formats print them. */
export const rows = (from?: string, to?: string) => inDays(payments, from, to).map(({ day, posted, text, cents, currency = 'CNY', card = '9876' }) =>
  [day, posted, card, text, cents > 0 ? yuan(cents) : '', cents < 0 ? yuan(-cents) : '', currency])

const labels: Record<string, string> = { CNY: '人民币/RMB', USD: '外币/USD' }
/** What was owed before, paid, received and is owed now. */
const overview = (rows: string[][]) => Object.entries(labels).map(([code, label]) => {
  const sum = (column: number) => rows.filter(row => row[6] === code).reduce((sum, row) => sum + Math.round(Number(row[column]) * 100), 0)
  const [before, into, out] = [code === 'CNY' ? 100_000 : 0, sum(4), sum(5)]
  const owed = (cents: number) => cents ? `${cents > 0 ? '欠款/DEBT' : '存款/DEPOSIT'} ${yuan(Math.abs(cents))}` : '0.00'
  return [label, owed(before), yuan(out), yuan(into), owed(before + out - into), '0.00']
})
const bill = (all: string[][]) =>
  [['中国银行信用卡账单(2026年01月)'], ['示例白金卡(卡号：9876)'], ...overview(all), columns, ...all]
const cells = (from?: string, to?: string) => bill(rows(from, to))
/** The same bill of a card that has only the account in yuan. */
export const yuanCells = (from?: string, to?: string) => bill(rows(from, to).filter(row => row[6] === 'CNY'))

const middles = [64.3, 157.6, 251, 344.3, 437.6, 531, 575]
const size = (text: string) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 3.5 : 7), 0)
const english: [column: number, lower: number, text: string][] = [[0, 13, 'Transcation Date'], [1, 13, 'Posting Date'], [2, 2.7, 'Last Four'], [2, 17, 'Digits'], [2, 31, 'of Card Number'],
  [3, 13, 'Description'], [4, 13, 'Deposit'], [5, 13, 'Expenditure']]

/**
 * The bill of every month. reissued is the one that can be ordered again later: its days have no year, and the sums of each account
 * stand below the title of its table.
 */
export function draw(cells: string[][], options: { reissued?: boolean; titles?: Record<string, string>; rowsOnPage?: number } = {}) {
  const at = cells.findIndex(row => row.includes('支出') || row.includes('存入'))
  const [[[title], ...head], names, body] = [cells.slice(0, at), cells[at], cells.slice(at + 1)]
  const sums = head.filter(row => row.length > 1)
  const pages: Text[][] = [[]]
  let y = 742
  const centred = (middle: number, text: string, lower = 0) => { if (text) pages[pages.length - 1].push([middle - size(text) / 2, y - lower, text]) }
  const room = (height: number) => {
    if (y - height > 40) return
    pages.push([])
    y = 730
  }
  centred(297, title)
  y -= 22
  centred(297, 'BOC Credit Card Billing Statement(2026-01)')
  y -= 110
  pages[0].push([17.6, y, '账单信息总览/Account Summary'])
  y -= 36
  for (const [x, label, value] of [[87, '到期还款日', '2026-02-17'], [227, '账单日', '2026-01-28'], [367, '本期人民币欠款总计', '1,000.00'], [507, '本期外币欠款总计', 'USD 1.00']] as const) {
    centred(x, label)
    centred(x, value, 38)
  }
  y -= 120
  const sumPlaces = [64, 157, 251, 344, 437, 531]
  const overview = (rows: string[][], first: string[]) => {
    for (const [i, label] of [...first, '上期存款/欠款余额', '本期支出金额', '本期存入金额', '本期存款/欠款余额', '最低还款额'].entries()) centred(sumPlaces[i + 1 - first.length], label)
    for (const row of rows) {
      y -= 50
      room(0)
      row.forEach((text, i) => centred(sumPlaces[i], text))
    }
  }
  if (!options.reissued) {
    for (const [name] of head.filter(row => row.length === 1)) pages[0].push([17.6, y, name])
    y -= 58
    overview(sums, ['账号类型'])
    y -= 41
    pages[pages.length - 1].push([17.6, y, '参考汇率:'], [68.9, y, '0.0000(仅供购汇还款时参考,实际汇率以还款日牌价为准)'])
  }
  for (const [code, name] of Object.entries({ CNY: options.reissued ? '人民币账户' : '人民币', USD: options.reissued ? '美元账户' : '(USD)外币' })) {
    const part = body.filter(row => (row[6] ?? 'CNY') === code || code === 'CNY' && !(row[6] in labels))
    if (!part.length && code !== 'CNY') continue
    y -= 39
    room(160)
    pages[pages.length - 1].push([17.6, y, `${options.titles?.[code] ?? name}交易明细/${code === 'CNY' ? 'RMB' : code} Transaction Detailed List`])
    y -= 50
    if (options.reissued) {
      // 欠款931.61, without the English word, and no name of the account.
      overview(sums.filter(([label]) => label === labels[code]).map(([, ...sums]) => sums.map(text => text.replace(/^(..)\/[A-Z]+ /, '$1').replace(/^0\.00$/, '存款0.00'))).map(row => row.map((text, i) => i === 0 || i === 3 ? text : text.replace('存款', ''))), [])
      y -= 60
    }
    for (const [column, name] of [...names.slice(0, 6), ...names.slice(7)].entries()) centred(middles[column], name, column === 2 ? -11.5 : 0)
    for (const [column, lower, word] of english) centred(middles[column], word, lower)
    y -= 72
    for (const [i, row] of part.entries()) {
      if (i && i % (options.rowsOnPage ?? 99) === 0) y = 0
      room(0)
      row.slice(0, 6).forEach((text, column) => {
        if (column < 2 && options.reissued) text = text.slice(5).replace('-', '/')
        // A long name stands around the line of its row.
        if (column === 3 && size(text) > 88) [text.slice(0, 12), text.slice(12)].forEach((text, line) => centred(middles[column], text, line ? 3.3 : -9.7))
        else centred(middles[column], text)
      })
      y -= 28
    }
  }
  y -= 20
  room(60)
  pages[pages.length - 1].push([17.6, y, '积分奖励计划/Loyalty Plan'], [49.6, y - 40, '序号'], [113.6, y - 31, '上月积分余额'], [515, y - 40, '2026-02-09'])
  return pages.map((texts, i): Text[] => [[272, 5, `第 ${i + 1} 页/共`], [322, 5, `${pages.length} 页`], ...texts])
}

const whole = cells()
const change = (from: string | RegExp, to: string) => whole.map(row => row.map(cell => cell.replace(from, to)))

export default {
  file: '信用卡账单.pdf', cells, write: cells => pdf(draw(cells)), amounts: ['存入', '支出'],
  rejects: {
    'no sums': whole.filter(row => !/^(?:人民币|外币)\//.test(row[0])),
    'no sums in yuan': whole.filter(row => !row[0].startsWith('人民币/')),
    'sums that do not fit to each other': change(/^欠款\/DEBT 1000\.00$/, '欠款/DEBT 1000.01'),
    'another currency in the sums': change(/^外币\/USD$/, '外币/EUR'),
    'a card number that is cut': change(/^9876$/, '76'),
    'both paid and received': whole.map((row, i) => i === 5 ? row.map((cell, k) => k === 4 ? '1.00' : cell) : row),
    'neither paid nor received': whole.map((row, i) => i === 5 ? row.map((cell, k) => k === 5 ? '' : cell) : row),
  },
} satisfies Sample
