// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/citic at 97a4f65. The code is new.
import { tableProvider } from '../table'
import { currency, day, lastFour, money } from '../values'

export default tableProvider({
  id: 'citic-credit-xls', code: 'citic', bank: '中信银行', product: 'credit', proves: [],
  title: /本期账单明细/,
  columns: ['交易日期', '入账日期', '交易描述', '卡末四位', '交易币种', '结算币种', '交易金额', '结算金额'],
  row(cell, _, line) {
    // The file prints what is owed, so money back is below zero.
    const [charged, settled] = [currency(cell('交易币种')), currency(cell('结算币种'))]
    return {
      line, date: day(cell('交易日期')), postedAt: day(cell('入账日期')), cents: -money(cell('结算金额')), currency: settled, account: lastFour(cell('卡末四位')),
      ...(charged !== settled && { original: { currency: charged, cents: -money(cell('交易金额')) } }),
      text: { type: '', party: cell('交易描述'), note: '' },
    }
  },
  identity: ({ postedAt, text }) => [postedAt, text.party],
  role({ cents, text: { party } }) {
    if (cents > 0) return /还款/.test(party) ? 'card-repayment' : /现金奖励|返现|笔笔返/.test(party) ? 'reward' : 'refund'
    return /年费|手续费|利息|违约金/.test(party) ? 'fee' : /^(?:财付通|支付宝)/.test(party.normalize('NFKC')) ? 'wallet' : 'purchase'
  },
})
