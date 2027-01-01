// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/ccb at 97a4f65. The code is new.
import type { Provider } from '../contract'
import { tableProvider } from '../table'
import { clock, currency, day, inOut, lastFour, money } from '../values'

/** 支付宝-支付宝外部商户-示例店: the wallet, what it says about itself, and the shop. */
const throughWallet = /^(支付宝|财付通|微信支付)-(?:(?:支付宝外部商户|支付宝|财付通|微信支付|消费)-)*(.+)$/
const accountLine = /^账\s*号\s*[:：]\s*/
const zero = /^0(?:\.0+)?$/

const table = tableProvider({
  id: 'ccb-debit-xls', code: 'ccb', bank: '建设银行', product: 'debit', proves: ['balance'],
  title: /China Construction Bank/,
  columns: ['记账日', '交易日期', '支出', '收入', '账户余额', '币种', '摘要', '对方账号', '对方户名', '交易地点'],
  optional: ['交易时间'],
  row(cell, top, line) {
    const number = top.rows.find(cells => accountLine.test(cells[0]))?.join('').replace(accountLine, '')
    const [paid, received] = [cell('支出'), cell('收入')]
    if (zero.test(paid) && zero.test(received)) return '金额为零'
    // The balances count by the day of booking. An earlier day of the payment stays in the note.
    const [date, paidOn, time] = [day(cell('记账日')), day(cell('交易日期')), cell('交易时间') && clock(cell('交易时间'))]
    const [year, month, dayOfMonth] = paidOn.split('-').map(Number)
    const earlier = paidOn === date ? '' : `交易日期 ${year}年${month}月${dayOfMonth}日${time && ` ${time}`}`
    const [type, name, place] = [cell('摘要'), cell('对方户名'), cell('交易地点')]
    const [, wallet, shop] = throughWallet.exec(place) ?? []
    // The bank hides a part of the name on the other side. For a purchase the place is the better name.
    const party = shop ?? (/消费|无卡自助/.test(type) ? place || name : name || place)
    return {
      line, date, ...(time && !earlier && { time }),
      cents: inOut(received, paid), currency: currency(cell('币种')), account: number ? lastFour(number) : '', balance: money(cell('账户余额')),
      text: { type, party, note: [wallet, wallet || party === place ? name : place, earlier].filter(Boolean).join(' ') },
    }
  },
  footer: (_, cells) => /以上数据仅供参考|具体内容请以柜台为准/.test(cells.join('')),
  identity: ({ balance, text }) => [balance, text.type],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`.normalize('NFKC')
    if (/退款|退货/.test(type)) return 'refund'
    if (/贷款|还贷/.test(type)) return cents < 0 ? 'loan' : 'unknown'
    if (/还款/.test(all)) return /建设银行|建行/.test(all) ? 'card-repayment' : 'other-repayment'
    if (/财付通|支付宝|微信支付/.test(all)) return 'wallet'
    if (/基金|理财/.test(type)) return 'investment'
    if (/工资/.test(type)) return 'salary'
    if (/利息|结息/.test(type)) return 'interest'
    if (/手续费|年费|管理费/.test(type)) return 'fee'
    if (/转账|转入|转出|汇款|汇入/.test(type)) return 'person'
    return /消费|无卡自助/.test(type) && cents < 0 ? 'purchase' : 'unknown'
  },
})

// A workbook leaves out the empty cells at the end of a row.
const full = (row: string[]) => row.concat(Array<string>(Math.max(0, 11 - row.length)).fill(''))
export default { ...table, parse: doc => table.parse(doc.kind === 'table' ? { ...doc, rows: doc.rows.map(full) } : doc) } satisfies Provider
