// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/bmo at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { day, lastFour, money } from '../values'

export default tableProvider({
  // The currency is not printed. An account of a bank in Canada is read as one in Canadian dollars.
  id: 'bmo-debit-csv', code: 'bmo', bank: '蒙特利尔银行', product: 'debit', proves: [], currencies: ['CAD'],
  title: /Following data is valid as of/,
  columns: ['First Bank Card', 'Transaction Type', 'Date Posted', 'Transaction Amount', 'Description'],
  row(cell, _, line) {
    const cents = money(cell('Transaction Amount'))
    if (!cents) return '金额为零'
    if (cell('Transaction Type') !== (cents < 0 ? 'DEBIT' : 'CREDIT')) throw new Reject('「Transaction Type」和金额的正负不一致')
    return {
      line, date: day(cell('Date Posted')), cents, currency: 'CAD', account: lastFour(cell('First Bank Card').replaceAll("'", '')),
      text: { type: cell('Description').replace(/\s+/g, ' '), party: '', note: '' },
    }
  },
  identity: ({ text }) => [text.type],
  // The letters in front, such as [CW], are not explained anywhere in the file.
  role: ({ text: { type } }) => /\b(?:E-?)?(?:TFR|TRANSFER|TRNSFR)\b/i.test(type) ? 'person' : 'unknown',
})
