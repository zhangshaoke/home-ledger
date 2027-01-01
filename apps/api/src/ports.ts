// What the modules of the server need from each other.
import type { Amount, InboxActionInput, InboxItem, InboxType, TransactionView, UpcomingItem } from '@ledger/shared'
import type { Prisma } from './generated/client'
import type { LedgerMetrics } from './modules/metrics/ledger'

/** Dates are YYYY-MM-DD in Asia/Shanghai. Ranges include both ends. Values are at the close of the day. */
export interface InvestmentSource {
  /** all holdings, or only those of one invest account */
  valueAt(date: string, accountId?: string): Promise<Amount>
  /** how many holdings still have shares, by invest account */
  heldAt(date: string): Promise<Map<string, number>>
  returnBetween(from: string, to: string): Promise<Amount>
  /**
   * Value changes that are neither return nor linked cash: opening positions, manual share adjustments,
   * the net cash of trades without a linked cash transaction, and fund cash that no trade can explain.
   * Only an unlinked trade sets partial, with unlinked_trade.
   */
  adjustmentsBetween(from: string, to: string): Promise<Amount>
  /** canonical events linked to a trade, including their fee children. Never income or expense. */
  linkedTransactionIds(): Promise<string[]>
  /**
   * Two entries for each linked trade, where c is the signed sum of the event's ordinary cash legs in CNY cents:
   * { date: cash date, cents: -c } and { date: trade date, cents: +c }.
   * Buy 100: +100 on the cash date, -100 on the trade date. Sell: -100, +100. Dividend 10: -10, +10.
   * Fund cash that no trade can explain has one entry on the day it leaves transit, also in adjustmentsBetween.
   * Net worth adds them to the in-transit balance and ignores the linked event's own in-transit and invest postings.
   */
  clearing(): Promise<{ date: string; cents: number }[]>
}

export interface UpcomingSource {
  next(from: string, days: number): Promise<UpcomingItem[]>
}

/** Follows merged copies to the visible event and drops unknown IDs. */
export interface TransactionViews {
  byIds(ids: string[]): Promise<TransactionView[]>
}

export interface InboxContributor {
  types: InboxType[]
  /** ledger: figures that are being read already, so that nobody reads all books twice. */
  list(ledger?: Promise<LedgerMetrics>): Promise<InboxItem[]>
  act(id: string, input: InboxActionInput): Promise<void>
}

/**
 * One stage of the event pipeline. Runs inside the caller's database transaction, never makes network calls,
 * and is safe to repeat. Returns every changed event ID, including the ones it received: rebuilt fees, parents,
 * dependent refunds, and both sides of former and current matches.
 * Order: applyStatements, matching and owner corrections, automatic fund trades, trade links, categories, whose the accounts are.
 */
export interface EventStage {
  run(tx: Prisma.TransactionClient, changedIds: string[]): Promise<string[]>
}
/** All stages in order. Upload, mail intake, merge, unmerge and inbox actions use the same instance. */
export interface EventPipeline {
  run(tx: Prisma.TransactionClient, changedIds: string[]): Promise<string[]>
}

/** What mail intake calls. Same parsing, limits and pipeline as an upload. */
export interface Intake {
  receive(filename: string, bytes: Buffer): Promise<{ batchId: string; status: string }>
}

/** Runs in the worker process. cron uses Asia/Shanghai. run must be safe to repeat. */
export interface Job {
  name: string
  cron: string
  run(): Promise<void>
}
