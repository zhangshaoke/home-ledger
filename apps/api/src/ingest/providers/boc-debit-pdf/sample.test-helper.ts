import { pdf, type Text } from '../../parsers/cmb-debit.test-helper'
import { inDays, type Sample, yuan } from '../sample.test-helper'

export const columns = ['记账日期', '记账时间', '币别', '金额', '余额', '交易名称', '渠道', '网点名称', '附言', '对方账户名', '对方卡号/账号', '对方开户行']
const [none, short] = ['-'.repeat(19), '-'.repeat(10)]
type Payment = { day: string; time: string; cents: number; type: string; channel: string; branch?: string; note?: string; party?: string; account?: string; bank?: string }
// Every name, number and amount is invented. The oldest payment comes first.
const payments: Payment[] = [
  { day: '2026-01-02', time: '09:00:01', cents: 800_000, type: '代发薪', channel: '银企对接', note: '工资', party: '示例科技有限公司', account: '9000******0001', bank: '示例银行' },
  { day: '2026-01-03', time: '12:30:05', cents: -2_580, type: '网上快捷支付', channel: '银企对接', note: '支付宝-示例面包店', party: '支付宝-示例面包店', account: 'Z000******000N' },
  // The same payment twice, in the same second.
  { day: '2026-01-03', time: '12:30:05', cents: -2_580, type: '网上快捷支付', channel: '银企对接', note: '支付宝-示例面包店', party: '支付宝-示例面包店', account: 'Z000******000N' },
  { day: '2026-01-05', time: '18:00:00', cents: -6_575, type: '无卡支付', channel: '卡组织线上/无卡交易', party: '测试甲', account: '9000******0002' },
  { day: '2026-01-07', time: '08:10:00', cents: 2_580, type: '网上快捷退款', channel: '银企对接', note: '支付宝-示例面包店', party: '支付宝-示例面包店', account: '9000******0003' },
  { day: '2026-01-09', time: '10:00:00', cents: -260_000, type: '跨行转账', channel: '手机银行', note: `${none} 示例附言`, party: '测试乙', account: '9000******0004', bank: '示例银行' },
  { day: '2026-01-12', time: '11:22:33', cents: -50_000, type: '网上快捷支付', channel: '银企对接', note: '财付通-微信支付-示例商户', party: '财付通-微信支付-示例商户', account: 'Z000******000N' },
  { day: '2026-01-15', time: '20:00:00', cents: 30_000, type: '网上快捷提现', channel: '银企对接', note: '支付宝-测试甲-支付宝余额提现', party: '支付宝-测试甲', account: '9000******0005', bank: '支付宝' },
  { day: '2026-01-18', time: '00:30:00', cents: -200, type: '短信服务费', channel: '其他', branch: '示例支行', note: '短信费' },
  { day: '2026-01-21', time: '03:00:00', cents: 367, type: '结息', channel: '其他', branch: '示例支行' },
  { day: '2026-01-23', time: '15:00:00', cents: -100_000, type: '转账支出', channel: '手机银行', party: '测试甲', account: '9000******1234', bank: '示例银行' },
  { day: '2026-01-26', time: '16:00:00', cents: -1_999, type: '消费', channel: 'POS', note: '示例商场', party: '示例商场有限公司', account: '900000000000006' },
  { day: '2026-01-27', time: '09:30:00', cents: -50_000, type: '信用卡还款', channel: '手机银行', party: '测试甲', account: '9000******0008' },
  { day: '2026-01-28', time: '16:30:00', cents: -150_000, type: '贷款还款', channel: '其他', party: '示例贷款专户', account: '9000******0007' },
]

/** The rows as both formats print them, the newest first. */
export const rows = (from?: string, to?: string) => {
  let balance = 500_000
  const booked = payments.map(payment => ({ ...payment, balance: balance += payment.cents }))
  const printed = (cents: number) => yuan(cents).replace(/\B(?=(?:\d{3})+\.)/g, ',')
  return inDays(booked, from, to).reverse().map(({ day, time, cents, balance, type, channel, branch = none, note = short, party = none, account = none, bank = none }) =>
    [day, time, '人民币', printed(cents), printed(balance), type, channel, branch, note, party, account, bank])
}

