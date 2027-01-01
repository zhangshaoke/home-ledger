import { NotFoundException } from '@nestjs/common'
import type { Coverage, TransactionView } from '@ledger/shared'
import * as z from 'zod/v4'
import { Prisma } from '../../generated/client'
import { statementSnapshot } from '../../ingest/ledger'
import { isWallet } from '../../ingest/login-accounts'
import { accountLabel, loginNames } from '../../ingest/people'
import type { BillRow } from '../../ingest/parser'
import { dailyPrefix, oneBill, sourceName } from '../../ingest/providers/index'
import { loanField, otherField } from '../../ingest/providers/booking'
import { bankInterest, personName } from '../categories/person-name'
import { nodes } from '../categories/taxonomy'
import { transactionViews, visibleId } from '../categories/transaction-view'
import { hiddenIds, isHidden, requireVisible } from '../hidden/hidden'
import { isDay, shiftDay } from '../investments/dates'
import { paymentFlows } from '../journal/flow'
import { isAdded } from '../matching/added'
import { groupOf, type LedgerMetrics, monthEnd, monthOffset, shanghaiToday } from '../metrics/metrics.service'
import { names, paymentEvidence, periodGaps, plain, type Range, statementCoverage, uncovered, yuan } from './answers'
import { accountNamed, badRequest, currentMonth, head, inboxNames, isMonth, kindNames, type LedgerServices, type LedgerTool, ownNames, toolList } from './common'

type Evidence = Parameters<typeof names>[1]
type Db = Prisma.TransactionClient

const maxQuestions = 50
const maxRowsOfQuestion = 20
const maxBills = 24
const addedSource = 'added by an AI tool (AI 补记)'

export const isPastDay = z.string().refine(isDay, 'Use a real day as YYYY-MM-DD').refine(value => value <= shanghaiToday(), 'The day is in the future')

/** The long ids of the files are cut to twelve characters, which is enough to tell them apart. */
export const shortId = (id: string) => id.replace(/^([0-9a-f]{12})[0-9a-f]{52}(?=$|:)/, '$1')
const unknownPayment = 'Unknown payment id. Take ids from list_transactions.'

/** The row behind an id of an answer. A hidden payment is answered like one that does not exist. */
export async function findPayment(db: Db, reference: string) {
  const [, start, end] = /^([0-9a-f]{12})(:fee)?$/.exec(reference) ?? []
  const found = start === undefined ? await db.transaction.findMany({ where: { id: reference }, select: { id: true } })
    : (await db.transaction.findMany({ where: { id: { startsWith: start } }, select: { id: true } })).filter(row => row.id.endsWith(':fee') === Boolean(end))
  const root = found.length === 1 ? await visibleId(db, found[0].id) : null
  if (!root) throw new NotFoundException(unknownPayment)
  await requireVisible(db, [found[0].id, root], new NotFoundException(unknownPayment))
  return { id: found[0].id, root }
}

/** One payment, the same in every answer. */
export function paymentRow(entry: TransactionView, evidence: Evidence, own: Set<string>, ledger: LedgerMetrics) {
  const row = ledger.row(entry.id)
  const moved = entry.kind === 'transfer'
  const size = Math.abs(entry.amountCents)
  const legs = (sign: number) => plain([...new Set(entry.postings.filter(leg => leg.amountCents * sign > 0).map(leg => accountLabel(leg.account)))].join('、')) || null
  return {
    id: shortId(entry.id), date: entry.effectiveAt.slice(0, 10), type: kindNames[entry.kind] ?? entry.kind,
    amount: yuan(entry.kind === 'expense' || entry.kind === 'fee' ? -size : size), currency: entry.currency,
    ...(entry.originalCurrency && entry.originalAmountCents !== null && { original_amount: yuan(Math.abs(entry.originalAmountCents)), original_currency: entry.originalCurrency }),
    ...names(entry, evidence, own),
    category: entry.categoryName, parent_category: entry.parentCategoryName, category_is_guess: entry.categoryGuessed,
    ...(moved ? { from_account: legs(-1), to_account: legs(1) } : { account: legs(1) ?? legs(-1) }),
    counts_in_totals: !moved && entry.currency === 'CNY' && Boolean(row && ledger.eligible(row)),
    status: entry.state === 'posted' ? 'booked' : entry.state === 'voided' ? 'did_not_happen' : 'unclear',
    ...(isAdded(entry.id) && { added_by_ai: true }),
  }
}

