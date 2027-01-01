import type { Amount, PartialReason, TransactionView } from '@ledger/shared'
import { Prisma, type PrismaClient } from '../../generated/client'
import { isWallet } from '../../ingest/login-accounts'
import { isDebit } from '../../ingest/parsers/debit'
import { loginNames } from '../../ingest/people'
import { bankInterest, organizationName, personName, withoutPrefix } from '../categories/person-name'
import { directEvidence, personalCardName, sharedEvidence } from '../categories/privacy'
import { shiftDay } from '../investments/dates'
import { fundName } from '../investments/funds'
import { type LedgerMetrics, shanghaiToday } from '../metrics/metrics.service'

export type Range = { from: string; to: string }

/** Yuan as decimal text. */
export function yuan(cents: number) {
  const absolute = BigInt(Math.abs(cents))
  return `${cents < 0 ? '-' : ''}${absolute / 100n}.${String(absolute % 100n).padStart(2, '0')}`
}
export const yuanOrNull = (cents: number | null) => cents === null ? null : yuan(cents)
export const percent = (rate: number | null, signed = false) =>
  rate === null ? null : `${signed && rate > 0 ? '+' : ''}${(rate * 100).toFixed(1)}%`

const reasonTexts: Record<PartialReason, string> = {
  unresolved_rows: 'Some imported rows have an unclear status or paying account, so they may be missing or counted wrongly.',
  unmatched_candidates: 'Some rows may be duplicates of each other or lack their other account. The owner has not decided yet.',
  unverified_account: 'An account has no real balance for that date, or its balance still needs checking.',
  missing_price: 'A holding has no price for that date.',
  foreign_liability: 'Foreign currency amounts without a known yuan value are left out.',
  foreign_unbilled: 'Card payments in a foreign currency are left out until the card statement brings their yuan amount.',
  investments_missing: 'No investment holdings are recorded.',
  unlinked_trade: 'An investment trade is not linked to the cash that paid for it.',
  open_entry: 'The two sides of a payment do not add up to zero. list_open_questions names it.',
  loan_not_counted: 'The owner typed what is left of a loan for a later day only. Before it the debt is not counted, so net worth looks higher.',
}

type Gap = { reason: string; detail: string; affects: string[] }

/** Collects why figures are incomplete while they are written into an answer. */
export class Gaps {
  private readonly items = new Map<string, Gap>()

  add(reason: string, detail: string, ...affects: string[]) {
    const key = reason + detail
    const gap = this.items.get(key) ?? { reason, detail, affects: [] }
    gap.affects = [...new Set([...gap.affects, ...affects])]
    this.items.set(key, gap)
  }

  amount(figure: string, { cents, reasons }: Amount) {
    for (const reason of reasons) this.add(reason, reasonTexts[reason], figure)
    return yuanOrNull(cents)
  }

  list() { return [...this.items.values()] }
}

/** Free text from statements or typed by the owner: one short line without account, card or phone numbers. */
export function plain(text: string) {
  return text.replace(/[\p{Cc}\p{Cf}\u2028\u2029]+/gu, ' ')
    .replace(/[\d*＊](?:[ -]?[\d*＊]){8,}|\d{7,}|\d{3,}[*＊]+\d*|[*＊]+\d{2,}/gu, match => /\d/.test(match) ? '[number]' : match)
    .replace(/(尾号\D{0,3})\d{3,}/gu, '$1[number]')
    .trim().slice(0, 200)
}

type Evidence = { direct: boolean; bank: boolean; code: boolean }

/** What kind of payment the rows are, also by the copies that were merged into them and by the purchase of a refund. */
export async function paymentEvidence(db: PrismaClient, ids: string[]) {
  if (!ids.length) return new Map<string, Evidence>()
  const rows = await db.$queryRaw<{ id: string; direct: number; bank: number; code: number }[]>`
    SELECT t.id, max(coalesce(r.source, '') IN ('wechat', 'alipay') AND ${directEvidence}) AS direct,
      max(coalesce(r.source, '') NOT IN ('wechat', 'alipay') AND ${directEvidence}) AS bank, max(${sharedEvidence}) AS code
    FROM transactions t JOIN transactions e ON e.id = t.id OR e.mergedIntoId = t.id OR e.id = t.parentId
    LEFT JOIN source_records r ON r.id = e.sourceRecordId LEFT JOIN observations o ON o.sourceRecordId = r.id
    WHERE t.id IN (${Prisma.join(ids)}) GROUP BY t.id
  `
  return new Map(rows.map(({ id, direct, bank, code }) => [id, { direct: Boolean(direct), bank: Boolean(bank), code: Boolean(code) }]))
}

