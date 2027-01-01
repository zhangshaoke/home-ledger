// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/cgb_credit at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { currency, day, money } from '../values'

export default tableProvider({
  id: 'cgb-credit-csv', code: 'cgb', bank: '广发银行', product: 'credit', proves: [],
  columns: ['交易日期', '入账日期', '交易摘要', '交易金额', '交易货币', '入账金额', '入账货币'],
  row(cell, _, line) {
    const [, type, text] = /^[（(]([^（()）]+)[）)]\s*(.*)$/.exec(cell('交易摘要')) ?? []
    if (!type) throw new Reject('「交易摘要」没有写明交易类型')
    // The file prints what is owed, so money back is below zero.
    const [charged, settled, cents] = [currency(cell('交易货币')), currency(cell('入账货币')), -money(cell('入账金额'))]
    if (!cents) return '金额为零'
    return {
      line, date: day(cell('交易日期')), postedAt: day(cell('入账日期')), cents, currency: settled, account: '',
      ...(charged !== settled && { original: { currency: charged, cents: -money(cell('交易金额')) } }),
      // A repayment ends with the name of a person, which has no use here.
      text: { type, party: type === '还款' ? text.replace(/-[^-]*$/, '') : text, note: '' },
    }
  },
  identity: ({ postedAt, text }) => [postedAt, text.type, text.party],
  role({ text: { type, party } }) {
    if (/退款|退货/.test(type)) return 'refund'
    if (type === '还款') return 'card-repayment'
    if (/费|利息|违约金/.test(type) && type !== '消费') return 'fee'
    if (type !== '消费') return 'unknown'
    return /^(?:财付通|支付宝|微信支付)/.test(party.normalize('NFKC')) ? 'wallet' : 'purchase'
  },
})
