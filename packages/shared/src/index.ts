export interface Account {
  id: string
  name: string
  kind: string
  mode: string
  /** whose it is, once the accounts belong to two people */
  person?: string
}
export interface Posting {
  accountId: string
  account: Account
  amountCents: number
  currency: string
  effectiveAt: string
}
export interface LedgerEntry {
  id: string
  effectiveAt: string
  kind: string
  state: string
  reason: string | null
  counterparty: string
  description: string
  category: string | null
  amountCents: number
  currency: string
  postings: Posting[]
}
export interface Transactions {
  page: number
  pageSize: number
  total: number
  accounts: Account[]
  entries: LedgerEntry[]
}
export interface Coverage {
  hash: string
  /** locked_pdf: a PDF in an archive with a password of its own, listed as a separate batch */
  source: 'wechat' | 'alipay' | `${string}_credit` | `${string}_debit` | `${string}_shop` | 'locked_pdf'
  parsed: number
  skipped: number
  rejected: number
  headerTotal: number | null
  coverageNote: string | null
  /** what a card bill prints as owed on its closing day */
  owed?: { currency: string; cents: number }[]
  /** whose Alipay or WeChat file it is, once the accounts belong to two people. null while nobody has said. */
  person?: string | null
  /** the wallet, or the bank and the kind of card */
  name?: string
  /** no real statement of this format was read yet */
  unconfirmed?: boolean
  /** the file prints nothing to check its rows against */
  unproven?: boolean
  /** rows of days that another format of the same account covers. unmatched: of these, not found in the books. unclear: asked in the inbox. */
  overlap?: { rows: number; unmatched: number; unclear: number }
}
export interface ImportBatch {
  id: string
  filename: string
  status: 'pending' | 'waiting_password' | 'waiting_login' | 'waiting_card' | 'completed' | 'rejected'
  createdAt: string
  completedAt: string | null
  error: string | null
  coverage: Coverage[]
  /** the day of a daily card mail */
  day: string | null
}
/**
 * GET /api/imports/:id/replacement/:hash . What happens when the days that this file covers completely are booked from it and no
 * longer from another format of the same account. POST to the same address does it, with the plan that was shown.
 */
export interface Replacement {
  plan: string
  /** payments that both have. Everything the owner said about them stays. */
  kept: number
  added: number
  /** payments that the file does not have. lost: what the owner said about them. */
  removed: { date: string; name: string; cents: number; currency: string; lost: string[] }[]
  /** removed ones that the owner has hidden */
  hidden: number
  /** payments that the owner called another one, 是另一笔, while the file has both as one. They count once from then on. card: what the file prints, if the card says that they are one */
  once: { date: string; name: string; cents: number; currency: string; card: string | null; lost: string[] }[]
  /** the same for payments that the owner has hidden */
  onceHidden: number
}
/** GET /api/imports/daily . The mails 每日信用管家, which GET /api/imports leaves out. batches has the newest days, at most 100. */
export interface DailyImports { /** what the page calls these mails */ name: string; total: number; failed: number; batches: ImportBatch[] }

/** The name of an account in a text that has no room for a tag. */
export const accountLabel = ({ name, person }: { name: string; person?: string }) => person ? `${name}（${person}）` : name

export function formatMoney(cents: number, currency = 'CNY', showPositive = false) {
  if (!Number.isSafeInteger(cents)) throw new RangeError('Expected safe integer cents')
  const absolute = BigInt(Math.abs(cents))
  const units = (absolute / 100n).toLocaleString('zh-CN')
  const fraction = (absolute % 100n).toString().padStart(2, '0')
  const sign = cents < 0 ? '−' : showPositive && cents > 0 ? '+' : ''
  return `${sign}${currency === 'CNY' ? '¥' : `${currency} `}${units}.${fraction}`
}

export * from './contract'
