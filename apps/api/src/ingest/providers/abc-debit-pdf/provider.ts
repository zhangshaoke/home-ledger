// The layout comes from bill-parser (Apache-2.0, third-party/bill-parser.txt), src/adapters/abc-debit at 3fbf237.
// The words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/abc_debit at 97a4f65. The code is new.
import { Reject, type Provider } from '../contract'
import { type Layout, printedAt, readTables, rowsOf, titled } from '../pages'
import { clock, currency, day, lastFour, money } from '../values'

const title = /^中国农业银行账户活期交易明细清单$/
const layout: Layout = {
  columns: ['交易日期', '交易时间', '交易摘要', '交易金额', '本次余额', '对手信息', '日志号', '交易渠道', '交易附言'],
  align: 'left', lines: 'middle', first: /^\d{8}$/,
  outside: text => /^该交易明细因不可预测的/.test(text),
}

export default {
  id: 'abc-debit-pdf', code: 'abc', bank: '农业银行', product: 'debit', kind: 'pages', proves: ['balance'],
  detect: doc => titled(doc, title),
  parse(doc) {
    if (!titled(doc, title)) throw new Reject('账单格式无法识别')
    const pages = readTables(doc, layout)
    const [{ top }] = pages
    const number = printedAt(top, /账户[:：]([\d*]+)$/)
    const days = printedAt(top, /起止日期[:：](\d{8}-\d{8})/)?.split('-')
    if (!number || !days) throw new Reject('账单没有印账号或起止日期')
    const account = lastFour(number)
    const booked = currency(printedAt(top, /币种[:：](.+?)(?:钞汇标识|$)/) ?? '')
    const holder = printedAt(top, /户名[:：](.+?)(?:账户[:：]|$)/)
    return {
      ...rowsOf(pages.flatMap(page => page.rows), layout, (cell, line) => {
        const amount = cell('交易金额')
        if (!/^[-+]/.test(amount)) throw new Reject('金额没有正负号')
        const cents = money(amount)
        const party = cell('对手信息').replace(/^-+$/, '')
        const time = cell('交易时间')
        if (!cell('日志号')) throw new Reject('没有日志号')
        // The tax on interest is printed each time, and it has been zero since 2008.
        if (!cents) return '金额为零'
        return {
          line, date: day(cell('交易日期')), ...(time && { time: clock(time) }), cents, currency: booked, account, balance: money(cell('本次余额')), number: cell('日志号'),
          // Some rows print only the number of the other account.
          ...(/^\d{12,}$/.test(party) && { peer: lastFour(party) }),
          text: { type: cell('交易摘要'), party: party === holder ? '本人' : party, note: [cell('交易附言'), cell('交易渠道')].filter(Boolean).join(' ') },
        }
      }),
      period: { from: day(days[0]), to: day(days[1]) }, holder,
    }
  },
  identity: ({ time, balance, number }) => [time, balance, number],
  role({ text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`
    if (/退款|退货/.test(type)) return 'refund'
    if (/^(?:结息|利息)$/.test(type)) return 'interest'
    if (/信用卡/.test(all) && /还款/.test(all)) return 'other-repayment'
    if (/^(?:正常|约定|提前|逾期)还款$|贷款/.test(type)) return 'loan'
    if (/财付通|支付宝|微信支付/.test(all)) return 'wallet'
    if (/工资/.test(type)) return 'salary'
    if (/税|手续费|年费/.test(type)) return 'fee'
    if (/^转[存支账]/.test(type)) return party === '本人' ? 'own-transfer' : /公司|中心|银行/.test(party) ? 'unknown' : 'person'
    return type === '消费' ? 'purchase' : 'unknown'
  },
} satisfies Provider
