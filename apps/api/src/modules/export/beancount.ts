import type { AccountGroupKey } from '@ledger/shared'
import { accountLabel } from '../../ingest/people'
import { nodes } from '../categories/taxonomy'
import { shiftDay } from '../investments/dates'
import { decimal } from '../investments/numbers'
import { sharesAt } from '../investments/valuation'
import { begin, journal, type Books, type Entry, type Equity, type Line } from '../journal/journal'
import { groupNames, groupOf, isTransit } from '../metrics/ledger'

/** Where each group of accounts stands. A loan is a debt as soon as there is one. */
const roots: Record<AccountGroupKey | 'loan', 'Assets' | 'Liabilities'> = { bank: 'Assets', platform: 'Assets', invest: 'Assets', credit: 'Liabilities', loan: 'Liabilities' }
type LoanPlace = 'loan_repaid' | 'loan_start' | 'loan_open'
const places: Record<Equity | LoanPlace, string> = {
  opening: '期初', difference: '余额差额', left: '账本以外', unknown_account: '账户不明', by_hand: '手动账户的收支', by_hand_transfer: '手动账户的转账',
  timing: '跨日付款', loan_principal: '还贷款本金', loan_repaid: '贷款已还本金', loan_start: '贷款期初', loan_open: '贷款未解释的变化',
  shares: '份额调整', unlinked_trade: '没有对应流水的交易', funds: '基金在途未解释', open: '未平',
}
/** What a later version adds and nobody has named here. */
export const other = '未归类'
const trades: Record<string, string> = { opening: '期初持仓', buy: '买入', sell: '卖出', dividend: '分红', reinvest: '红利再投', adjustment: '份额调整' }
const titles: Record<string, string> = {
  opening: '期初余额', difference: '余额和流水的差额', left: '另一边不在账本里', funds: '基金在途里没有交易解释的钱',
  loan_start: '贷款期初', loan_payment: '贷款还款', loan_correction: '核对剩余本金',
}

const head = (version: string, day: string) => `; 家庭账本导出的全部账目，Home Ledger ${version}，${day}
; 可以用 Beancount 3 检查，用 Fava 查看。里面的名字、金额和说明都没有加密，请放在安全的地方。
;
; 名字开头的 C 是 Beancount 的要求，中文不能放在最前面。完整的名字在 name 里。
; 每条 balance 是一次已知的余额，一分钱不差才算对。
; 基金和股票按移动平均成本记总价，没有分批，所以 Beancount 自己按批次算的盈亏不适用。cost-unknown 表示成本从这里开始不准。
; 标 ! 的账两边不平，差额在「未平」里。
; 已隐藏的流水只有金额，没有名字。
; 不含原始账单、待处理、备注和规则。这个文件不能导回账本，也不能代替备份。
`

/** Text for Beancount: one line, without what only a terminal understands. */
const quoted = (text: string) => `"${text.replace(/[\p{Cc}\p{Cs}\u2028\u2029]+/gu, ' ').replace(/ {2,}/g, ' ').trim().replace(/[\\"]/g, '\\$&')}"`
/** A part of the name of an account begins with a capital letter or a digit and holds letters, digits and hyphens. */
export function part(name: string) {
  const text = name.normalize('NFC').replace(/[^\p{L}\p{Nd}]+/gu, '-').replace(/^-+|-+$/g, '')
  return /^[A-Z0-9]/.test(text) ? text : 'C' + text
}
/** The code of a currency or security. */
export function code(text: string) {
  const clean = text.toUpperCase().replace(/[^A-Z0-9.]+/g, '-').replace(/[^A-Z0-9]+$/, '')
  return /^[A-Z]/.test(clean) ? clean : 'X' + clean
}
export function money(cents: bigint) {
  const size = (cents < 0n ? -cents : cents).toString().padStart(3, '0')
  return `${cents < 0n ? '-' : ''}${size.slice(0, -2)}.${size.slice(-2)}`
}

