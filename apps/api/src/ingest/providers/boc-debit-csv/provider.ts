// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/boc at 97a4f65. The code is new.
import { tableProvider } from '../table'
import { clock, currency, day, lastFour, money } from '../values'

/** An empty cell is filled with dashes, which can also stand before a text. */
const said = (text: string) => text.replace(/^-{5,}\s*/, '')
/** Between the accounts in two currencies under one card. */
const exchange = /购汇|结汇|售汇/

/** A name behind a repayment is that of a person. The file does not say whether it is the owner, so it is left out. */
const payer = /^\p{Script=Han}{2,4}$/u

export default tableProvider({
  id: 'boc-debit-csv', code: 'boc', bank: '中国银行', product: 'debit', proves: ['balance'],
  // Every row prints its own.
  currencies: ['HKD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'SGD', 'THB'],
  title: /中国银行交易流水明细[单清]/,
  columns: ['记账日期', '记账时间', '币别', '金额', '余额', '交易名称', '渠道', '网点名称', '附言', '对方账户名', '对方卡号/账号', '对方开户行', '借记卡号'],
  row(cell, _, line) {
    const other = cell('对方卡号/账号').replace(/\s/g, '')
    const name = said(cell('对方账户名'))
    return {
      line, date: day(cell('记账日期')), time: clock(cell('记账时间')), cents: money(cell('金额')), currency: currency(cell('币别')), account: lastFour(cell('借记卡号')), balance: money(cell('余额')),
      ...(!exchange.test(cell('交易名称')) && /^\d{4}[\d*]+\d{4}$/.test(other) && { peer: lastFour(other) }),
      text: { type: cell('交易名称'), party: payer.test(name) && /还款/.test(cell('交易名称')) ? '' : name, note: [said(cell('附言')), cell('渠道')].filter(Boolean).join(' ') },
    }
  },
  // The texts are left out: bill-parser cuts the third line of a cell. The bank prints the second of every row, and the balance.
  identity: ({ time, balance }) => [time, balance],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`
    if (/退款|退货/.test(type)) return 'refund'
    if (/利息|结息/.test(type)) return 'interest'
    if (/还款/.test(type)) return /贷款/.test(type) ? 'loan' : 'other-repayment'
    if (exchange.test(type)) return 'own-transfer'
    if (/支付宝|财付通|微信支付/.test(all)) return 'wallet'
    if (/工资|代发薪/.test(type)) return 'salary'
    if (/手续费|年费|短信/.test(type)) return 'fee'
    if (/理财|基金/.test(type)) return 'investment'
    // A payment without the card can go to another card of the owner or to a shop.
    if (/转账|汇款|入账/.test(type)) return party === '本人' ? 'own-transfer' : /公司|中心|银行/.test(party) ? 'unknown' : 'person'
    return /消费/.test(type) && cents < 0 ? 'purchase' : 'unknown'
  },
})