const perPage = 8
/** Every page repeats its head, with the sums and the number of its own rows. */
const head = (rows: string[][], page: number, pages: number, [from, to]: string[]) => {
  const sum = (sign: number) => rows.map(row => Math.round(Number(row[3].replaceAll(',', '')) * 100)).filter(cents => cents * sign > 0).reduce((sum, cents) => sum + Math.abs(cents), 0)
  return [
    [`交易区间： ${from}`, `至 ${to}`, '客户姓名： 测试甲', '打印时间： 2026/02/03 09:08:07', '页数:', String(page), `/ ${pages}`],
    ['借记卡号： 9000******9876', '借方发生数：', yuan(sum(-1)), `贷方发生数： ${yuan(sum(1))}`, '行数:', String(rows.length)],
    ['账号： 9000******0009', '按收支筛选：', '全部', '按币种筛选： 全部'],
  ]
}
const places = [[32, 134, 204, 366, 573, 607, 618], [32, 204, 266, 366, 573, 605], [32, 204, 266, 366]]
const middles = [64, 126.5, 182.5, 241.5, 305.5, 365.5, 419, 481, 554.5, 628.5, 701, 778.5]
const size = (text: string) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 3.5 : 7), 0)

/** The cells are only the first head and all rows, so the sums and the numbers of the further pages are made while drawing. */
const cells = (from = '2026-01-01', to = '2026-01-31') => {
  const all = rows(from, to)
  return [...head(all.slice(0, perPage), 1, Math.max(1, Math.ceil(all.length / perPage)), [from, to]), columns, ...all]
}

export function draw(cells: string[][], options: { title?: string; change?: (head: string[][], page: number) => string[][] } = {}) {
  const at = cells.findIndex(row => row.includes('金额') || row.includes('余额'))
  const [top, names, body] = [cells.slice(0, at), cells[at], cells.slice(at + 1)]
  const whole = rows(top[0][0].slice(-10), top[0][1].slice(-10))
  const count = Math.max(1, Math.ceil(body.length / perPage))
  return Array.from({ length: count }, (_, page): Text[] => {
    // What the head says belongs to the sound file, so that a row that was taken out or changed does not fit to it.
    const own = page ? head(whole.slice(page * perPage, (page + 1) * perPage), page + 1, Math.ceil(whole.length / perPage), [top[0][0].slice(-10), top[0][1].slice(-10)]) : top
    const shown = options.change?.(own, page) ?? own
    const centred = (text: string, column: number, y: number): Text[] => text ? [[(middles[column] ?? 830) - size(text) / 2, y, text]] : []
    return [
      [283.5, 543, options.title ?? '中国银行交易流水明细清单'],
      ...shown.flatMap((row, i) => row.map((text, column): Text => [places[i][column], 508.5 - i * 16.5, text])),
      ...names.flatMap((text, column) => centred(text, column, 454.5)),
      ...body.slice(page * perPage, (page + 1) * perPage).flatMap((row, i) => row.flatMap((text, column) => {
        const y = 441 - i * 28
        // 金额 and 余额 end at the same place. A text that is too long goes on below.
        if (column === 3 || column === 4) return text ? [[(column === 3 ? 269 : 335) - size(text), y, text] as Text] : []
        const width = [7, 8, 9, 11].includes(column) ? 73 : 50
        const lines = text.split(' ').flatMap(part => part.match(new RegExp(`.{1,${Math.floor(width / (size(part) / part.length))}}`, 'gu')) ?? [])
        return lines.flatMap((line, k) => centred(line, column, y - k * 7.9))
      })),
      [20, 32.6, '温馨提示: 1.记账日期/时间为系统进行记账处理的日期/时间,可能与实际交易提交时间存在差异。'],
      [366, 9.7, `第 ${page + 1} 页/共`], [418, 9.7, `${count} 页`],
      ...page === count - 1 ? [[308.5, 441 - perPage * 28, `${'-'.repeat(20)}END${'-'.repeat(20)}`] as Text] : [],
    ]
  })
}

/** pdf() with the pages turned: this statement is wider than high. */
export const wide = (...given: Parameters<typeof pdf>) => Buffer.from(pdf(...given).toString('latin1').replaceAll('[0 0 595 842]', '[0 0 842 595]'), 'latin1')
const whole = cells()
const change = (from: string | RegExp, to: string) => whole.map(row => row.map(cell => cell.replace(from, to)))

export default {
  file: '交易流水明细.pdf', cells, write: cells => wide(draw(cells)), amounts: ['金额', '余额'],
  rejects: {
    'an account in US dollars': change(/^人民币$/, '美元'),
    'two currencies': whole.map((row, i) => i === 6 ? row.map(cell => cell.replace(/^人民币$/, '美元')) : row),
    'an unknown currency': change(/^人民币$/, '示例币'),
    'only the payments of one direction': change(/^全部$/, '支出'),
    'no card number': change(/借记卡号： .+/, '借记卡号： '),
    'another number of rows': whole.map((row, i) => i === 1 ? [...row.slice(0, 5), '7'] : row),
    'another sum': change(/贷方发生数： .+/, '贷方发生数： 0.01'),
    'a page that is missing': change(/^\/ 2$/, '/ 3'),
    'a time that does not exist': change(/^03:00:00$/, '25:00:00'),
  },
} satisfies Sample
