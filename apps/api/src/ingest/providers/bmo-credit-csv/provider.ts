// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/bmo at 97a4f65. The code is new.
import { tableProvider } from '../table'
import { day, lastFour, money } from '../values'

export default tableProvider({
  // The currency is not printed. A card of a bank in Canada is read as one in Canadian dollars.
  id: 'bmo-credit-csv', code: 'bmo', bank: '蒙特利尔银行', product: 'credit', proves: [], currencies: ['CAD'],
  title: /Following data is valid as of/,
  columns: ['Item #', 'Card #', 'Transaction Date', 'Posting Date', 'Transaction Amount', 'Description'],
  row(cell, _, line) {
    // The file prints what is owed, so money back is below zero.
    const cents = -money(cell('Transaction Amount'))
    if (!cents) return '金额为零'
    return {
      line, date: day(cell('Transaction Date')), postedAt: day(cell('Posting Date')), cents, currency: 'CAD', account: lastFour(cell('Card #').replaceAll("'", '')),
      text: { type: '', party: cell('Description').replace(/\s+/g, ' '), note: '' },
    }
  },
  identity: ({ postedAt, text }) => [postedAt, text.party],
  role({ cents, text: { party } }) {
    if (cents < 0) return 'purchase'
    return /^PAYMENT\b.*\bTHANK YOU\b/i.test(party) ? 'other-repayment' : 'unknown'
  },
})
