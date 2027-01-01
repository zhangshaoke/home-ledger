// The layout comes from bill-parser (Apache-2.0, third-party/bill-parser.txt), src/adapters/boc-credit at 3fbf237.
// The words of the bank come from double-entry-generator (Apache-2.0, third-party/double-entry-generator.txt),
// pkg/provider/boc at 97a4f65. The code is new.
import { Reject, type Pages, type Provider, type Row, type Total } from '../contract'
import { type Item, type Layout, piecesOf, printedAt, readTable, rowsOf, titled } from '../pages'
import { currency, day, inOut, lastFour, money } from '../values'

const title = /^中国银行信用卡[账帐]单[(（]\d{4}年\d{2}月[)）]$/
const layout: Layout = {
  columns: ['交易日', '银行记账日', '卡号后四位', '交易描述', '存入', '支出'],
  align: 'centre', lines: 'middle', first: /^(?:\d{4}-\d{2}-\d{2}|\d{2}\/\d{2})$/, reach: 35,
  // Some bills misspell the first word.
  heading: /^(?:Trans[ac]{2}tionDate|PostingDate|LastFour|Digits|ofCardNumber|Description|Deposit|Expenditure)$/,
  outside: () => false,
}
const plain = (item: Item) => item.text.normalize('NFKC').replace(/\s/g, '')
const foot = (item: Item) => item.y < 20 && /^(?:第\d+页\/共|\d+页)$/.test(plain(item))

/** A part of the bill, which can go on over several pages. */
interface Part { title: string; pages: Item[][] }
/** What stands before the first table, one table for each currency, and the points. A bill of several cards repeats them. */
function partsOf({ pages }: Pages) {
  const parts: Part[] = [{ title: '', pages: [] }]
  for (const { items } of pages) {
    parts[parts.length - 1].pages.push([])
    for (const item of piecesOf(items)) {
      if (foot(item)) continue
      const text = plain(item)
      if (/交易明细\/|^积分奖励计划|\(卡号:\d{4}\)$/.test(text)) parts.push({ title: text, pages: [[]] })
      else parts[parts.length - 1].pages.at(-1)!.push(item)
    }
  }
  return parts
}

/** 欠款931.61 and 欠款/DEBT 931.61 are owed, 存款 is not. */
function balance(text: string) {
  const [, word, amount] = /^(?:(欠款|存款)(?:\/[A-Z]+)?)?([\d,]+\.\d{2})$/i.exec(text) ?? []
  const cents = amount ? money(amount) : NaN
  if (Number.isNaN(cents) || !word && cents) throw new Reject('账户总览无法读取')
  return word === '欠款' ? -cents : cents
}

/** The line with the sums of one account: balance before, paid, received, balance after, and one more that does not matter here. */
function sumsOf(items: Item[], line: Item, booked: string): Total {
  const cells = items.filter(item => Math.abs(item.y - line.y) <= 1).sort((a, b) => a.x - b.x).map(plain)
  if (cells.length !== 5) throw new Reject('账户总览无法读取')
  const [before, out, into, after] = [balance(cells[0]), money(cells[1]), money(cells[2]), balance(cells[3])]
  if (before - out + into !== after) throw new Reject('账户总览自己对不上')
  return { currency: booked, in: into, out }
}

/** The table of one currency. Some bills print the sums of the account between the title and the table. */
function tableOf({ title, pages }: Part) {
  // 美元账户交易明细, or (USD)外币交易明细. Never a currency that is not printed.
  const [, code, name] = /^(?:\(([A-Z]{3})\))?(.+?)(?:账户)?交易明细\//.exec(title) ?? []
  if (!name) return
  const booked = currency(code ?? name)
  const above: Item[] = []
  const cells: string[][] = []
  let names: Item[] | undefined
  for (const items of pages) {
    if (!names && !items.some(item => plain(item) === layout.columns[0])) {
      above.push(...items)
      continue
    }
    const drawn = readTable(items, layout, names)
    names = drawn.names
    above.push(...drawn.top)
    cells.push(...drawn.rows)
  }
  const owed = above.find(item => /^[欠存]款\d/.test(plain(item)))
  return { cells: cells.map(row => [...row, booked]), sums: owed ? [sumsOf(above, owed, booked)] : [] }
}

/** The overview of a card, with a line for each account: 人民币/RMB, 外币/USD. */
const overview = ({ pages }: Part) => pages.flatMap(items => items.flatMap(item => {
  const [, code] = /^(?:人民币|外币)\/([A-Z]{3})$/.exec(plain(item)) ?? []
  return code ? [sumsOf(items.filter(other => other !== item), item, currency(code))] : []
}))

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

export default {
  id: 'boc-credit-pdf', code: 'boc', bank: '中国银行', product: 'credit', kind: 'pages', proves: ['totals'],
  // The title of a table names it, and the sums are printed for each.
  currencies: ['HKD', 'USD', 'EUR', 'GBP', 'JPY', 'AUD', 'CAD', 'CHF', 'NZD', 'SGD', 'THB'],
  detect: doc => titled(doc, title),
  parse(doc) {
    if (!titled(doc, title)) throw new Reject('账单格式无法识别')
    const bill = printedAt(piecesOf(doc.pages[0].items), /^中国银行信用卡[账帐]单[(（](\d{4}年\d{2}月)[)）]$/)
    const cells: string[][] = []
    const totals: Total[] = []
    for (const part of partsOf(doc)) {
      const table = tableOf(part)
      if (table) cells.push(...table.cells)
      for (const sums of table?.sums ?? overview(part)) {
        const same = totals.find(total => total.currency === sums.currency)
        if (same) Object.assign(same, { in: same.in + sums.in, out: same.out + sums.out })
        else totals.push(sums)
      }
    }
    const parsed = rowsOf(cells, { ...layout, columns: [...layout.columns, '币种'] }, (cell, line) => {
      const [received, paid, party] = [cell('存入'), cell('支出'), cell('交易描述')]
      if (!received && !paid && /减免/.test(party)) return '减免年费，没有金额'
      const cents = inOut(received, paid)
      return {
        line, date: dayOf(cell('交易日'), bill), postedAt: dayOf(cell('银行记账日'), bill), cents, currency: cell('币种'),
        account: cell('卡号后四位') && lastFour(cell('卡号后四位')), text: repaid(party, cents) ? { type: '还款', party: '', note: '' } : { type: '', party, note: '' },
      }
    })
    return { ...parsed, rows: named(parsed.rows), totals }
  },
  identity: ({ postedAt, text }) => [postedAt, text.type, text.party],
  role({ cents, text: { type, party } }) {
    if (cents > 0) return type ? 'card-repayment' : /利息/.test(party) ? 'interest' : /返现|奖励/.test(party) ? 'reward' : 'refund'
    return /年费|手续费|利息|违约金/.test(party) ? 'fee' : /^(?:财付通|支付宝|微信支付)/.test(party.normalize('NFKC')) ? 'wallet' : 'purchase'
  },
} satisfies Provider
