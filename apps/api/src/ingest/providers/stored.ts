import type { Statement } from '../parser'
import type { Item, Segment } from '../parsers/pdf'
import type { Product } from './contract'

/**
 * One of the six formats that version 1.0 read. Their rows are in books that exist, and an id or a text that changes would book a
 * payment twice. So each of them makes its rows itself, byte for byte as before, and identity.test.ts compares them with the rows of 1.0.0.
 * A new format never belongs here: it is a Provider as in contract.ts.
 */
export interface StoredProvider<Kind extends StoredFile['kind'] = StoredFile['kind']> {
  /** The name of its folder. */
  id: string
  /** What the source of every stored row is. */
  source: Statement['source']
  /** The name of the bank as the wallets print it. */
  bank: string
  product: Product
  /** What the pages call the source, whatever the format of the file. */
  name: string
  kind: Kind
  /** All cards of a person are on one bill and share one debt. */
  oneBill?: true
  /** A mail of each day, before the bill. Its rows are stored under this account until the bill confirms them. */
  daily?: { account: string; /** what the import page calls these mails */ name: string }
  /** How the mailbox finds its bills. */
  mail?: MailRoute
  /** Only asked if no Provider knows the file. Never changes what it is given. */
  detect(file: Extract<StoredFile, { kind: Kind }>): boolean
  read(file: Extract<StoredFile, { kind: Kind }>): Statement | Promise<Statement>
}

export interface MailRoute {
  /** Names the sender in the saved settings. The page shows the senders in the order of place. */
  key: string
  place: number
  /** LEDGER_IMAP_<env>_FROM */
  env: string
  label: string
  /** The address that collectors of other people filter by. See docs/mailbox.md. */
  sender: string
  /** attached: the mail has the file with it. inline: the mail is the bill. daily: the same of one day, which its subject tells. */
  bill: { in: 'attached' } | { in: 'inline'; /** what every complete bill prints */ prints: RegExp } | { in: 'daily'; file: string; isSubject: (subject: string) => boolean; /** Without a sender of its own it comes from the one of this route. */ like: string }
  /** What a mail with a bill names. */
  names: RegExp
}

export type StoredFile =
  | { kind: 'table'; rows: string[][]; csv: boolean }
  | { kind: 'pages'; pages: Item[][]; /** The flat lines of every page, which take a second look at the file. */ lines: () => Promise<Segment[][]> }
  | { kind: 'mail'; subject: string; html: string; filename: string }
