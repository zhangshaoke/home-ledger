// The names of the columns and the words of the shop come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/mt at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { day, moment, money } from '../values'

/** ¥12.34 */
const yuan = (text: string) => money(text.replace(/^[¥￥]/, ''))
const printedAt = (text: string, label: string) => new RegExp(`${label}[：:]\\s*\\[([^\\]]*)\\]`).exec(text)?.[1].trim()

export default tableProvider({
  id: 'meituan-shop-csv', code: 'meituan', bank: '美团', product: 'shop', proves: ['count'], title: /美团交易账单明细/,
  columns: ['交易创建时间', '交易成功时间', '交易类型', '订单标题', '收/支', '支付方式', '订单金额', '实付金额', '交易单号', '商家单号', '备注'],
  row(cell, _, line) {
    const [type, way, paid] = ['交易类型', '收/支', '支付方式'].map(cell)
    if (!/^(?:支出|收入|不计收支)$/.test(way)) throw new Reject('无法确定是支出还是收入')
    if (type === '支付' && way === '收入' || type === '退款' && way === '支出') throw new Reject('交易类型和收支方向不一致')
    yuan(cell('订单金额'))
    const cents = yuan(cell('实付金额'))
    if (cents < 0) throw new Reject('金额无法读取')
    // A voucher paid for all of it.
    if (!cents) return '实付金额是零'
    if (/^\/?$/.test(cell('交易成功时间'))) return '没有付款成功'
    moment(cell('交易成功时间'))
    return {
      line, ...moment(cell('交易创建时间')), cents: way === '收入' || type === '退款' ? cents : -cents, currency: 'CNY', account: '',
      paid: paid && paid !== '/' ? paid : '未知', order: cell('交易单号'), number: cell('商家单号'), text: { type, party: cell('订单标题') || '美团', note: '' },
    }
  },
  printed({ text }) {
    const [from, to, made] = ['起始时间', '终止时间', '导出时间'].map(label => printedAt(text, label))
    const count = /共[：:]\s*(\d+)\s*笔记录/.exec(text)?.[1]
    return { ...(from && to && { period: { from: day(from), to: day(to) } }), ...(made && { exportedAt: moment(made).date }), ...(count && { count: Number(count) }),
      holder: printedAt(text, '美团用户名') }
  },
  identity: ({ time, order, number, text }) => [time, order, number, text.type, text.party],
  role: ({ text: { type, party } }) => type === '退款' ? 'refund' : type === '支付' ? 'purchase' : type === '还款' && /月付/.test(party) ? 'card-repayment' : 'unknown',
})
