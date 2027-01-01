import { createHash } from 'node:crypto'
import { IntakeError, type BillRow, type Statement } from '../parser'
import { compact } from '../parsers/pdf'
import { Reject, type Doc, type Parsed, type Provider, type Role, type Row } from './contract'
import { type BankSource, isShop, providers, sourceOf, stored } from './index'
import type { Span } from './overlap'
import type { StoredFile, StoredProvider } from './stored'
import { addDays, isDay, maskNumbers } from './values'

/** The one provider that knows a file, or undefined. Two of them are a mistake in the code, and nothing is imported. */
export function find(doc: Doc, list = providers) {
  const found = list.filter(provider => provider.kind === doc.kind && provider.detect(doc))
  if (found.length > 1) throw new IntakeError(`这份账单同时符合多种格式：${found.map(item => item.id).join('、')}`)
  return found[0] as Provider | undefined
}

/** The same for the older formats, which are asked last, because the bill of a card is known by little more than the name of its bank. */
export const findStored = (file: StoredFile) => stored.find(item => item.kind === file.kind && item.detect(file))

/** The statement of an older format, with the days that it covers. A mail of one day covers none: its rows wait for the bill. */
export async function readStored(known: StoredProvider, file: StoredFile): Promise<Statement> {
  const statement = await known.read(file)
  if (known.product === 'wallet' || known.daily) return statement
  const source = known.source as BankSource
  return { ...statement, provider: { id: known.id, source, spans: storedSpans(source, statement.rows, statement.exportedAt) } }
}

/**
 * The days that a file of an older format covers, by its rows and the day until which it goes. So it is also known for files that
 * were stored before there were folders.
 */
export function storedSpans(source: BankSource, rows: BillRow[], exportedAt: string | null): Span[] {
  const credit = source.endsWith('_credit')
  const dayOf = (row: BillRow) => credit ? row.card!.postedAt : row.date.slice(0, 10)
  const days = rows.map(dayOf).sort()
  return [...grouped(rows, row => JSON.stringify([row.method, row.card?.currency ?? 'CNY'])).values()].map(([{ method, card }]) => {
    const from = days[0]
    // A bill is complete between its first and last day of booking. Its closing day can be a guess. A debit statement goes until the day it was made.
    const to = credit || !exportedAt ? days[days.length - 1] : exportedAt.slice(0, 10)
    return { account: method, currency: card?.currency ?? 'CNY', by: credit ? 'posted' : 'paid', from, to, wholeFrom: from, wholeTo: credit ? to : addDays(to, -1) }
  })
}

/** Whether a file prints no card number for some of its rows and nobody has said which card it is. */
export const needsCard = ({ source, rows }: Statement) => !isShop(source) && rows.some(row => row.origin && !row.method)

/**
 * The rows of a file, checked against everything it prints. Any doubt rejects the whole file.
 * card: the last four digits, as the owner said them, for the rows that print none. They are part of the identity of a row.
 */
export function read(provider: Provider, doc: Doc, card = ''): Statement {
  const { product, proves } = provider
  if (product !== 'debit' && product !== 'credit' && product !== 'shop') throw new IntakeError('暂不支持这类账单')
  const parsed = provider.parse(doc)
  const asked = new Set<number>()
  if (card && product !== 'shop') parsed.rows = parsed.rows.map(row => {
    if (row.account) return row
    asked.add(row.line)
    return { ...row, account: card }
  })
  if (!parsed.rows.length) throw new Reject('账单里没有流水')
  checkLines(parsed, doc)
  checkRows(parsed, provider)
  const order = checkBalances(parsed, proves.includes('balance'))
  checkTotals(parsed, proves.includes('totals'))
  checkCount(parsed, proves.includes('count'))
  // Oldest first, so that equal rows of one day are counted the same way in every file.
  const rows = order < 0 ? [...parsed.rows].reverse() : parsed.rows
  const spans = spansOf(parsed, product === 'credit' && rows.every(row => row.postedAt) ? 'posted' : 'paid')
  const last = spans.map(span => span.to).sort().at(-1)!
  return {
    source: sourceOf(provider), exportedAt: parsed.period?.to ?? last, rows: billRows(provider, rows, asked, parsed.holder),
    parsed: rows.length, skipped: parsed.excluded.length, rejected: 0, headerTotal: null, coverageNote: null,
    provider: { id: provider.id, source: sourceOf(provider), spans },
    ...(product === 'debit' && proves.includes('balance') && balancesOf(rows, spans)),
  }
}

const at = (line: number) => `第 ${line} 行`

