// The layout comes from bill-parser (Apache-2.0, third-party/bill-parser.txt), src/adapters/bocom-credit at 3fbf237.
// The words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/bocom_credit at 97a4f65. The code is new.
import { Reject, type Doc, type Mail, type Parsed, type Provider, type Total } from '../contract'
import { currency, day, lastFour, money } from '../values'

const columns = ['交易日期', '记账日期', '交易说明', '交易币种/金额', '入账币种/金额']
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

const isHeader = (cells: string[]) => cells.length === columns.length && columns.every((name, i) => cells[i] === name)
const fits = (doc: Doc): doc is Mail => doc.kind === 'mail' && /交通银行信用卡/.test(doc.text) && doc.rows.some(isHeader)
const accounts: Record<string, string> = { 人民币账户: 'CNY', 美元账户: 'USD' }

/** 人民币账户, owed now, owed before, repaid and returned, principal, fees, interest. An account without a bill has dashes. */
function sumsOf(cells: string[]): Total | undefined {
  const [name, ...amounts] = cells.filter(Boolean)
  if (!accounts[name] || amounts.length !== 6) return
  if (amounts.every(text => text === '---')) return { currency: accounts[name], in: 0, out: 0 }
  const [now, before, into, ...out] = amounts.map(money)
  const sum = out.reduce((sum, cents) => sum + cents, 0)
  if (before - into + sum !== now) throw new Reject('账单的应还款额自己对不上')
  return { currency: accounts[name], in: into, out: sum }
}

export default {
  id: 'bocom-credit-mail', code: 'bocom', bank: '交通银行', product: 'credit', kind: 'mail', proves: ['totals'],
  detect: fits,
  parse(doc) {
    if (!fits(doc)) throw new Reject('账单格式无法识别')
    const result: Parsed & { totals: Total[] } = { rows: [], excluded: [], frame: [], totals: [] }
    const main = /卡号[:：]\s*([\d*]{12,})/.exec(doc.text)?.[1]
    const [, from, to] = /账单周期[:：]\s*(\d{4}\/\d{2}\/\d{2})\s*-\s*(\d{4}\/\d{2}\/\d{2})/.exec(doc.text) ?? []
    if (!main || !from) throw new Reject('账单没有印卡号或账单周期')
    // There are two tables with the same columns: money that came back, and money that was paid.
    let sign = 0
    let table: { sign: number; card: string; currency?: string } | undefined
    for (const [i, cells] of doc.rows.entries()) {
      const line = i + 1
      const text = cells.filter(Boolean).join(' ')
      try {
        const sums = sumsOf(cells)
        const card = /^(?:主卡|附属卡|副卡)\s*卡号末四位\s*(\d{4})$/.exec(text)?.[1]
        const account = accounts[text.replace(/明细$/, '')]
        if (sums) result.totals.push(sums)
        else if (isHeader(cells)) {
          if (!sign) throw new Reject('不知道这张表是支出还是收入')
          table = { sign, card: lastFour(main) }
          sign = 0
        } else if (table && card) table.card = card
        else if (table && account) table.currency = account
        else if (/^\d{4}-\d{2}-\d{2}/.test(text) && cells.length > 2) {
          if (!table?.currency || cells.length !== columns.length) throw new Reject('这一行不在明细表里')
          const text = described(cells[2])
          const [charged, booked] = [amount(cells[3]), amount(cells[4])]
          if (booked.currency !== table.currency) throw new Reject('币种和账户不一样')
          if ((table.sign > 0 ? paid : received).test(text.type)) throw new Reject('交易类型和所在的表不一致')
          result.rows.push({
            line, date: day(cells[0]), postedAt: day(cells[1]), cents: table.sign * booked.cents, currency: booked.currency, account: table.card,
            ...(charged.currency !== booked.currency && { original: { currency: charged.currency, cents: table.sign * charged.cents } }), text,
          })
          continue
        } else {
          table = undefined
          if (/以下是您的还款、退货及费用返还明细/.test(text)) sign = 1
          if (/以下是您的消费、取现及其他费用明细/.test(text)) sign = -1
        }
        result.frame.push(line)
      } catch (error) {
        if (!(error instanceof Reject)) throw error
        throw new Reject(`第 ${line} 行：${error.message}`)
      }
    }
    return { ...result, period: { from: day(from), to: day(to) }, holder: /尊敬的(.+?)(?:先生|女士)/.exec(doc.text)?.[1] }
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
} satisfies Provider
