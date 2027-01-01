// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/spdb_debit at 97a4f65. The code is new.
import { type Provider, Reject } from '../contract'
import { tableProvider } from '../table'
import { day, inOut, lastFour, moment, money } from '../values'

const zero = /^0(?:\.0+)?$/

const table = tableProvider({
  id: 'spdb-debit-xls', code: 'spdb', bank: '浦发银行', product: 'debit', proves: ['balance'],
  title: /账户类型 借记卡/,
  columns: ['顺序号', '交易日期', '交易类型', '存入金额', '取出金额', '余额', '交易对手名称', '交易对手账号', '附言'],
  printed({ text }) {
    if (!text.includes('日期范围')) return {}
    const [, from, to] = /日期范围 (\d{8})-(\d{8})(?!\d)/.exec(text) ?? []
    if (!from) throw new Reject('账单的起止日期无法读取')
    return { period: { from: day(from), to: day(to) } }
  },
  row(cell, top, line) {
    const line1 = top.rows.find(cells => cells.includes('账户类型'))!
    const number = line1.includes('账号') ? line1[line1.indexOf('账号') + 1] : ''
    const [received, paid] = [cell('存入金额'), cell('取出金额')]
    if ([received, paid].every(text => !text || zero.test(text)) && received + paid) return '金额为零'
    const [type, name, note] = [cell('交易类型'), cell('交易对手名称'), cell('附言')]
    return {
      // The file names no currency. Its accounts are in yuan.
      line, ...moment(cell('交易日期')), cents: inOut(received, paid), currency: 'CNY', account: number ? lastFour(number) : '', balance: money(cell('余额')),
      text: { type, party: name || note, note: name && note },
    }
  },
  footer: (_, cells) => /^合计/.test(cells.find(Boolean) ?? ''),
  identity: ({ balance, text }) => [balance, text.type],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`.normalize('NFKC')
    if (/退款|退货/.test(type)) return 'refund'
    if (/贷款|还贷/.test(type)) return cents < 0 ? 'loan' : 'unknown'
    if (/还款/.test(all)) return /浦发|浦东发展银行/.test(all) ? 'card-repayment' : 'other-repayment'
    if (/财付通|支付宝|微信支付/.test(all)) return 'wallet'
    if (/基金|理财/.test(type)) return 'investment'
    if (/工资/.test(type)) return 'salary'
    if (/利息|结息/.test(type)) return 'interest'
    if (/手续费|年费|管理费/.test(type)) return 'fee'
    if (/转账|汇入|汇出|汇款/.test(type)) return 'person'
    return /消费|网上支付/.test(type) && cents < 0 ? 'purchase' : 'unknown'
  },
})

// A workbook leaves out the empty cells at the end of a row.
const full = (row: string[]) => row.concat(Array<string>(Math.max(0, 9 - row.length)).fill(''))
export default { ...table, parse: doc => table.parse(doc.kind === 'table' ? { ...doc, rows: doc.rows.map(full) } : doc) } satisfies Provider
