import { accountLabel } from '../../ingest/people'
import { sharesAt } from '../investments/valuation'
import type { readBooks } from '../journal/compare'
import { JournalLedger } from '../journal/figures'
import { groupOf, isTransit, LedgerMetrics, monthRange } from '../metrics/ledger'
import { clearingOf, linkedOf } from '../investments/source'
import { beancount, other } from './beancount'

interface Posting { day: string; account: string; units: bigint; commodity: string; cents: bigint; currency: string }
const account = String.raw`(?:Assets|Liabilities|Equity|Income|Expenses)(?::[A-Z0-9][\p{L}\p{Nd}-]*)+`
const commodity = String.raw`[A-Z][A-Z0-9'._-]*[A-Z0-9]`
const number = String.raw`-?\d+(?:\.\d+)?`
const text = String.raw`"(?:[^"\\\p{Cc}]|\\["\\])*"`
const line = (source: string) => new RegExp(`^${source}$`, 'u')
const day = String.raw`(\d{4}-\d{2}-\d{2})`
const forms = {
  open: line(`${day} open (${account})`), commodity: line(`${day} commodity (${commodity})`), head: line(`${day} [*!] ${text} ${text}`),
  balance: line(`${day} balance (${account}) (${number}) ~ 0(?:\\.00)? (${commodity})`), meta: line(` {2,4}[a-z][a-z-]*: (?:(${text})|TRUE)`),
  posting: line(`  (${account}) (${number}) (${commodity})(?: @@ (\\d+\\.\\d{2}) ([A-Z]{3}))?`), rest: line(`|;.*|option ${text} ${text}`),
}
/** Numbers of the file as whole ten-thousandths. */
const scaled = (value: string) => {
  const [whole, fraction = ''] = value.replace('-', '').split('.')
  return BigInt(whole + fraction.padEnd(4, '0')) * (value.startsWith('-') ? -1n : 1n)
}
const plain = (value: string) => value.slice(1, -1).replace(/\\(.)/g, '$1')

/** Reads an export as Beancount does, as far as it is needed here, and complains about what Beancount would not take. */
export function readBack(file: string) {
  const faults: string[] = []
  const postings: Posting[] = []
  const names = new Map<string, string>()
  const opened = new Set<string>()
  const checks: { day: string; account: string; units: bigint; commodity: string }[] = []
  let entry: { day: string; sums: Map<string, bigint> } | undefined
  let last = ''
  const close = () => {
    if (entry && [...entry.sums.values()].some(sum => sum !== 0n)) faults.push(`not zero on ${entry.day}`)
    entry = undefined
  }
  for (const row of file.split('\n')) {
    let found
    if ((found = forms.head.exec(row))) {
      close()
      entry = { day: found[1], sums: new Map() }
    } else if ((found = forms.posting.exec(row)) && entry) {
      const [, name, units, unit, price, currency] = found
      const own = scaled(units)
      const cents = price === undefined ? own : scaled(price) * (own < 0n ? -1n : 1n)
      entry.sums.set(currency ?? unit, (entry.sums.get(currency ?? unit) ?? 0n) + cents)
      postings.push({ day: entry.day, account: name, units: own, commodity: unit, cents: cents / 100n, currency: currency ?? unit })
      if (!opened.has(name)) faults.push('not open: ' + name)
    } else if ((found = forms.open.exec(row)) || (found = forms.commodity.exec(row))) {
      if (opened.has(found[2])) faults.push('opened twice: ' + found[2])
      opened.add(found[2])
      last = found[2]
    } else if ((found = forms.meta.exec(row))) {
      if (!entry) names.set(last, plain(found[1]))
    } else if ((found = forms.balance.exec(row))) {
      close()
      checks.push({ day: found[1], account: found[2], units: scaled(found[3]), commodity: found[4] })
      if (!opened.has(found[2])) faults.push('not open: ' + found[2])
    } else if (!forms.rest.test(row)) faults.push('not understood: ' + row)
  }
  close()
  for (const check of checks) {
    const held = postings.reduce((sum, item) => item.day < check.day && item.account === check.account && item.commodity === check.commodity ? sum + item.units : sum, 0n)
    if (held !== check.units) faults.push(`balance of ${check.account} on ${check.day}: ${held} instead of ${check.units}`)
  }
  return { faults, postings, names, checks }
}

type Moment = Awaited<ReturnType<typeof readBooks>>
const total = (sums: Map<string, bigint>, key: string, value: bigint) => { if (value) sums.set(key, (sums.get(key) ?? 0n) + value) }
const shown = (sums: Map<string, bigint>) => [...sums].filter(([, value]) => value !== 0n).map(([key, value]) => `${key} ${value}`).sort()

/** The export says what the page says: every month, every category total, every account and every holding. By the sums of 1.0, which know no journal. */
export function expectSameExport(books: Moment) {
  const { faults, postings, names } = readBack(beancount(books, 'test'))
  expect(faults).toEqual([])
  expect([...names.values()].filter(name => name === other)).toEqual([])
  const now = new JournalLedger(books)
  const old = new LedgerMetrics(books.rows, books.legs, books.accounts, books.snapshots, new Set(linkedOf(books.links)), clearingOf(books))
  const [page, file] = [new Map<string, bigint>(), new Map<string, bigint>()]
  for (const month of new Set(books.rows.map(row => row.date.slice(0, 7)))) {
    const range = monthRange(month)
    for (const kind of ['income', 'expense'] as const) total(page, `${month} ${kind}`, old.counted(range, kind).reduce((sum, { money }) => sum + money, 0n))
  }
  for (const { day, account, cents, currency } of postings) {
    if (currency !== 'CNY' || names.get(account) === '投资收益') continue
    if (account.startsWith('Income:')) total(file, `${day.slice(0, 7)} income`, -cents)
    if (account.startsWith('Expenses:')) total(file, `${day.slice(0, 7)} expense`, cents)
  }
  const unknown = new Set<string>()
  for (const account of books.accounts) {
    if (isTransit(account) || groupOf(account) === 'invest') continue
    // The sums of 1.0 know no loan. What a payment did to it is read from the page of today.
    const { cents } = (groupOf(account) === 'loan' ? now : old).balanceAt(account, books.today) as { cents: number | null }
    if (cents === null) unknown.add(accountLabel(account))
    else total(page, `${accountLabel(account)} ${account.currency}`, BigInt(cents))
  }
  const own = new Set(books.accounts.filter(account => !isTransit(account)).map(account => `${accountLabel(account)} ${account.currency}`))
  for (const { day, account, cents, commodity, currency } of postings) {
    const key = `${names.get(account)} ${currency}`
    if (day <= books.today && /^(?:Assets|Liabilities)/.test(account) && commodity === currency && own.has(key) && !unknown.has(names.get(account)!)) total(file, key, cents)
  }
  for (const { security: { name }, trades } of books.positions) total(page, `units of ${name.trim()}`, sharesAt(trades, '9999'))
  for (const { commodity, currency, units } of postings) if (commodity !== currency) total(file, `units of ${names.get(commodity)}`, units)
  expect(shown(file)).toEqual(shown(page))
}
