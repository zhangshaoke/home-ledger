// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/boc at 97a4f65. The code is new.
import { Reject, type Provider, type Row } from '../contract'
import { tableProvider } from '../table'
import { currency, day, inOut, lastFour } from '../values'

/** The day of a bill. Some print no year: a month after that of the bill belongs to the year before. */
function dayOf(text: string, bill: string | undefined) {
  const [, month, date] = /^(\d{2})\/(\d{2})$/.exec(text) ?? []
  if (!month) return day(text)
  const [, year, last] = /^(\d{4})年(\d{2})月$/.exec(bill ?? '') ?? []
  if (!year) throw new Reject('日期没有年份')
  return day(`${Number(year) - (month > last ? 1 : 0)}-${month}-${date}`)
}

/** A repayment prints only the name of the payer. A shop always has the letters of its country behind it. */
const repaid = (text: string, cents: number) => cents > 0 &&
  (/还款/.test(text) || /^\p{Script=Han}{2,4}$/u.test(text) && !/利息|费|返|奖|退|减免|积分|调整/.test(text))

/** Interest on money in the account has no card. It belongs to the only one of the bill. */
function named(rows: Row[]) {
  const cards = [...new Set(rows.map(row => row.account).filter(Boolean))]
  return cards.length === 1 ? rows.map(row => ({ ...row, account: cards[0] })) : rows
}

const table = tableProvider({
  id: 'boc-credit-csv', code: 'boc', bank: '中国银行', product: 'credit', proves: [],
  title: /中国银行信用卡[账帐]单/,
  columns: ['交易日', '银行记账日', '卡号后四位', '交易描述', '存入', '支出', '币种'],
  row(cell, top, line) {
    const bill = /信用卡[账帐]单[(（](\d{4}年\d{2}月)[)）]/.exec(top.text)?.[1]
    const [received, paid, party] = [cell('存入'), cell('支出'), cell('交易描述')]
    if (!received && !paid && /减免/.test(party)) return '减免年费，没有金额'
    const cents = inOut(received, paid)
    // bill-parser writes USD behind every row that is not in yuan, whatever the bill says.
    if (currency(cell('币种')) !== 'CNY') throw new Reject('这个 CSV 把所有外币都写成美元，看不出是哪种外币。请导入中国银行原来的 PDF 账单')
    const posted = cell('银行记账日')
    // From a bill without years, bill-parser gives one to the day of the payment only, and a wrong one in a December bill.
    const made = /^\d{2}\//.test(posted) ? cell('交易日').replace(/^\d{4}-(\d{2})-/, '$1/') : cell('交易日')
    return {
      line, date: dayOf(made, bill), postedAt: dayOf(posted, bill), cents, currency: 'CNY',
      account: cell('卡号后四位') && lastFour(cell('卡号后四位')), text: repaid(party, cents) ? { type: '还款', party: '', note: '' } : { type: '', party, note: '' },
    }
  },
  identity: ({ postedAt, text }) => [postedAt, text.type, text.party],
  role({ cents, text: { type, party } }) {
    if (cents > 0) return type ? 'card-repayment' : /利息/.test(party) ? 'interest' : /返现|奖励/.test(party) ? 'reward' : 'refund'
    return /年费|手续费|利息|违约金/.test(party) ? 'fee' : /^(?:财付通|支付宝|微信支付)/.test(party.normalize('NFKC')) ? 'wallet' : 'purchase'
  },
})

export default {
  ...table,
  parse(doc) {
    const parsed = table.parse(doc)
    return { ...parsed, rows: named(parsed.rows) }
  },
} satisfies Provider
