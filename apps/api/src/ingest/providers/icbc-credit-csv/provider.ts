// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/icbc at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { currency, day, inOut, lastFour, money } from '../values'

export default tableProvider({
  id: 'icbc-credit-csv', code: 'icbc', bank: '工商银行', product: 'credit', proves: ['balance', 'totals'],
  // A debit account prints 活期 here.
  title: /子账户类别[:：](?!\s*活期)/,
  columns: ['交易日期', '记账日期', '摘要', '交易场所', '交易国家或地区简称', '交易金额(收入)', '交易金额(支出)', '交易币种',
    '记账金额(收入)', '记账金额(支出)', '记账币种', '余额', '对方户名'],
  row(cell, top, line) {
    const number = top.rows.flat().find(text => /^卡号[:：]/.test(text))
    if (!number) throw new Reject('账单没有印卡号')
    const [place, name] = [cell('交易场所'), cell('对方户名')]
    // A name beside the place can be that of a person. Only a payment company is of use there.
    const company = place && /财付通|支付宝|微信支付/.test(name) ? name : ''
    const [charged, booked] = [currency(cell('交易币种')), currency(cell('记账币种'))]
    return {
      line, date: day(cell('交易日期')), postedAt: day(cell('记账日期')), cents: inOut(cell('记账金额(收入)'), cell('记账金额(支出)')), currency: booked,
      account: lastFour(number), balance: money(cell('余额')),
      ...(charged !== booked && { original: { currency: charged, cents: inOut(cell('交易金额(收入)'), cell('交易金额(支出)')) } }),
      text: { type: cell('摘要'), party: place || name, note: company },
    }
  },
  // The totals name no currency. They are read as yuan, so a file with rows in another currency is refused.
  footer: (cell, cells) => /^(?:合计金额|人民币合计)$/.test(cells[0]) &&
    { currency: 'CNY', in: money(cell('记账金额(收入)') || '0'), out: money(cell('记账金额(支出)') || '0') },
  identity: ({ postedAt, balance, text }) => [postedAt, balance, text.type],
  role({ cents, text: { type, party, note } }) {
    const all = `${type} ${party} ${note}`.normalize('NFKC')
    if (/退款|退货|撤销/.test(type)) return 'refund'
    if (cents > 0) return /还款/.test(all) ? 'card-repayment' : /返现|奖励/.test(all) ? 'reward' : 'unknown'
    if (/年费|手续费|利息|滞纳金|违约金/.test(type)) return 'fee'
    if (/取现|提现|转账/.test(type)) return 'unknown'
    return /财付通|支付宝|微信支付/.test(all) ? 'wallet' : 'purchase'
  },
})
