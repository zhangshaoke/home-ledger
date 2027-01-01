import type { BankSource, CreditSource, DebitSource, ShopSource } from './providers/index'
import type { Span } from './providers/overlap'
import type { Role } from './providers/contract'

export interface BillRow {
  providerId: string
  originalId: string
  merchantRef: string
  date: string
  type: string
  status: string
  method: string
  counterparty: string
  description: string
  direction: string
  cents: number
  fee: number
  /** daily marks a row of the daily mail, which the statement of the card has to confirm */
  card?: { currency: string; postedAt: string; originalCurrency?: string; originalCents?: number; daily?: true }
  /** may name a person, so it is never sent to the AI */
  private?: boolean
  /** last four digits of the holder's other account, when the statement prints its number */
  peer?: string
  /** What the row means to the bank. Only rows of a folder in providers have it, with the two below. */
  role?: Role
  balance?: number
  /** which format and which line of the file it was read from. asked: the file prints no card for it, so method is what the owner said. */
  origin?: { provider: string; line: number; asked?: true }
  /** Another format of the same account may have booked this payment. Only the owner can tell. */
  unclear?: true
}

/** What the top of a wallet file prints about its owner. Only for logins.ts, which forgets it. */
export interface Holder { account?: string; name?: string }

export interface Statement {
  source: 'wechat' | 'alipay' | DebitSource | CreditSource | ShopSource
  exportedAt: string | null
  rows: BillRow[]
  parsed: number
  skipped: number
  rejected: number
  headerTotal: number | null
  coverageNote: string | null
  holder?: Holder
  /** the day of a daily card mail */
  day?: string
  /** what a card bill prints as owed on its closing day, by currency */
  owed?: { currency: string; cents: number }[]
  /** the folder in providers that read it, and the days it covers. Not for a wallet or a daily mail. */
  provider?: { id: string; source: BankSource | ShopSource; spans: Span[] }
  /** printed balances of one card, in signed cents. from and to are the statement period. */
  balances?: Balances
  /** the same for the accounts in other currencies */
  foreignBalances?: (Balances & { currency: string })[]
}
export interface Balances { last4: string; from: string; to: string; opening: number; closing: { date: string; cents: number }[] }

export class IntakeError extends Error {}
/** The file needs a password, or the given one does not open it. */
export class PasswordRequired extends Error {}

export function cents(value: string): number {
  const match = /^([¥￥])?(\d+)(?:\.(\d{1,2}))?$/.exec(value)
  if (!match) throw new IntakeError('Invalid amount or precision')
  const amount = BigInt(match[2]) * 100n + BigInt((match[3] ?? '').padEnd(2, '0'))
  if (amount > BigInt(Number.MAX_SAFE_INTEGER)) throw new IntakeError('Amount exceeds safe integer range')
  return Number(amount)
}
