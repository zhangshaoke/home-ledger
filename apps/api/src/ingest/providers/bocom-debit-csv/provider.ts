// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/bocom_debit at 97a4f65. The code is new.
import { Reject, type Doc, type Provider } from '../contract'
import { tableProvider } from '../table'
import { clock, day, lastFour, money } from '../values'

const columns = ['序号', '交易日期', '交易时间', '交易类型', '借贷', '交易金额', '余额', '对方账号', '对方户名', '交易地点', '摘要']
/** A name behind a repayment of a credit card is that of a person. The file does not say whether it is the owner, so it is left out. */
const payer = /^\p{Script=Han}{2,4}$/u
const table = tableProvider({
  id: 'bocom-debit-csv', code: 'bocom', bank: '交通银行', product: 'debit', proves: ['balance'], columns,
  row(cell, _, line) {
    const way = cell('借贷').replace(/\s/g, '')
    if (way !== '借Dr' && way !== '贷Cr') throw new Reject('借贷无法识别')
    const amount = money(cell('交易金额'))
    if (amount < 0) throw new Reject('金额不应该有负号')
    const other = cell('对方账号').replace(/\s/g, '')
    const name = cell('对方户名')
    return {
      // The file prints neither the card nor the currency. double-entry-generator takes it as yuan too.
      line, date: day(cell('交易日期')), time: clock(cell('交易时间')), cents: way === '借Dr' ? -amount : amount, currency: 'CNY', account: '', balance: money(cell('余额')),
      number: cell('序号'), ...(/\d{4}$/.test(other) && { peer: lastFour(other) }),
      text: { type: cell('交易类型'), party: payer.test(name) && /还款/.test(cell('交易类型')) ? '' : name || cell('交易地点'), note: [cell('摘要'), name && cell('交易地点')].filter(Boolean).join(' ') },
    }
  },
  identity: ({ time, balance }) => [time, balance],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`
    if (/退款|退货/.test(all) && cents > 0) return 'refund'
    if (/利息|结息/.test(type)) return 'interest'
    if (/信用卡.*还款/.test(type)) return 'other-repayment'
    if (/贷款/.test(type)) return 'loan'
    if (/支付宝|财付通|微信支付/.test(all)) return 'wallet'
    if (/基金|理财/.test(all)) return 'investment'
    if (/工资/.test(type)) return 'salary'
    if (/手续费|年费|短信/.test(type)) return 'fee'
    if (/转账|汇款/.test(all)) return party === '本人' ? 'own-transfer' : /公司|中心|银行/.test(party) ? 'unknown' : 'person'
    return /消费|网上支付/.test(type) && cents < 0 ? 'purchase' : 'unknown'
  },
})

/** bill-parser leaves out the last cell of a row when it is empty. */
const filled = (doc: Doc): Doc => doc.kind !== 'table' ? doc
  : { ...doc, rows: doc.rows.map(cells => cells.length === columns.length - 1 ? [...cells, ''] : cells) }

export default {
  ...table,
  parse(doc) {
    const parsed = table.parse(filled(doc))
    for (const [i, row] of parsed.rows.entries()) if (Number(row.number) !== i + 1) throw new Reject(`第 ${row.line} 行：序号不连续，文件可能不完整`)
    return parsed
  },
} satisfies Provider
