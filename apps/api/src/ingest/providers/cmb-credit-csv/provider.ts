// The names of the columns and the words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/cmb at 97a4f65. The code is new.
import { Reject } from '../contract'
import { tableProvider } from '../table'
import { day, lastFour, money } from '../values'

const title = /招商银行信用卡对账单.*?(\d{4})年(\d{2})月/

/** The day of 01/31 in the year of the latest month that it can be in. */
function dated(text: string, latest: string) {
  const [, month, date] = /^(\d{2})\/(\d{2})$/.exec(text) ?? []
  if (!month) throw new Reject('日期无法读取')
  return day(`${Number(latest.slice(0, 4)) - Number(`${month}-${date}` > latest.slice(5))}-${month}-${date}`)
}

export default tableProvider({
  id: 'cmb-credit-csv', code: 'cmb', bank: '招商银行', product: 'credit', proves: [], title,
  columns: ['交易日', '记账日', '交易摘要', '人民币金额', '卡号末四位', '交易地金额'],
  row(cell, top, line) {
    const [, year, month] = title.exec(top.text)!
    const postedAt = dated(cell('记账日'), `${year}-${month}-31`)
    // A bill has the days between two closings, so they are in its month or the one before.
    if ((Number(month) - Number(postedAt.slice(5, 7)) + 12) % 12 > 1) throw new Reject('记账日不在这个月的账单里')
    // The file prints what is owed, so money back is below zero.
    const cents = -money(cell('人民币金额'))
    if (!cents) return '金额是零'
    // It names the country of the shop, such as 8,000.00(CN), but not the currency. So another amount is only a note.
    const abroad = cell('交易地金额')
    const same = /^(-?[\d,.]+)(?:\(CN\))?$/.exec(abroad)?.[1] === cell('人民币金额')
    return {
      line, date: cell('交易日') ? dated(cell('交易日'), postedAt) : postedAt, postedAt, cents, currency: 'CNY', account: cell('卡号末四位') && lastFour(cell('卡号末四位')),
      text: { type: '', party: cell('交易摘要'), note: abroad && !same ? `交易地金额 ${abroad}` : '' },
    }
  },
  identity: ({ postedAt, text }) => [postedAt, text.party],
  role({ cents, text: { party } }) {
    if (cents > 0) return /还款/.test(party) ? 'card-repayment' : /返现|现金奖励/.test(party) ? 'reward' : 'refund'
    return /年费|手续费|利息|违约金/.test(party) ? 'fee' : /^(?:财付通|支付宝|微信支付)/.test(party.normalize('NFKC')) ? 'wallet' : 'purchase'
  },
})
