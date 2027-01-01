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
  daily?: string
  /** Only asked if no Provider knows the file. Never changes what it is given. */
  detect(file: Extract<StoredFile, { kind: Kind }>): boolean
  read(file: Extract<StoredFile, { kind: Kind }>): Statement | Promise<Statement>
}

export type StoredFile =
  | { kind: 'table'; rows: string[][]; csv: boolean }
  | { kind: 'pages'; pages: Item[][]; /** The flat lines of every page, which take a second look at the file. */ lines: () => Promise<Segment[][]> }
  | { kind: 'mail'; subject: string; html: string; filename: string }
