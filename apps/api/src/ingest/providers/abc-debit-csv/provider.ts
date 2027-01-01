// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/abc_debit at 97a4f65. The code is new.
import { Reject, type Doc, type Provider } from '../contract'
import { tableProvider } from '../table'
import { clock, day, lastFour, money } from '../values'

const columns = ['交易日期', '交易时间', '交易摘要', '交易金额', '本次余额', '对手信息', '日 志 号', '交易渠道', '交易附言']
const table = tableProvider({
  id: 'abc-debit-csv', code: 'abc', bank: '农业银行', product: 'debit', proves: ['balance'], columns,
  row(cell, _, line) {
    const amount = cell('交易金额')
    if (!/^[-+]/.test(amount)) throw new Reject('金额没有正负号')
    const cents = money(amount)
    const party = cell('对手信息').replace(/^-+$/, '')
    const time = cell('交易时间')
    if (!cell('日 志 号')) throw new Reject('没有日志号')
    // The tax on interest is printed each time, and it has been zero since 2008.
    if (!cents) return '金额为零'
    return {
      // The file prints neither the card nor the currency. double-entry-generator takes it as yuan too.
      line, date: day(cell('交易日期')), ...(time && { time: clock(time) }), cents, currency: 'CNY', account: '', balance: money(cell('本次余额')), number: cell('日 志 号'),
      // Some rows print only the number of the other account.
      ...(/^\d{12,}$/.test(party) && { peer: lastFour(party) }),
      text: { type: cell('交易摘要'), party, note: [cell('交易附言'), cell('交易渠道')].filter(Boolean).join(' ') },
    }
  },
  identity: ({ time, balance, number }) => [time, balance, number],
  role({ text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`
    if (/退款|退货/.test(type)) return 'refund'
    if (/^(?:结息|利息)$/.test(type)) return 'interest'
    if (/信用卡/.test(all) && /还款/.test(all)) return 'other-repayment'
    if (/^(?:正常|约定|提前|逾期)还款$|贷款/.test(type)) return 'loan'
    if (/财付通|支付宝|微信支付/.test(all)) return 'wallet'
    if (/工资/.test(type)) return 'salary'
    if (/税|手续费|年费/.test(type)) return 'fee'
    if (/^转[存支账]/.test(type)) return party === '本人' ? 'own-transfer' : /公司|中心|银行/.test(party) ? 'unknown' : 'person'
    return type === '消费' ? 'purchase' : 'unknown'
  },
})

/** bill-parser leaves out the last cells of a row when they are empty. Everything up to the number of the row is always there. */
const filled = (doc: Doc): Doc => doc.kind !== 'table' ? doc
  : { ...doc, rows: doc.rows.map(cells => cells.length >= 7 && cells.length < columns.length ? columns.map((_, i) => cells[i] ?? '') : cells) }

export default { ...table, parse: doc => table.parse(filled(doc)) } satisfies Provider
