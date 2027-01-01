// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/bocom_credit at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { currency, day, money } from '../values'

const received = /^(?:退货|信用卡还款|红包还款|刷卡金返还|自动购汇还款)$/
const paid = /^(?:消费|刷卡金扣回|分期扣款|自动购汇扣款)$/

/** CNY 12.34 or CNY12.34 */
function amount(text: string) {
  const [, code, cents] = /^([A-Z]{3})\s*([\d.,]+)$/.exec(text) ?? []
  if (!code) throw new Reject('金额无法读取')
  return { currency: currency(code), cents: money(cents) }
}

/** 消费 示例商店: what it is, and the shop. Behind a repayment stand the names of the payer, which are not needed. */
function described(text: string) {
  const [, type, party = ''] = /^(\S+)(?:\s+(.+))?$/.exec(text) ?? []
  if (!type) throw new Reject('交易说明是空的')
  return { type, party: /还款$/.test(type) ? '' : party, note: '' }
}

export default tableProvider({
  id: 'bocom-credit-csv', code: 'bocom', bank: '交通银行', product: 'credit', proves: [],
  columns: ['交易日期', '记账日期', '交易说明', '交易币种/金额', '入账币种/金额'],
  row(cell, _, line) {
    const text = described(cell('交易说明'))
    const [charged, booked] = [amount(cell('交易币种/金额')), amount(cell('入账币种/金额'))]
    // The file has no sign. Only the word says whether the money was paid or came back.
    const sign = received.test(text.type) ? 1 : paid.test(text.type) ? -1 : 0
    if (!sign) throw new Reject('不认识这种交易，无法确定是支出还是收入')
    return {
      // The file does not print the card.
      line, date: day(cell('交易日期')), postedAt: day(cell('记账日期')), cents: sign * booked.cents, currency: booked.currency, account: '',
      ...(charged.currency !== booked.currency && { original: { currency: charged.currency, cents: sign * charged.cents } }), text,
    }
  },
  identity: ({ postedAt, text }) => [postedAt, text.type, text.party],
  role({ text: { type, party } }) {
    if (type === '退货') return 'refund'
    if (/还款$/.test(type)) return 'card-repayment'
    if (type === '刷卡金返还') return 'reward'
    if (/年费|手续费|利息|违约金/.test(type)) return 'fee'
    if (type !== '消费') return 'unknown'
    return /^(?:支付宝|微信支付|财付通)/.test(party.normalize('NFKC')) ? 'wallet' : 'purchase'
  },
})
