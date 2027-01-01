// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/cib_debit at 97a4f65. The code is new.
import { type Provider, Reject } from '../contract'
import { type Top, tableProvider } from '../table'
import { currency, day, lastFour, moment, money } from '../values'

const zero = /^-?0(?:\.0+)?$/
/** Between the accounts in two currencies under one card. */
const exchange = /购汇|结汇/
const beside = ({ rows }: Top, name: string) => rows.find(cells => cells[0] === name)?.[1] ?? ''
const plain = (text: string) => text.normalize('NFKC').replace(/\s/g, '')

const table = tableProvider({
  id: 'cib-debit-xlsx', code: 'cib', bank: '兴业银行', product: 'debit', proves: ['balance'], currencies: ['HKD', 'USD'],
  // A card has accounts beside each other, such as 001 活期储蓄存款 人民币, with a file for each of them. Time deposits are another product.
  title: /兴业银行交易明细[\s\S]*卡内账户 \S+ 活期/,
  columns: ['交易时间', '记账日', '支出', '收入', '账户余额', '摘要', '对方户名', '对方银行', '对方账号', '用途', '交易渠道', '备注'],
  printed(top) {
    const [from, to, exported] = ['起始日期', '截止日期', '下载日期'].map(name => beside(top, name))
    return { holder: beside(top, '账户户名'), ...((from || to) && { period: { from: day(from), to: day(to) } }), ...(exported && { exportedAt: moment(exported).date }) }
  },
  row(cell, top, line) {
    const number = beside(top, '账户账号')
    const [paid, received] = [cell('支出'), cell('收入')]
    if ([paid, received].every(text => !text || zero.test(text)) && paid + received) return '金额为零'
    // A payment that is taken back is printed below zero in its own column.
    const [out, into] = [paid, received].map(text => text ? money(text) : 0)
    if (!out === !into) throw new Reject('收入和支出必须正好有一个')
    // The balances count by the day of booking. An earlier day of the payment stays in the note.
    const [date, payment] = [day(cell('记账日')), moment(cell('交易时间'))]
    const [year, month, dayOfMonth] = payment.date.split('-').map(Number)
    const earlier = payment.date === date ? '' : `交易日期 ${year}年${month}月${dayOfMonth}日${payment.time ? ` ${payment.time}` : ''}`
    const [name, bank, other, holder] = [cell('对方户名'), cell('对方银行'), cell('对方账号'), beside(top, '账户户名')]
    const own = plain(name).length > 1 && plain(name) === plain(holder)
    // What is taken back can be a transfer to a person, whose name is not needed a second time.
    const party = own ? '本人' : /冲账/.test(cell('摘要')) ? bank : name || bank
    return {
      line, date, ...(payment.time && !earlier && { time: payment.time }), cents: into || -out, currency: currency(beside(top, '卡内账户').split(/\s+/)[2] ?? ''),
      account: number ? lastFour(number) : '', balance: money(cell('账户余额')), ...(own && !exchange.test(cell('摘要')) && /^[\d*]*\d{4}$/.test(other) && { peer: lastFour(other) }),
      text: { type: cell('摘要'), party, note: [party !== bank && bank, cell('用途'), cell('备注'), earlier].filter(Boolean).join(' ') },
    }
  },
  footer: cell => cell('交易时间') === '说明',
  identity: ({ balance, text }) => [balance, text.type],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`.normalize('NFKC')
    if (/退款|退货/.test(type) || /冲账/.test(type) && cents > 0) return 'refund'
    if (/贷款|还贷/.test(type)) return cents < 0 ? 'loan' : 'unknown'
    if (/还款/.test(all)) return /兴业/.test(all) ? 'card-repayment' : 'other-repayment'
    if (/财付通|支付宝|微信支付/.test(all)) return 'wallet'
    if (exchange.test(type)) return 'own-transfer'
    if (/基金|理财/.test(type)) return 'investment'
    if (/工资/.test(type)) return 'salary'
    if (/利息|结息/.test(type)) return 'interest'
    if (/手续费|年费|管理费/.test(type)) return 'fee'
    if (/转账|汇入|汇出|汇款/.test(type)) return party === '本人' ? 'own-transfer' : 'person'
    return /消费|快捷支付/.test(type) && cents < 0 ? 'purchase' : 'unknown'
  },
})

// A workbook leaves out the empty cells at the end of a row.
const full = (row: string[]) => row.concat(Array<string>(Math.max(0, 12 - row.length)).fill(''))
export default { ...table, parse: doc => table.parse(doc.kind === 'table' ? { ...doc, rows: doc.rows.map(full) } : doc) } satisfies Provider
