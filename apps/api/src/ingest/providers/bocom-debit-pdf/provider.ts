// The layout comes from bill-parser (Apache-2.0, third-party/bill-parser.txt), src/adapters/bocom-debit at 3fbf237.
// The words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/bocom_debit at 97a4f65. The code is new.
import { Reject, type Provider } from '../contract'
import { type Item, type Layout, piecesOf, printedAt, readTable, rowsOf, titled } from '../pages'
import { clock, currency, day, lastFour, money } from '../values'

const title = /^交通银行个人客户交易清单$/
const layout: Layout = {
  columns: ['序号', '交易日期', '交易时间', '交易类型', '借贷', '交易金额', '余额', '对方账号', '对方户名', '交易地点', '摘要'],
  align: 'left', lines: 'middle', first: /^\d+$/, reach: 20,
  heading: /^(?:Serial|Num|TransDate|TransTime|TradingType|DcFlg|TransAmt|Balance|PaymentReceipt|Account|AccountName|TradingPlace|Abstract)$/,
  // The page number, and the line of stars that ends the table of a page.
  outside: (text, item) => /^\*+$/.test(text) || item.y < 45 && /^(?:第|页|\/|\d{1,3})$/.test(text),
}
const end = '打印完毕'

export default {
  id: 'bocom-debit-pdf', code: 'bocom', bank: '交通银行', product: 'debit', kind: 'pages', proves: ['balance', 'totals'],
  detect: doc => titled(doc, title),
  parse(doc) {
    if (!titled(doc, title)) throw new Reject('账单格式无法识别')
    let names: Item[] | undefined
    let tail: Item[] = []
    const pages = doc.pages.map(({ items }, i) => {
      const pieces = piecesOf(items)
      const at = pieces.findIndex(item => item.text === end)
      if (at < 0 !== i < doc.pages.length - 1) throw new Reject('没有找到账单的结尾，文件可能不完整')
      if (at >= 0) tail = pieces.slice(at + 1)
      const drawn = readTable(at < 0 ? pieces : pieces.slice(0, at), layout, names)
      names = drawn.names
      return drawn
    })
    const [{ top }] = pages
    const printed = (items: Item[], label: RegExp, name: string) => {
      const text = printedAt(items, label)
      if (!text) throw new Reject(`账单没有印${name}`)
      return text
    }
    const account = lastFour(printed(top, /CardNo[:：]([\d*]+)/, '卡号'))
    const booked = currency(printed(top, /币种Currency[:：].*?([A-Z]{3})$/, '币种'))
    const holder = printed(top, /户名AccountName[:：](.+)$/, '户名')
    const sum = (name: string) => money(printed(tail, new RegExp(`^${name}发生额汇总[:：]([\\d.,]+)$`), `${name}发生额汇总`))
    const rows = pages.flatMap(page => page.rows)
    rows.forEach((cells, i) => { if (Number(cells[0]) !== i + 1) throw new Reject(`第 ${i + 1} 行：序号不连续，文件可能不完整`) })
    return {
      ...rowsOf(rows, layout, (cell, line) => {
        const way = cell('借贷').replace(/\s/g, '')
        if (way !== '借Dr' && way !== '贷Cr') throw new Reject('借贷无法识别')
        const amount = money(cell('交易金额'))
        if (amount < 0) throw new Reject('金额不应该有负号')
        const other = cell('对方账号').replace(/\s/g, '')
        const name = cell('对方户名')
        return {
          line, date: day(cell('交易日期')), time: clock(cell('交易时间')), cents: way === '借Dr' ? -amount : amount, currency: booked, account, balance: money(cell('余额')),
          ...(/\d{4}$/.test(other) && { peer: lastFour(other) }),
          text: { type: cell('交易类型'), party: name === holder ? '本人' : name || cell('交易地点'), note: [cell('摘要'), name && cell('交易地点')].filter(Boolean).join(' ') },
        }
      }),
      totals: [{ currency: booked, in: sum('贷方'), out: sum('借方') }],
      period: { from: day(printed(top, /StartingDate[:：](\d{4}-\d{2}-\d{2})/, '查询起日')), to: day(printed(top, /EndingDate[:：](\d{4}-\d{2}-\d{2})/, '查询止日')) },
      exportedAt: day(printed(top, /QueryTime[:：](\d{4}年\d{2}月\d{2}日)/, '查询时间')), holder,
    }
  },
  identity: ({ time, balance }) => [time, balance],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`
    if (/退款|退货/.test(all) && cents > 0) return 'refund'
    if (/利息|结息/.test(type)) return 'interest'
    if (/信用卡.*还款/.test(type)) return 'other-repayment'
    if (/贷款/.test(type)) return 'loan'
    if (/支付宝|财付通|微信支付/.test(all)) return 'wallet'
    if (/基金|理财/.test(all)) return 'investment'
    if (/工资/.test(type)) return 'salary'
    if (/手续费|年费|短信/.test(type)) return 'fee'
    if (/转账|汇款/.test(all)) return party === '本人' ? 'own-transfer' : /公司|中心|银行/.test(party) ? 'unknown' : 'person'
    return /消费|网上支付/.test(type) && cents < 0 ? 'purchase' : 'unknown'
  },
} satisfies Provider