/** Gives every place one name of its own. Two places with the same name get a number. */
class Names {
  private readonly used = new Set<string>()
  private readonly names = new Map<string, { text: string; title: string }>()

  constructor(private readonly write: (title: string[]) => string) {}

  of(key: string, title: () => string[]) {
    const known = this.names.get(key)
    if (known) return known.text
    const parts = title()
    const base = this.write(parts)
    let text = base
    for (let number = 2; this.used.has(text); number++) text = `${base}-${number}`
    this.used.add(text)
    this.names.set(key, { text, title: parts.at(-1)! })
    return text
  }

  all() { return [...this.names.values()].sort((a, b) => a.text < b.text ? -1 : 1) }
}

/**
 * The whole journal as a text for Beancount, with every known balance as a check.
 * For the owner only: it holds all names and amounts in plain text. Hidden payments keep their amounts and lose their names.
 */
export function beancount(books: Books, version: string, entries = journal(books)): string {
  const rows = new Map(books.rows.map(row => [row.id, row]))
  const positions = new Map(books.positions.map(position => [position.id, position]))
  const tradeOf = new Map(books.positions.flatMap(position => position.trades.map(trade => [trade.id, { position, trade }])))
  const accounts = new Map(books.accounts.map(account => [account.id, account]))
  const names = new Names(([root, ...parts]) => [root, ...parts.map(part)].join(':'))
  const codes = new Names(([, text]) => code(text))

  const accountName = (id: string) => names.of('account ' + id, () => {
    const account = accounts.get(id)!
    const group = groupOf(account)
    // The stored group can be one of a later version.
    return [roots[group] ?? 'Assets', groupNames[group] ?? other, accountLabel(account)]
  })
  const security = (id: string) => {
    const { security: { market, code, name } } = positions.get(id)!
    return codes.of(`${market} ${code}`, () => ['', `${market}.${code}`, name])
  }
  const place = (line: Line, entry: Entry) => {
    switch (line.book) {
      case 'account': return accountName(line.id)
      case 'transit': return names.of('transit', () => ['Assets', '在途'])
      case 'holding': return accountName(positions.get(line.id)!.accountId)
      case 'gain': return names.of('gain', () => ['Income', '投资收益'])
      case 'equity': return names.of('equity ' + line.id, () => ['Equity', places[line.id] ?? other])
      default: {
        const key = line.id || (entry.kind === 'fee' ? '手续费' : '待分类')
        return names.of(`${line.book} ${key}`, () => {
          const node = nodes.get(line.id)
          const path = node ? node.root.id === node.id ? [node.name] : [node.root.name, node.name] : [key]
          return [line.book === 'income' ? 'Income' : 'Expenses', ...path]
        })
      }
    }
  }
  // In the order of the ids, so that a new account does not change the name of an old one.
  for (const id of [...accounts.keys()].sort()) if (!isTransit(accounts.get(id)!)) accountName(id)

  const posting = (line: Line, entry: Entry) => {
    const name = place(line, entry)
    const value = `${money(line.cents)} ${code(line.currency)}`
    if (line.book === 'holding' && line.shares) {
      const units = `  ${name} ${decimal(line.shares)} ${security(line.id)} @@ `
      // The total price has no sign, it follows the units.
      return line.cents * line.shares >= 0n ? [units + `${money(line.cents < 0n ? -line.cents : line.cents)} ${code(line.currency)}`]
        : [units + `0.00 ${code(line.currency)}`, `  ${name} ${value}`]
    }
    // An account kept by hand has no line of its own.
    const owner = line.book === 'equity' && line.of && (line.id === 'by_hand' || line.id === 'by_hand_transfer') ? accounts.get(line.of) : undefined
    return [`  ${name} ${value}`, ...owner ? [`    account: ${quoted(accountLabel(owner))}`] : []]
  }
  const days = new Map<string, string[]>()
  const add = (day: string, ...lines: string[]) => {
    const list = days.get(day)
    if (list) list.push(...lines)
    else days.set(day, lines)
  }

  const moments = entries.filter(entry => entry.lines.length).map(entry => ({ entry, at: entry.lines.reduce((first, { at }) => at < first ? at : first, entry.lines[0].at) }))
  // What was there before the books stands on the day before their first one.
  const first = [...moments.map(({ entry }) => entry.day), ...books.snapshots.map(item => item.effectiveAt.slice(0, 10))]
    .reduce((first, day) => day !== begin && day < first ? day : first, books.today)
  const start = shiftDay(first, -1)
  const dayOf = (day: string) => day === begin ? start : day

  for (const line of balances(books, entries)) add(line.day, `${line.day} balance ${accountName(line.account)} ${money(line.cents)} ~ 0.00 ${code(line.currency)}`)
  for (const { id, accountId, trades } of books.positions) {
    const last = trades.reduce((last, { date }) => date > last ? date : last, '')
    if (!last || !trades.some(trade => trade.shares)) continue
    const day = shiftDay(last, 1)
    add(day, `${day} balance ${accountName(accountId)} ${decimal(sharesAt(trades, last))} ~ 0 ${security(id)}`)
  }
  for (const { entry } of moments.sort((a, b) => a.at < b.at ? -1 : a.at > b.at ? 1 : a.entry.id < b.entry.id ? -1 : 1)) {
    const row = rows.get(entry.origin.id)
    const held = tradeOf.get(entry.origin.id)
    const title = titles[entry.kind] ?? (held ? `${trades[held.trade.type] ?? other} ${held.position.security.name}` : entry.kind)
    const [payee, text] = !row || titles[entry.kind] ? ['', title] : row.hidden ? ['', '已隐藏的流水'] : [row.counterparty, row.description]
    const open = entry.lines.some(line => line.book === 'equity' && line.id === 'open')
    add(dayOf(entry.day), '', `${dayOf(entry.day)} ${open ? '!' : '*'} ${quoted(payee)} ${quoted(text)}`, ...entry.unpriced ? ['  cost-unknown: TRUE'] : [],
      ...entry.lines.flatMap(line => posting(line, entry)))
  }

  const body = [...days].sort(([a], [b]) => a < b ? -1 : 1).flatMap(([, lines]) => lines)
  return [head(version, books.today), 'option "title" "家庭账本"', 'option "operating_currency" "CNY"', '',
    ...codes.all().flatMap(({ text, title }) => [`${start} commodity ${text}`, `  name: ${quoted(title)}`]),
    ...names.all().flatMap(({ text, title }) => [`${start} open ${text}`, `  name: ${quoted(title)}`]),
    ...body[0] === '' ? [] : [''], ...body, ''].join('\n')
}

/** Every known balance, on the morning after. What came later on its day is added, because Beancount knows no times. */
function balances({ accounts, snapshots }: Books, entries: Entry[]) {
  const later = new Map<string, Line[]>()
  for (const { lines } of entries) for (const line of lines) if (line.book === 'account') {
    const key = `${line.id} ${line.at.slice(0, 10)}`
    later.set(key, [...later.get(key) ?? [], line])
  }
  const shown = new Map(accounts.filter(account => !isTransit(account) && groupOf(account) !== 'invest').map(account => [account.id, account]))
  const last = new Map<string, { account: string; day: string; cents: bigint; currency: string }>()
  for (const { accountId, effectiveAt, balanceCents } of snapshots) {
    const account = shown.get(accountId)
    if (!account) continue
    const day = effectiveAt.slice(0, 10)
    const key = `${accountId} ${day}`
    last.set(key, { account: accountId, day: shiftDay(day, 1), currency: account.currency,
      cents: (later.get(key) ?? []).reduce((sum, { at, cents, currency }) => at > effectiveAt && currency === account.currency ? sum + cents : sum, balanceCents) })
  }
  return [...last.values()]
}
