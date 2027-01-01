// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/td at 97a4f65. The code is new.
import { type Parsed, type Provider, Reject, type Row } from '../contract'
import { day, inOut, money } from '../values'

const date = /^\d{2}\/\d{2}\/\d{4}$/
const amount = /^-?[\d,]+\.\d{2}$/
/** Day, text, money out, money in, balance. */
const isRow = (cells: string[]) => cells.length === 5 && date.test(cells[0]) && Boolean(cells[1]) && !cells[2] !== !cells[3] && amount.test(cells[2] || cells[3]) && amount.test(cells[4])
const isEmpty = (cells: string[]) => cells.every(cell => !cell)

function rowOf(cells: string[], line: number): Row {
  if (cells.length !== 5) throw new Reject('应该正好有五列')
  const [printed, text, paid, received, balance] = cells
  return {
    // The currency is not printed. An account of a bank in Canada is read as one in Canadian dollars.
    line, date: day(printed, 'MDY'), cents: inOut(received, paid), currency: 'CAD', account: '', balance: money(balance),
    text: { type: text.replace(/\s+/g, ' '), party: '', note: '' },
  }
}

export default {
  id: 'td-debit-csv', code: 'td', bank: '道明银行', product: 'debit', kind: 'table', proves: ['balance'], currencies: ['CAD'],
  // The file has no title and no column names. The first line has to look like a row of it, and parse() checks the others.
  detect: doc => doc.kind === 'table' && doc.rows.length > 0 && isRow(doc.rows[0]),
  parse(doc) {
    const result: Parsed = { rows: [], excluded: [], frame: [] }
    if (doc.kind !== 'table') throw new Reject('账单格式无法识别')
    for (const [i, cells] of doc.rows.entries()) {
      const line = i + 1
      if (isEmpty(cells)) { result.frame.push(line); continue }
      try {
        result.rows.push(rowOf(cells, line))
      } catch (error) {
        throw error instanceof Reject ? new Reject(`第 ${line} 行：${error.message}`) : error
      }
    }
    return result
  },
  identity: ({ balance, text }) => [balance, text.type],
  role: ({ text: { type } }) => /\bE-T(?:FR|RANSFER)\b/i.test(type) ? 'person' : 'unknown',
} satisfies Provider
