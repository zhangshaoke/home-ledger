// The names of the columns and the words of the shop come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/jd at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { day, moment, money } from '../values'

const unpaid = /^(?:交易关闭|交易失败|已取消|等待付款)$/
const settled = /^(?:交易成功|退款成功)$/

/** 131.77(已退款89.84): what was paid, and what came back of it. The refund has a row of its own as well. */
function amount(text: string) {
  const [, paid, back, all] = /^([\d.,]+)(?:\(已退款([\d.,]+)\)|(\(已全额退款\)))?$/.exec(text) ?? []
  if (!paid) throw new Reject('金额无法读取')
  const cents = money(paid)
  const refunded = all ? cents : back ? money(back) : 0
  if (refunded > cents) throw new Reject('退款比付款还多')
  return { cents, refunded }
}

export default tableProvider({
  id: 'jd-shop-csv', code: 'jd', bank: '京东', product: 'shop', proves: ['count'], title: /京东账号名/,
  columns: ['交易时间', '商户名称', '交易说明', '金额', '收/付款方式', '交易状态', '收/支', '交易分类', '交易订单号', '商家订单号', '备注'],
  row(cell, _, line) {
    const [status, way, note, paid] = ['交易状态', '收/支', '交易说明', '收/付款方式'].map(cell)
    if (unpaid.test(status)) return '没有付款'
    if (!settled.test(status)) throw new Reject('不认识这种交易状态')
    if (!/^(?:支出|收入|不计收支)$/.test(way)) throw new Reject('无法确定是支出还是收入')
    const { cents, refunded } = amount(cell('金额'))
    if (!cents) return '金额是零'
    const neutral = way === '不计收支'
    // The goods were sent before the payment, which gets a row of its own.
    if (neutral && paid === '先享后付') return '先享后付，还没有付款'
    const refund = status === '退款成功' || /^退款[-—]/.test(note)
    if (refund && way === '支出') throw new Reject('退款不能是支出')
    const repaid = /白条/.test(note) && /还款/.test(note)
    const shop = cell('商户名称')
    return {
      line, ...moment(cell('交易时间')), cents: refund || way === '收入' ? cents : -cents, currency: 'CNY', account: '', paid: paid || '未知',
      order: cell('交易订单号'), number: cell('商家订单号'), ...(refunded && { refunded }),
      // Money that does not count as spent is a purchase that came back whole, a repayment, or something that only the owner knows.
      text: { type: refund ? '退款' : repaid ? '还款' : neutral && refunded < cents ? way : cell('交易分类'), party: shop === '京东平台商户' ? '京东' : shop, note },
    }
  },
  printed({ text }) {
    const [, from, to] = /日期区间[：:]\s*(\S+)\s*至\s*(\S+)/.exec(text) ?? []
    const made = /申请时间[：:]\s*(\S+)/.exec(text)?.[1]
    const count = /共[：:]\s*(\d+)\s*笔记录/.exec(text)?.[1]
    return { ...(from && { period: { from: day(from), to: day(to) } }), ...(made && { exportedAt: day(made) }), ...(count && { count: Number(count) }),
      holder: /京东账号名[：:]\s*(\S+)/.exec(text)?.[1] }
  },
  identity: ({ time, order, number, text }) => [time, order, number, text.note],
  role({ cents, text: { type, note } }) {
    if (type === '退款') return 'refund'
    if (type === '还款') return 'card-repayment'
    if (type === '不计收支') return 'unknown'
    if (cents > 0) return /小金库.*收益/.test(note) ? 'interest' : 'unknown'
    return 'purchase'
  },
})
