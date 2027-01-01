// The layout comes from bill-parser (Apache-2.0, third-party/bill-parser.txt), src/adapters/boc-debit at 3fbf237.
// The words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/boc at 97a4f65. The code is new.
import { Reject, type Provider } from '../contract'
import { type Layout, printedAt, readTables, rowsOf, titled } from '../pages'
import { clock, currency, day, lastFour, money } from '../values'

const title = /^中国银行交易流水明细清单$/
const layout: Layout = {
  columns: ['记账日期', '记账时间', '币别', '金额', '余额', '交易名称', '渠道', '网点名称', '附言', '对方账户名', '对方卡号/账号', '对方开户行'],
  align: 'centre', lines: 'top', first: /^\d{4}-\d{2}-\d{2}$/,
  outside: text => /^温馨提示[:：]|^第\d+页\/共$|^\d+页$|^-+END-+$/.test(text),
}
/** An empty cell is filled with dashes, which can also stand before a text. */
const said = (text: string) => text.replace(/^-{5,}\s*/, '')
/** Between the accounts in two currencies under one card. */
const exchange = /购汇|结汇|售汇/

export default {
  id: 'boc-debit-pdf', code: 'boc', bank: '中国银行', product: 'debit', kind: 'pages', proves: ['balance', 'totals', 'count'],
  // Every row prints its own. A file with several is refused, because the sums of a page are in no currency then.
  currencies: ['HKD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'SGD', 'THB'],
  detect: doc => titled(doc, title),
  parse(doc) {
    if (!titled(doc, title)) throw new Reject('账单格式无法识别')
    const pages = readTables(doc, layout)
    // Every page repeats what stands above the table. The sums and the number of rows are those of the page.
    const sums = { in: 0, out: 0 }
    let count = 0
    const heads = pages.map(({ top, rows }, i) => {
      const printed = (label: RegExp, name: string) => {
        const text = printedAt(top, label)
        if (!text) throw new Reject(`第 ${i + 1} 页没有印${name}`)
        return text
      }
      if (printed(/页数[:：](\d+\/\d+)$/, '页数') !== `${i + 1}/${pages.length}`) throw new Reject('缺页或页码不连续，文件可能不完整')
      // The balances of a part of the payments do not follow from each other, but a few rows could fit by chance.
      if (printed(/按收支筛选[:：](.+?)按币种/, '筛选条件') !== '全部') throw new Reject('这份账单只有收入或支出，请导出全部流水')
      sums.in += money(printed(/贷方发生数[:：]([\d.,]+)行数/, '贷方发生数'))
      sums.out += money(printed(/借方发生数[:：]([\d.,]+)贷方/, '借方发生数'))
      const lines = Number(printed(/行数[:：](\d+)$/, '行数'))
      if (lines !== rows.length) throw new Reject(`第 ${i + 1} 页的行数和印的不一样，文件可能不完整`)
      count += lines
      return {
        account: lastFour(printed(/借记卡号[:：](.+?)借方/, '借记卡号')), from: day(printed(/交易区间[:：](.+?)至/, '交易区间')),
        to: day(printed(/至(\d{4}-\d{2}-\d{2})/, '交易区间')), exportedAt: day(printed(/打印时间[:：](\d{4}\/\d{2}\/\d{2})/, '打印时间')),
        holder: printed(/客户姓名[:：](.+?)打印时间/, '客户姓名'),
      }
    })
    const [{ account, from, to, exportedAt, holder }] = heads
    if (heads.some(head => head.account !== account || head.from !== from || head.to !== to)) throw new Reject('各页的卡号或日期不一样')
    const rows = pages.flatMap(page => page.rows)
    return {
      ...rowsOf(rows, layout, (cell, line) => {
        const name = said(cell('对方账户名'))
        const other = cell('对方卡号/账号').replace(/\s/g, '')
        return {
          line, date: day(cell('记账日期')), time: clock(cell('记账时间')), cents: money(cell('金额')), currency: currency(cell('币别')), account, balance: money(cell('余额')),
          ...(!exchange.test(cell('交易名称')) && /^\d{4}[\d*]+\d{4}$/.test(other) && { peer: lastFour(other) }),
          text: { type: cell('交易名称'), party: name === holder ? '本人' : name, note: [said(cell('附言')), cell('渠道')].filter(Boolean).join(' ') },
        }
      }),
      totals: [{ currency: currency(rows[0]?.[2] ?? ''), ...sums }], count, period: { from, to }, exportedAt, holder,
    }
  },
  // The texts are left out: bill-parser cuts the third line of a cell. The bank prints the second of every row, and the balance.
  identity: ({ time, balance }) => [time, balance],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`
    if (/退款|退货/.test(type)) return 'refund'
    if (/利息|结息/.test(type)) return 'interest'
    if (/还款/.test(type)) return /贷款/.test(type) ? 'loan' : 'other-repayment'
    if (exchange.test(type)) return 'own-transfer'
    if (/支付宝|财付通|微信支付/.test(all)) return 'wallet'
    if (/工资|代发薪/.test(type)) return 'salary'
    if (/手续费|年费|短信/.test(type)) return 'fee'
    if (/理财|基金/.test(type)) return 'investment'
    // A payment without the card can go to another card of the owner or to a shop.
    if (/转账|汇款|入账/.test(type)) return party === '本人' ? 'own-transfer' : /公司|中心|银行/.test(party) ? 'unknown' : 'person'
    return /消费/.test(type) && cents < 0 ? 'purchase' : 'unknown'
  },
} satisfies Provider
