// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/hsbchk at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { currency, day, money } from '../values'

export default tableProvider({
  id: 'hsbchk-debit-csv', code: 'hsbchk', bank: '香港汇丰银行', product: 'debit', proves: ['balance'],
  // Every row prints its own. These are the ones that an account of the bank can have.
  currencies: ['HKD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'SGD', 'THB'],
  columns: ['Date', 'Description', 'Billing amount', 'Billing currency', 'Balance', 'Balance currency'],
  row(cell, _, line) {
    const own = currency(cell('Billing currency'))
    if (currency(cell('Balance currency')) !== own) throw new Reject('金额和余额的币种不一样')
    const cents = money(cell('Billing amount'))
    if (!cents) return '金额为零'
    return {
      line, date: day(cell('Date'), 'DMY'), cents, currency: own, account: '', balance: money(cell('Balance')),
      text: { type: cell('Description').replace(/\s+/g, ' '), party: '', note: '' },
    }
  },
  identity: ({ balance, text }) => [balance, text.type],
  role({ text: { type } }) {
    if (/^SALARY\b/i.test(type)) return 'salary'
    if (/^INTEREST\b/i.test(type)) return 'interest'
    if (/^POS PURCHASE\b/i.test(type)) return 'purchase'
    // The other side can be the owner. The file does not say it.
    return /^(?:FUND|ONLINE) TRANSFER\b/i.test(type) ? 'person' : 'unknown'
  },
})
