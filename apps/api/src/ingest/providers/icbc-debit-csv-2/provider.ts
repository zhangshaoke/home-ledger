// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/icbc at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { currency, day, inOut, lastFour, money } from '../values'

const paymentCompany = /^(?:深圳市)?财付通|^支付宝|^微信支付/
/** The place of a payment made at the bank itself. It is no shop. */
const channel = /^(?:手机银行|网上银行|个人网银|自助终端|柜面|支付宝|财付通)?$/

export default tableProvider({
  id: 'icbc-debit-csv-2', code: 'icbc', bank: '工商银行', product: 'debit', proves: ['balance', 'totals'],
  title: /子账户类别[:：]\s*活期/,
  columns: ['交易日期', '摘要', '交易详情', '交易场所', '交易国家或地区简称', '钞/汇', '交易金额(收入)', '交易金额(支出)', '交易币种',
    '记账金额(收入)', '记账金额(支出)', '记账币种', '余额', '对方户名', '对方账户'],
  row(cell, top, line) {
    const number = top.rows.flat().find(text => /^卡号[:：]/.test(text))
    if (!number) throw new Reject('账单没有印卡号')
    const [place, name] = [cell('交易场所'), cell('对方户名')]
    const shop = paymentCompany.test(name) && !channel.test(place)
    const abroad = cell('交易币种')
    const booked = currency(cell('记账币种'))
    // A dash stands for the same currency as the booked one.
    const charged = /^-?$/.test(abroad) ? booked : currency(abroad)
    return {
      line, date: day(cell('交易日期')), cents: inOut(cell('记账金额(收入)'), cell('记账金额(支出)')), currency: booked,
      account: lastFour(number), balance: money(cell('余额')),
      ...(charged !== booked && { original: { currency: charged, cents: inOut(cell('交易金额(收入)'), cell('交易金额(支出)')) } }),
      text: { type: cell('摘要'), party: shop ? place : name || place, note: [cell('交易详情'), shop ? name : name && place].filter(Boolean).join(' ') },
    }
  },
  footer(cell, cells) {
    const printed = /^(.+)合计$/.exec(cells[0])
    return printed ? { currency: currency(printed[1]), in: money(cell('记账金额(收入)') || '0'), out: money(cell('记账金额(支出)') || '0') } : false
  },
  // The first format prints neither the details nor the other account.
  identity: ({ balance, text }) => [balance, text.type],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`
    if (/基金.*(?:赎回|申购)|理财/.test(type)) return 'investment'
    if (/退款|退货/.test(type)) return 'refund'
    if (/还款/.test(type)) return 'card-repayment'
    if (/还款/.test(all)) return 'other-repayment'
    if (/财付通|支付宝|微信支付/.test(all)) return 'wallet'
    if (type === '工资') return 'salary'
    if (/^(?:利息|结息)$/.test(type)) return 'interest'
    if (/返现/.test(type)) return 'reward'
    if (/汇款|汇入|网转/.test(type)) return 'person'
    return /消费/.test(type) && cents < 0 ? 'purchase' : 'unknown'
  },
})