/** Payments as in list_transactions, by their full id. */
export async function paymentRows(db: LedgerServices['db'], ledger: LedgerMetrics, ids: string[]) {
  const [entries, evidence] = await Promise.all([transactionViews(db, ids), paymentEvidence(db, ids)])
  const own = ownNames(ledger)
  return new Map(entries.map(entry => [entry.id, { entry, row: paymentRow(entry, evidence.get(entry.id)!, own, ledger) }]))
}

/** In the order of an answer. */
const movementKinds = ['purchases', 'fees', 'refunds', 'income', 'repayments', 'transfers_in', 'transfers_out'] as const
type Line = typeof movementKinds[number]

/** What only facts can tell about balances, bills, files and single payments. No tool here says what is wrong. */
export function evidenceTools({ db, metrics, categories, inbox }: LedgerServices): LedgerTool[] {
  const { tools, tool } = toolList()

  tool('explain_balance', 'How a balance was worked out',
    'For one account and one day: the known balance it starts from (typed in by the owner, printed on a statement, or worked out), whether it is counted forwards or backwards from there, one line per kind of movement with count and sum, and the result. anchor + direction × sum_of_movements = balance. Also every known balance of the account with the difference to what the rows give, and on request the balance at the last month ends. A difference means that rows are missing, doubled or wrong between two known balances.',
    {
      account: z.string().min(1).max(128).describe('Account name or id from list_accounts.'),
      date: isPastDay.optional().describe('Day as YYYY-MM-DD. Default: today.'),
      months: z.int().min(1).max(24).optional().describe('Also give the balance at this many month ends before the day.'),
    },
    async ({ account: name, date = shanghaiToday(), months }, gaps) => {
      const ledger = await metrics.read()
      const account = accountNamed(ledger, name)
      if (groupOf(account) === 'invest') throw badRequest('The value of an investment account comes from its holdings. Use get_investments.')
      const { anchor, backwards, legs, balance } = ledger.explain(account, date)
      const credit = groupOf(account) === 'credit'
      const loan = groupOf(account) === 'loan'
      const net = new Map<string, bigint>()
      for (const leg of legs) net.set(leg.transactionId, (net.get(leg.transactionId) ?? 0n) + leg.cents)
      const lines = new Map<Line, { rows: Set<string>; cents: bigint }>()
      const foreign = new Map<string, { rows: Set<string>; cents: bigint }>()
      const add = <Key>(map: Map<Key, { rows: Set<string>; cents: bigint }>, key: Key, id: string, cents: bigint) => {
        const line = map.get(key) ?? { rows: new Set<string>(), cents: 0n }
        if (!ledger.hidden.has(id)) line.rows.add(id)
        line.cents += cents
        map.set(key, line)
      }
      let total = 0n
      for (const leg of legs) {
        if (leg.currency !== account.currency) {
          add(foreign, leg.currency, leg.transactionId, leg.cents)
          continue
        }
        total += leg.cents
        // A move between two pockets of the account is neither in nor out.
        if (net.get(leg.transactionId) === 0n) continue
        const kind = ledger.row(leg.transactionId)?.kind
        add(lines, loan ? 'repayments' : kind === 'expense' ? 'purchases' : kind === 'fee' ? 'fees' : kind === 'refund' ? 'refunds' : kind === 'income' ? 'income'
          : leg.cents < 0n ? 'transfers_out' : credit ? 'repayments' : 'transfers_in', leg.transactionId, leg.cents)
      }
      const typeOf = (id: string) => id.startsWith('opening:') ? 'worked_out' : id.startsWith(statementSnapshot) ? 'printed_on_statement' : 'typed_in'
      const known = ledger.snapshots.get(account.id) ?? []
      if (loan) gaps.add('loan', 'The balances of a loan were typed in from the bank. The repayments after them are an estimate of the principal in each payment.', 'balance')
      else if (account.mode === 'manual') gaps.add('manual_account', 'This account shows only the balances that were typed in. Its rows do not change it.', 'balance')
      if (account.mode !== 'manual') periodGaps(gaps, await statementCoverage(db), { from: legs.map(leg => leg.date.slice(0, 10)).sort()[0] ?? date, to: date }, 'movements')
      return {
        ...head({ from: anchor && anchor.effectiveAt.slice(0, 10) < date ? anchor.effectiveAt.slice(0, 10) : date, to: date }, 'Money the owner has is positive, debt is negative. Movements into the account are positive.'),
        account: { id: account.id, name: plain(accountLabel(account)), currency: account.currency, mode: account.mode }, date,
        anchor: anchor && { type: typeOf(anchor.id), date: anchor.effectiveAt.slice(0, 10), balance: yuan(Number(anchor.balanceCents)) },
        direction: anchor ? backwards ? 'backwards' : 'forwards' : null,
        movements: [...lines].sort(([a], [b]) => movementKinds.indexOf(a) - movementKinds.indexOf(b)).map(([kind, { rows, cents }]) => ({ kind, count: rows.size, sum: yuan(Number(cents)) })),
        sum_of_movements: yuan(Number(total)),
        foreign_not_billed: [...foreign].sort(([a], [b]) => a < b ? -1 : 1).map(([currency, { rows, cents }]) => ({ currency, count: rows.size, sum: yuan(Number(cents)) })),
        balance: gaps.amount('balance', balance),
        known_balances: known.slice(-maxBills).reverse().map(snapshot => {
          const { computedCents, differenceCents } = ledger.snapshotCheck(account, snapshot)
          return { date: snapshot.effectiveAt.slice(0, 10), type: typeOf(snapshot.id), balance: yuan(Number(snapshot.balanceCents)),
            worked_out_from_the_one_before: computedCents === null ? null : yuan(computedCents), difference: differenceCents === null ? null : yuan(differenceCents), accepted: snapshot.acknowledged }
        }),
        ...(months && { month_ends: Array.from({ length: months }, (_, i) => monthEnd(monthOffset(date.slice(0, 7), -i - 1))).map(day => {
          const { anchor, balance } = ledger.explain(account, day)
          return { date: day, balance: gaps.amount(day, balance), anchor_date: anchor?.effectiveAt.slice(0, 10) ?? null }
        }) }),
      }
    })

  tool('list_card_bills', 'Card bills and the repayments after them',
    'Every imported credit card bill, newest first: closing day, purchases, refunds and repayments printed on it, the printed total owed when known, and every repayment that reached the card after the closing day up to the next one, from any source. Only facts: a bill without a repayment can be unpaid, or its repayment is in no file.',
    {
      account: z.string().min(1).max(128).optional().describe('Card account name or id. Default: all cards.'),
      from: isMonth.optional().describe('First month of a closing day, YYYY-MM.'), to: isMonth.optional().describe('Last month of a closing day, YYYY-MM.'),
    },
    async ({ account: name, from = '0000-00', to = currentMonth() }, gaps) => {
      const ledger = await metrics.read()
      const chosen = name === undefined ? null : accountNamed(ledger, name)
      if (chosen && groupOf(chosen) !== 'credit') throw badRequest('This is no credit account. Leave "account" out to see all cards.')
      const cards = ledger.accounts.filter(account => groupOf(account) === 'credit' && account.currency === 'CNY' && (!chosen || account.id === chosen.id))
      // A repayment row moves money on the bank account as well, so only the side of a card says whose bill it is.
      const credit = ledger.accounts.filter(account => groupOf(account) === 'credit').map(account => account.id)
      const rows = !credit.length ? [] : await db.$queryRaw<{ hash: string; closing: string; batch: string; payload: string; account: string | null; hidden: number | null }[]>`
        SELECT o.statementHash AS hash, substr(o.exportedAt, 1, 10) AS closing, o.batchId AS batch, o.payload,
          (SELECT p.accountId FROM transactions t JOIN postings p ON p.transactionId = t.id
            WHERE t.sourceRecordId = r.id AND p.currency = 'CNY' AND p.accountId IN (${Prisma.join(credit)}) LIMIT 1) AS account,
          (SELECT ${isHidden} FROM transactions t WHERE t.sourceRecordId = r.id) AS hidden
        FROM observations o JOIN source_records r ON r.id = o.sourceRecordId
        WHERE r.source = ${oneBill.source} AND o.exportedAt IS NOT NULL AND substr(r.sourceAccount, 1, ${dailyPrefix.length}) <> ${dailyPrefix}
          AND json_extract(o.payload, '$.origin') IS NULL ORDER BY o.exportedAt, o.id`
      const batches = await db.importBatch.findMany({ where: { id: { in: [...new Set(rows.map(row => row.batch))] } }, select: { id: true, coverage: true } })
      const owed = new Map(batches.flatMap(batch => (JSON.parse(batch.coverage ?? '[]') as Coverage[]).map(file => [file.hash, file.owed?.find(item => item.currency === 'CNY')?.cents ?? null])))
      // The same bill can have been imported from two files.
      const bills = new Map<string, { hash: string; closing: string; account: string; rows: (BillRow & { hidden: boolean })[] }>()
      const accountOf = new Map(rows.flatMap(row => row.account ? [[row.hash, row.account]] : []))
      for (const { hash, closing, payload, hidden } of rows) {
        const account = accountOf.get(hash)
        if (!account) continue
        const key = `${account} ${closing}`
        const bill = bills.get(key) ?? { hash, closing, account, rows: [] }
        if (bill.hash === hash) bill.rows.push({ ...JSON.parse(payload) as BillRow, hidden: Boolean(hidden) })
        bills.set(key, bill)
      }
      const answers = cards.flatMap(card => {
        const own = [...bills.values()].filter(bill => bill.account === card.id)
        const repaid = (ledger.legs.get(card.id) ?? []).filter(leg => leg.cents > 0n && leg.currency === 'CNY' && ledger.row(leg.transactionId)?.kind === 'transfer')
        return own.flatMap((bill, i) => {
          if (bill.closing.slice(0, 7) < from || bill.closing.slice(0, 7) > to) return []
          const until = own[i + 1]?.closing ?? shanghaiToday()
          const after = repaid.filter(leg => leg.date.slice(0, 10) > bill.closing && leg.date.slice(0, 10) <= until)
          const sum = (type: string) => {
            const found = bill.rows.filter(row => row.type === type && row.card?.currency === 'CNY')
            return { count: found.filter(row => !row.hidden).length, sum: yuan(found.reduce((total, row) => total + row.cents, 0)) }
          }
          return [{ card, bill, until, after, printed: owed.get(bill.hash) ?? null, purchases: sum('purchase'), refunds: sum('refund'), repayments: sum('repayment'),
            foreign: bill.rows.filter(row => row.card?.currency !== 'CNY' && !row.hidden).length }]
        })
      })
      answers.sort((a, b) => b.bill.closing.localeCompare(a.bill.closing))
      const shown = answers.slice(0, maxBills)
      const seen = await paymentRows(db, ledger, [...new Set(shown.flatMap(item => item.after.map(leg => leg.transactionId)))].filter(id => !ledger.hidden.has(id)))
      const without = cards.filter(card => !answers.some(item => item.card.id === card.id)).map(card => plain(accountLabel(card)))
      if (without.length) gaps.add('no_bill', `No bill was imported in this range for: ${without.join('、')}. Only the bills that ${oneBill.bank} sends by mail can be read.`, 'bills')
      if (shown.some(item => item.printed === null)) gaps.add('no_printed_total', 'Some bills were imported before the printed total was kept, or do not print it. Purchases minus refunds is what the bill added.', 'printed_total_owed')
      return {
        ...head({ from: shown.at(-1)?.bill.closing ?? shanghaiToday(), to: shown[0]?.until ?? shanghaiToday() }, 'All amounts are positive. printed_total_owed is what the bill says is owed on its closing day, with anything left from before.'),
        bills: shown.map(({ card, bill, until, after, printed, purchases, refunds, repayments, foreign }) => ({
          account: plain(accountLabel(card)), account_id: card.id, closing_day: bill.closing, purchases, refunds, repayments_printed_on_it: repayments,
          printed_total_owed: printed === null ? null : yuan(printed), ...(foreign && { rows_in_other_currencies: foreign }),
          repayments_after_it: { from: shiftDay(bill.closing, 1), to: until, sum: yuan(after.reduce((total, leg) => total + Number(leg.cents), 0)),
            list: after.flatMap(leg => {
              const item = seen.get(leg.transactionId)
              return item ? [{ id: item.row.id, date: leg.date.slice(0, 10), amount: yuan(Number(leg.cents)), from_account: 'from_account' in item.row ? item.row.from_account : null, source: sourceOf(item.entry) }] : []
            }) },
        })),
      }
    })

  tool('get_coverage', 'Which file covers which days',
    'For every source of rows (a card, a wallet) the files and mails that were imported, the days each covers, the accounts their rows belong to, and the days that nothing covers. Also the accounts that no file covers at all. A payment on a day without coverage can be missing.',
    {},
    async () => {
      const [ledger, sources, files] = await Promise.all([metrics.read(), statementCoverage(db), db.$queryRaw<{ source: string; account: string; batch: string; filename: string; day: string | null; first: string; last: string; closing: string | null; daily: number }[]>`
        SELECT r.source, CASE WHEN r.source = ${oneBill.source} THEN r.source ELSE r.sourceAccount END AS account, b.id AS batch, b.filename, b.day,
          min(substr(json_extract(o.payload, '$.date'), 1, 10)) AS first, max(substr(json_extract(o.payload, '$.date'), 1, 10)) AS last,
          max(substr(o.exportedAt, 1, 10)) AS closing, max(substr(r.sourceAccount, 1, ${dailyPrefix.length}) = ${dailyPrefix}) AS daily
        FROM observations o JOIN source_records r ON r.id = o.sourceRecordId JOIN import_batches b ON b.id = o.batchId
        GROUP BY 1, 2, 3, o.statementHash ORDER BY first, last`])
      const touched = await db.$queryRaw<{ account: string; id: string }[]>`
        SELECT DISTINCT CASE WHEN r.source = ${oneBill.source} THEN r.source ELSE r.sourceAccount END AS account, p.accountId AS id
        FROM source_records r JOIN transactions t ON t.sourceRecordId = r.id JOIN postings p ON p.transactionId = t.id`
      const quiet = await db.importBatch.findMany({ where: { day: { not: null }, status: 'completed' }, select: { day: true }, orderBy: { day: 'asc' } })
      const shownNames = new Map(ledger.accounts.filter(account => account.kind !== 'clearing').map(account => [account.id, plain(accountLabel(account))]))
      const today = shanghaiToday()
      const reached = new Set(touched.map(item => item.id))
      return {
        ...head({ from: sources.flatMap(item => item.covered.map(part => part.from)).sort()[0] ?? today, to: today }, 'No amounts in this answer.'),
        sources: sources.map(source => {
          const own = files.filter(file => file.account === source.account)
          const mails = source.source === oneBill.source ? spans(quiet.map(item => item.day!)) : []
          return {
            source: plain(source.name), accounts: touched.filter(item => item.account === source.account).flatMap(item => shownNames.get(item.id) ?? []),
            files: own.filter(file => !file.daily).map(file => ({ file: plain(file.filename), from: file.first, to: file.source === 'wechat' || file.source === 'alipay' ? file.last : [file.last, file.closing ?? ''].sort()[1],
              ...(file.source === oneBill.source && file.closing && { closing_day: file.closing }) })),
            ...(mails.length && { daily_mails: mails }),
            covered: source.covered, not_covered: uncovered(source, { from: source.covered[0].from, to: today }),
          }
        }),
        accounts_without_any_file: ledger.accounts.filter(account => account.kind !== 'clearing' && !['invest', 'loan'].includes(groupOf(account)) && !reached.has(account.id)).map(account => ({ name: plain(accountLabel(account)), mode: account.mode })),
      }
    })

  tool('get_transaction', 'Everything about one payment',
    'One payment with every copy of it: which source and file each came from, what was merged and by whom, the accounts it moves, from where to where the money went, what was corrected and by whom, its category and note, its refunds, and what AI tools changed. Use it before correcting anything.',
    { id: z.string().min(1).max(200).describe('id from list_transactions.') },
    async ({ id: reference }) => {
      const { root } = await findPayment(db, reference)
      const ledger = await metrics.read()
      const { entry, row } = (await paymentRows(db, ledger, [root])).get(root)!
      const ids = [root, ...entry.mergedCopies.map(copy => copy.id)]
      const [stored, decisions, corrections, hidden, changes, files] = await Promise.all([
        db.transaction.findMany({ where: { OR: [{ id: { in: ids } }, { parentId: root }] }, include: { sourceRecord: true } }),
        db.matchDecision.findMany({ where: { loserId: { in: ids }, status: { not: 'undone' } } }),
        db.ownerCorrection.findMany({ where: { eventId: { in: ids } } }), hiddenIds(db),
        db.aiChange.findMany({ where: { transactionId: { in: ids } }, orderBy: { createdAt: 'asc' } }),
        db.$queryRaw<{ id: string; filename: string; date: string }[]>`
          SELECT DISTINCT t.id, b.filename, b.createdAt AS date FROM transactions t JOIN source_records r ON r.id = t.sourceRecordId OR r.confirmedById = t.sourceRecordId
          JOIN observations o ON o.sourceRecordId = r.id JOIN import_batches b ON b.id = o.batchId WHERE t.id IN (${Prisma.join(ids)}) ORDER BY b.createdAt`,
      ])
      const byId = new Map(stored.map(item => [item.id, item]))
      const logins = await loginNames(db, stored.flatMap(({ sourceRecord }) => sourceRecord && isWallet(sourceRecord.source) ? sourceRecord.sourceAccount : []))
      const evidence = await paymentEvidence(db, ids)
      const flow = (await paymentFlows(db, [root])).get(root)
      const own = ownNames(ledger)
      const by = (table: string, key: string) => changes.filter(change => !change.undoneAt && (JSON.parse(change.rows) as { table: string; key: string }[]).some(item => item.table === table && item.key === key)).at(-1)?.tokenName
      const parent = entry.kind === 'refund' ? byId.get(root)!.parentId : null
      const parentRoot = parent && await visibleId(db, parent)
      return {
        ...head({ from: row.date, to: row.date }, 'Money out is negative, money in is positive.'),
        payment: { ...row, note: entry.note === null ? null : plain(entry.note), open_question: entry.reason,
          category_from: entry.categorySource === 'user' ? by('transaction_annotations', root) ?? 'owner' : entry.categorySource },
        ...(flow && { from: flow.from.map(plain), to: flow.to.map(plain) }),
        moves: entry.postings.map(leg => ({ account: plain(accountLabel(leg.account)), amount: yuan(leg.amountCents), currency: leg.currency, date: leg.effectiveAt.slice(0, 10) })),
        copies: ids.map(id => {
          const item = byId.get(id)!
          const decision = decisions.find(decision => decision.loserId === id)
          return {
            id: shortId(id), source: isAdded(id) ? addedSource : plain(logins.get(item.sourceRecord?.sourceAccount ?? '') ?? '') || sourceName(item.sourceRecord?.source ?? '') || 'part of another payment',
            date: item.effectiveAt.slice(0, 10), amount: yuan(Number(item.amountCents)), merchant: names({ ...entry, counterparty: item.counterparty, description: item.description }, evidence.get(id)!, own).merchant,
            files: files.filter(file => file.id === id).map(file => plain(file.filename)),
            ...(id === root ? { shown: true } : { shown: false, merged_by: decision?.status === 'confirmed' ? by('match_decisions', decision.id) ?? 'owner' : 'ledger' }),
          }
        }),
        corrections: corrections.map(({ eventId, field, value }) => ({ copy: shortId(eventId), what: { state: 'charged or not', account: 'account', counterpart: 'other account', parent: 'refund of', exchange: 'exchange with' }[field] ?? (field.startsWith('no_exchange:') ? 'no exchange with' : field.startsWith(otherField) ? 'another payment than' : field.startsWith(loanField) ? 'still the loan, as paid by' : field),
          value: field === 'state' ? value === 'posted' ? 'charged' : 'not charged' : field === 'account' ? plain(accountLabel(ledger.accounts.find(account => account.id === value) ?? { name: value }))
            : field === 'counterpart' ? 'not in the books' : hidden.has(value) ? null : shortId(value), by: by('owner_corrections', `${eventId} ${field}`) ?? 'owner' })),
        refund_of: parentRoot && !hidden.has(parentRoot) ? shortId(parentRoot) : null,
        refunds: stored.filter(item => item.parentId === root && item.kind === 'refund' && item.mergedIntoId === null && !hidden.has(item.id)).map(item => ({ id: shortId(item.id), date: item.effectiveAt.slice(0, 10), amount: yuan(Number(item.amountCents)) })),
        ai_changes: changes.map(change => ({ change_id: change.id, date: change.createdAt.toISOString(), by: change.tokenName, reason: plain(change.reason), undone: change.undoneAt !== null })),
      }
    })

  tool('list_open_questions', 'Questions the page asks the owner',
    'The entries of 待处理 that wait for an answer: possible duplicates, rows without an account, merchants without a category, balances that differ. A top_up only reminds of a prepaid balance that likely runs out (推算) and is no gap in the books. An open_entry names a payment whose two sides differ, and nobody can answer it. Each has a question_id, its payments and the possible actions. Files that wait for a password, a manual download or the name of their owner are only counted in get_data_status.',
    { type: z.enum(['match', 'unresolved', 'uncategorized', 'balance_gap', 'foreign_liability', 'trade_link', 'top_up', 'open_entry']).optional().describe('Only questions of this type.') },
    async ({ type }) => {
      const items = (await Promise.all(inbox.map(part => part.list()))).flat().filter(item => !['password', 'mail_manual', 'login', 'card'].includes(item.type) && (!type || item.type === type))
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      const ledger = await metrics.read()
      const shown = items.slice(0, maxQuestions)
      const rows = new Map<string, Awaited<ReturnType<typeof paymentRows>>>()
      for (const item of shown) rows.set(item.id, await paymentRows(db, ledger, item.transactions.slice(0, maxRowsOfQuestion).map(entry => entry.id)))
      const days = shown.map(item => item.createdAt.slice(0, 10)).sort()
      return {
        ...head({ from: days[0] ?? shanghaiToday(), to: days.at(-1) ?? shanghaiToday() }, 'Money out is negative, money in is positive.'),
        total: items.length,
        questions: shown.map(item => ({
          question_id: item.id, type: item.type, name: inboxNames[item.type], date: item.createdAt.slice(0, 10),
          // Titles with a merchant can name a person, so the payments speak for themselves.
          ...(['balance_gap', 'foreign_liability', 'trade_link', 'top_up'].includes(item.type) && { about: plain(item.title) }),
          ...(item.type !== 'match' && { detail: plain(item.detail).replace(/(-?\d+) 分$/, (_, cents) => `${yuan(Number(cents))} 元`) }),
          payment_count: item.transactions.length, payments: [...rows.get(item.id)!.values()].map(({ row }) => row),
          actions: item.actions.map(action => ({ action: action.id.replace(/^(confirm:)(.+)$/, (_, start, id) => start + shortId(id)), label: item.type === 'match' ? '确认匹配' : action.label,
            value: { none: null, account: 'account name or id', category: 'category name', transaction: 'payment id', cny_amount: 'amount in yuan', text: 'text' }[action.input] })),
        })),
      }
    })

  tool('list_category_rules', 'Rules for categories',
    'The rules that give payments their category, with the number of rows each decided this month. A rule with a lower priority number wins.',
    {},
    async () => ({
      ...head({ from: currentMonth() + '-01', to: shanghaiToday() }, 'No amounts in this answer.'),
      rules: (await categories.rules(currentMonth())).map(rule => ({ rule_id: rule.id, field: rule.field, op: rule.op,
        value: personName(rule.value) && !bankInterest(rule.value) ? (/\p{L}/u.exec(rule.value)?.[0] ?? '') + '**' : plain(rule.value), category: nodes.get(rule.categoryId)?.name ?? null, priority: rule.priority, rows_this_month: rule.monthHits })),
    }))

  return tools
}

const sourceOf = (entry: TransactionView) => isAdded(entry.id) ? addedSource : [...new Set([entry.channel, ...entry.mergedCopies.filter(copy => !isAdded(copy.id)).map(copy => copy.channel)])].map(channel => sourceName(channel) ?? channel).join('、')

/** Days in a row as one range. */
function spans(days: string[]) {
  const result: (Range & { mails: number })[] = []
  for (const day of [...new Set(days)]) {
    const last = result.at(-1)
    if (last && shiftDay(last.to, 1) === day) {
      last.to = day
      last.mails++
    } else result.push({ from: day, to: day, mails: 1 })
  }
  return result
}
