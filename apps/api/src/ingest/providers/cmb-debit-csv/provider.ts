// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/cmb at 97a4f65. The code is new.
import { tableProvider } from '../table'
import { currency, day, money } from '../values'

export default tableProvider({
  id: 'cmb-debit-csv', code: 'cmb', bank: '招商银行', product: 'debit', proves: ['balance'],
  columns: ['记账日期', '货币', '交易金额', '联机余额', '交易摘要'],
  // The owner chooses these two in the download.
  optional: ['对手信息', '客户摘要'],
  row(cell, _, line) {
    const party = cell('对手信息')
    const peer = /[\d*]{3,}(\d{4})$/.exec(party.replace(/\s/g, ''))?.[1]
    return {
      line, date: day(cell('记账日期')), cents: money(cell('交易金额')), currency: currency(cell('货币')), account: '', balance: money(cell('联机余额')),
      ...(peer && { peer }), text: { type: cell('交易摘要'), party, note: cell('客户摘要') },
    }
  },
  identity: ({ balance, text }) => [balance, text.type],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`
    const out = cents < 0
    if (/退款|退货/.test(type)) return 'refund'
    if (!out && /工资/.test(type)) return 'salary'
    if (!out && /公积金|住房基金/.test(`${type} ${party}`)) return 'housing-fund'
    if (/^(?:账户结息|结息转入)$/.test(type) || /^(?:大额存单|定期|整存整取).*(?:付息|派息|结息|利息)/.test(type)) return 'interest'
    if (type === '信用卡自动还款') return 'card-repayment'
    if (/贷款还款/.test(type)) return 'loan'
    if (/大额存单|定期|整存整取/.test(type)) return 'deposit'
    if (/保险/.test(type) && /保险|人寿|财险|寿险/.test(party)) return 'insurance'
    if (/基金销售有限公司/.test(party)) return 'investment'
    if (/支付宝|财付通|微信支付/.test(all)) return 'wallet'
    if (/^(?:转账汇款|转账支出|汇入汇款|网银入账|普通汇兑)$/.test(type)) return 'person'
    return out && /快捷支付|一网通支付/.test(type) ? 'purchase' : 'unknown'
  },
})
