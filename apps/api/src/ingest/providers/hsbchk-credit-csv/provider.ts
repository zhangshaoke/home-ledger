// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/hsbchk at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { currency, day, money } from '../values'

export default tableProvider({
  id: 'hsbchk-credit-csv', code: 'hsbchk', bank: '香港汇丰银行', product: 'credit', proves: [], currencies: ['HKD'],
  columns: ['Transaction date', 'Post date', 'Description', 'Billing amount', 'Billing currency', 'Transaction status', 'Merchant name', 'Country / region', 'Area / district', 'Credit / Debit'],
  row(cell, _, line) {
    const status = cell('Transaction status')
    // It comes again once it is booked, perhaps with another amount.
    if (status === 'PENDING') return '未入账'
    if (status !== 'POSTED') throw new Reject('「Transaction status」无法识别')
    const cents = money(cell('Billing amount'))
    if (!cents) return '金额为零'
    if (cell('Credit / Debit') !== (cents < 0 ? 'DEBIT' : 'CREDIT')) throw new Reject('「Credit / Debit」和金额的正负不一致')
    const [text, shop] = [cell('Description').replace(/\s+/g, ' '), cell('Merchant name').replace(/\s+/g, ' ')]
    // How it was paid stands before the name of the shop, such as SALES: or APPLEPAY.
    const at = shop ? text.indexOf(shop) : -1
    return {
      line, date: day(cell('Transaction date'), 'DMY'), postedAt: day(cell('Post date'), 'DMY'), cents, currency: currency(cell('Billing currency')), account: '',
      text: { type: at > 0 ? text.slice(0, at).trim() : text, party: shop, note: '' },
    }
  },
  identity: ({ postedAt, text }) => [postedAt, text.type, text.party],
  role({ cents, text: { type, party } }) {
    if (/^PAYMENT\b/i.test(type) && !party) return 'other-repayment'
    return cents > 0 ? /^RETURN\b/i.test(type) ? 'refund' : 'unknown' : party ? 'purchase' : 'unknown'
  },
})