/**
 * Hides private persons only. The rule for names sent to DeepSeek is separate and stricter.
 * A wallet can show a nickname for a direct payment, so there only a name that says it is an organization stays.
 */
export function names(entry: TransactionView, { direct, bank, code }: Evidence, own: Set<string>) {
  const name = entry.counterparty.trim()
  const person = !own.has(name) && !organizationName(name) && (direct || personName(name) || bank && personalCardName(name))
  const fund = fundName(entry.description)
  if (!name || !person) {
    // The remark of a direct payment is written by a person.
    const text = direct || bank || code || personName(entry.description) && !bankInterest(entry.description) ? '' : plain(entry.description)
    return { merchant: plain(name) || null, name_masked: false, description: text && text !== plain(name) ? text : null, ...(fund && { fund: plain(fund) }) }
  }
  // Wallets already mask some names, such as *明.
  const text = withoutPrefix(name)
  return { merchant: /^[*\p{Script=Han}]{2,4}$/u.test(text) && text.includes('*') ? text : (/\p{L}/u.exec(text)?.[0] ?? '') + '**', name_masked: true, description: null }
}

type Source = { source: string; account: string; name: string; covered: Range[] }

export const sourceNames: Record<string, string> = {
  wechat: '微信', alipay: '支付宝', cmb_credit: '招行信用卡', cmb_debit: '招行储蓄卡', cgb_debit: '广发储蓄卡',
}
/** One missing monthly statement leaves at least this many days without a row. */
const statementDays = 28

/** Which days the imported statements cover. A statement reaches from its first row to its last row or closing day. */
export async function statementCoverage(db: PrismaClient): Promise<Source[]> {
  const rows = await db.$queryRaw<{ source: string; account: string; first: string; last: string; closing: string | null }[]>`
    SELECT r.source, CASE WHEN r.source = 'cmb_credit' THEN r.source ELSE r.sourceAccount END AS account,
      min(substr(json_extract(o.payload, '$.date'), 1, 10)) AS first, max(substr(json_extract(o.payload, '$.date'), 1, 10)) AS last,
      max(substr(o.exportedAt, 1, 10)) AS closing
    FROM observations o JOIN source_records r ON r.id = o.sourceRecordId
    GROUP BY 1, 2, o.statementHash ORDER BY 2, 3
  `
  const wallets = await loginNames(db, rows.flatMap(row => isWallet(row.source) ? row.account : []))
  const sources = new Map<string, Source>()
  for (const { source, account, first, last, closing } of rows) {
    // A wallet export can be much newer than the period it contains.
    const to = source === 'wechat' || source === 'alipay' ? last : [last, closing ?? ''].sort()[1]
    const digits = isDebit(source) ? ' ' + account.slice(-4) : ''
    const item = sources.get(account) ?? { source, account, name: wallets.get(account) ?? (sourceNames[source] ?? source) + digits, covered: [] }
    sources.set(account, item)
    const previous = item.covered.at(-1)
    if (previous && first < shiftDay(previous.to, statementDays)) previous.to = [previous.to, to].sort()[1]
    else item.covered.push({ from: first, to })
  }
  return [...sources.values()]
}

/** The days of a period that no statement of a source reaches. */
export function uncovered({ covered }: Source, range: Range) {
  const end = [range.to, shanghaiToday()].sort()[0]
  const missing: Range[] = []
  const add = (from: string, to: string) => { if (from <= to) missing.push({ from, to }) }
  let from = range.from
  for (const part of covered) {
    add(from, [shiftDay(part.from, -1), end].sort()[0])
    from = [from, shiftDay(part.to, 1)].sort()[1]
  }
  add(from, end)
  return missing
}

/** What is missing for figures about a period. */
export function periodGaps(gaps: Gaps, sources: Source[], range: Range, ...affects: string[]) {
  if (!sources.length) gaps.add('no_statement', 'No statement was imported yet.', ...affects)
  for (const source of sources) for (const { from, to } of uncovered(source, range)) {
    gaps.add('no_statement', `No ${source.name} rows were imported from ${from} to ${to}. Payments there may be missing.`, ...affects)
  }
}

export function unclassifiedGaps(gaps: Gaps, ledger: LedgerMetrics, range: Range, ...affects: string[]) {
  for (const [kind, name] of [['expense', 'spending'], ['income', 'income']] as const) {
    const open = ledger.categoryTotals(range, kind).groups.get('')
    if (open) gaps.add('unclassified_rows', `${open.count || 'Some'} ${name} rows with a total of ${yuan(open.cents)} CNY have no category. Totals contain them, categories do not.`, ...affects)
  }
}