function checkLines({ rows, excluded, frame }: Parsed, doc: Doc) {
  const lines = [...rows.map(row => row.line), ...excluded.map(item => item.line), ...frame]
  const seen = new Set<number>()
  for (const line of lines) {
    if (!Number.isInteger(line) || line < 1 || seen.has(line)) throw new Reject(`${at(line)}被读了两次`)
    seen.add(line)
  }
  // The pieces of a PDF have no lines to count. Its totals or balances have to show that nothing is missing.
  if (doc.kind === 'pages') return
  for (let line = 1; line <= doc.rows.length; line++) if (!seen.has(line)) throw new Reject(`${at(line)}没有读懂`)
  if (seen.size > doc.rows.length) throw new Reject('读出的行比文件里多')
}

function checkRows({ rows, period, exportedAt }: Parsed, { product, currencies = [] }: Provider) {
  const accounts = new Set(['CNY', ...(product === 'credit' ? ['USD'] : []), ...currencies])
  if (period && (!isDay(period.from) || !isDay(period.to) || period.from > period.to)) throw new Reject('账单的起止日期无法读取')
  if (exportedAt !== undefined && !isDay(exportedAt)) throw new Reject('账单的导出日期无法读取')
  for (const row of rows) {
    const wrong = (what: string) => new Reject(`${at(row.line)}：${what}`)
    if (!isDay(row.date) || row.postedAt !== undefined && !isDay(row.postedAt)) throw wrong('日期无法读取')
    if (row.time !== undefined && !/^(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d$/.test(row.time)) throw wrong('时间无法读取')
    if (!Number.isSafeInteger(row.cents) || !row.cents || row.balance !== undefined && !Number.isSafeInteger(row.balance) ||
      row.original && !Number.isSafeInteger(row.original.cents)) throw wrong('金额无法读取')
    if (!/^(?:\d{4})?$/.test(row.account) || row.peer !== undefined && !/^\d{4}$/.test(row.peer)) throw wrong('卡号无法读取')
    if (!accounts.has(row.currency)) throw wrong('暂不支持这种币种的账户')
    if (product === 'shop' ? row.account || !row.paid : row.paid || row.order || row.refunded) throw wrong('付款方式无法读取')
    // A bill counts by the day of the booking. A payment in it can be older.
    const counted = product === 'credit' ? row.postedAt : row.date
    if (period && ((counted ?? period.from) < period.from || (counted ?? row.date) > period.to)) throw wrong('日期不在账单的起止日期内')
  }
}

const accountOf = (row: Row) => JSON.stringify([row.account, row.currency])
function grouped<T>(items: T[], key: (item: T) => string) {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...groups.get(key(item)) ?? [], item])
  return groups
}

/** 1 if the oldest row comes first, -1 if the newest one does. */
function checkBalances({ rows }: Parsed, needed: boolean) {
  const printed = rows[0].date <= rows[rows.length - 1].date ? 1 : -1
  const missing = rows.find(row => row.balance === undefined)
  if (missing && (needed || rows.some(row => row.balance !== undefined))) throw new Reject(`${at(missing.line)}：没有余额`)
  if (missing) return printed
  const groups = [...grouped(rows, accountOf).values()]
  const broken = (order: number) => groups.flatMap(group => group.slice(1).flatMap((row, i) => {
    const [before, after] = order > 0 ? [group[i], row] : [row, group[i]]
    return before.balance! + after.cents === after.balance ? [] : [after.line]
  }))
  const [forward, backward] = [broken(1), broken(-1)]
  // A few rows can fit both ways. Then the days decide.
  const order = !forward.length && !backward.length ? printed : forward.length <= backward.length ? 1 : -1
  const [line] = order > 0 ? forward : backward
  if (line) throw new Reject(`${at(line)}：余额和上一笔对不上，文件可能不完整`)
  return order
}

function checkTotals({ rows, totals }: Parsed, needed: boolean) {
  if (!totals) {
    if (needed) throw new Reject('没有找到合计，文件可能不完整')
    return
  }
  const currencies = totals.map(total => total.currency)
  if (new Set(currencies).size < currencies.length || rows.some(row => !currencies.includes(row.currency))) throw new Reject('合计和流水的币种对不上')
  for (const { currency, ...total } of totals) {
    const own = rows.filter(row => row.currency === currency).map(row => row.cents)
    const sum = (sign: number) => own.reduce((sum, cents) => cents * sign > 0 ? sum + Math.abs(cents) : sum, 0)
    if (sum(1) !== total.in || sum(-1) !== total.out) throw new Reject('流水加起来和账单的合计不相等，文件可能不完整')
  }
}

function checkCount({ rows, excluded, count }: Parsed, needed: boolean) {
  if (count === undefined) {
    if (needed) throw new Reject('没有找到总笔数，文件可能不完整')
  } else if (count !== rows.length + excluded.length) throw new Reject('笔数和账单写的不一样，文件可能不完整')
}

function spansOf({ rows, period, exportedAt }: Parsed, by: Span['by']): Span[] {
  return [...grouped(rows, accountOf).values()].map(group => {
    const days = group.map(row => by === 'posted' ? row.postedAt! : row.date).sort()
    // The period counts by the day of the booking. Without that day in the rows, a payment can be older.
    const from = [period?.from ?? days[0], days[0]].sort()[0]
    const to = period?.to ?? days[days.length - 1]
    return { account: group[0].account, currency: group[0].currency, by, from, to,
      wholeFrom: period?.from ?? addDays(from, 1), wholeTo: period && exportedAt && exportedAt > to ? to : addDays(to, -1) }
  })
}

/** The printed balances at the end of every complete day, for one account in yuan and for every account in another currency. */
function balancesOf(rows: Row[], spans: Span[]): Pick<Statement, 'balances' | 'foreignBalances'> {
  const own = (span: Span) => {
    const whole = rows.filter(row => row.account === span.account && row.currency === span.currency && row.date >= span.wholeFrom && row.date <= span.wholeTo)
    return span.account && whole.length ? [{
      last4: span.account, from: span.wholeFrom, to: addDays(span.wholeTo, 1), opening: whole[0].balance! - whole[0].cents,
      closing: whole.map(row => ({ date: row.date, cents: row.balance! })),
    }] : []
  }
  const yuan = spans.filter(span => span.currency === 'CNY')
  const [balances] = yuan.length === 1 ? own(yuan[0]) : []
  const foreignBalances = spans.filter(span => span.currency !== 'CNY').flatMap(span => own(span).map(item => ({ ...item, currency: span.currency })))
  return { ...(balances && { balances }), ...(foreignBalances.length && { foreignBalances }) }
}

const incoming = new Set<Role>(['salary', 'interest', 'housing-fund', 'reward', 'refund'])
const outgoing = new Set<Role>(['purchase', 'insurance', 'loan', 'fee'])
const repayments = new Set<Role>(['card-repayment', 'other-repayment'])
/** The role of a row, unless the direction of the money contradicts it. */
function roleOf(provider: Provider, row: Row): Role {
  const role = provider.role(row)
  const into = row.cents > 0
  if ((into ? outgoing : incoming).has(role)) return 'unknown'
  if (repayments.has(role) && into !== (provider.product === 'credit')) return 'unknown'
  return role
}

const returned = (cents: number | undefined) => cents ? `（已退款 ${(cents / 100).toFixed(2)}）` : ''

// Names of people stay on this machine. So does everything that could be one.
const named = new Set<Role>(['person', 'own-transfer', 'loan', 'housing-fund', 'deposit', 'unknown'])

const plain = (value: string | number | undefined) => typeof value === 'string' ? maskNumbers(compact(value.normalize('NFKC'))) : value ?? null

function billRows(provider: Provider, rows: Row[], asked: Set<number>, holder = ''): BillRow[] {
  const name = compact(holder.normalize('NFKC'))
  const own = name.length > 1 ? new RegExp([...name].map(c => c.replace(/[\\^$.*+?()[\]{}|/]/, '\\$&')).join('\\s*'), 'gu') : undefined
  const scrub = (text: string) => {
    const masked = maskNumbers(text).trim()
    return own ? masked.replace(own, '本人') : masked
  }
  const occurrences = new Map<string, number>()
  return rows.map(row => {
    const identity = JSON.stringify([row.account, row.date, row.cents, row.currency, ...provider.identity(row).map(plain)])
    const occurrence = (occurrences.get(identity) ?? 0) + 1
    occurrences.set(identity, occurrence)
    const role = roleOf(provider, row)
    const text = { type: scrub(row.text.type), party: scrub(row.text.party), note: scrub(row.text.note) }
    const shop = provider.product === 'shop'
    return {
      providerId: createHash('sha256').update(`${identity}${occurrence}`).digest('hex'), originalId: '', merchantRef: row.order ?? '',
      date: row.time ? `${row.date} ${row.time}` : row.date, type: text.type, status: 'posted', method: shop ? scrub(row.paid!) : row.account,
      counterparty: text.party, description: shop ? (text.note || text.party) + returned(row.refunded) : [text.type, text.note].filter(Boolean).join(' ') || text.party,
      direction: row.cents < 0 ? '支出' : '收入', cents: Math.abs(row.cents), fee: 0,
      private: provider.product !== 'credit' && named.has(role),
      card: { currency: row.currency, postedAt: row.postedAt ?? row.date,
        ...(row.original && { originalCurrency: row.original.currency, originalCents: Math.abs(row.original.cents) }) },
      ...(row.peer && { peer: row.peer }), ...(row.balance !== undefined && { balance: row.balance }),
      role, origin: { provider: provider.id, line: row.line, ...(asked.has(row.line) && { asked: true as const }) },
    }
  })
}
