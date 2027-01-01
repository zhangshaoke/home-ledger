import { IntakeError } from '../parser'
import type { Item, Segment } from '../parsers/pdf'

/**
 * What one folder for a bank gives. README.md explains how to write one.
 * A provider gets the content of a file and returns what is printed in it. It never sees the disk, the network, the database,
 * a password or the accounts of the owner.
 */
export interface Provider {
  /** The name of its folder: <code>-<product>-<file>, with a number behind it from the second format on. Never renamed. */
  id: string
  /** Short name of the bank in Latin letters. With the product it names the source of every row, so it never changes. */
  code: string
  /** The name of the bank as the wallets print it, without 中国. */
  bank: string
  product: Product
  kind: Doc['kind']
  /** What every file of this format prints to check its rows against. Empty: the rows are imported with a visible mark. */
  proves: Proof[]
  /** The currencies besides yuan in which its files show that an account is. A credit card can always be in US dollars. All others are refused. */
  currencies?: string[]
  /** The month in which one real statement was read without an error, such as 2027-02. Without it the page shows a mark. */
  confirmed?: string
  /** Whether the file has this format, by its column names and title, never by the number of lines. */
  detect(doc: Doc): boolean
  parse(doc: Doc): Parsed
  /**
   * What tells a row from every other one of the same day, amount and currency: its number if the bank prints one, otherwise
   * the balance and the texts. Only what every format of this product prints, in the same order, so that a payment is the
   * same one in all of them.
   */
  identity(row: Row): (string | number | undefined)[]
  /** What the words of the bank mean. Never an account: that is decided by the ledger and the owner. */
  role(row: Row): Role
}

/**
 * Debit, credit and shop can be booked today. The others have their place in the contract and need rows of their own.
 * shop: what was bought, as the shop lists it. Its rows add the goods and the order to a payment that a wallet or a bank has, and are
 * a payment of their own only if none of them has it.
 */
export type Product = 'debit' | 'credit' | 'wallet' | 'shop' | 'broker' | 'exchange'
/** balance: after every row. totals: the sums in and out, by currency. count: the number of rows. */
export type Proof = 'balance' | 'totals' | 'count'

export type Doc = Table | Pages | Mail
/** CSV, tab separated text, XLSX and XLS. Cells are trimmed. A day of a workbook is written as 2026-01-31 00:00:00, which moment() reads. */
export interface Table { kind: 'table'; rows: string[][] }
/** A PDF: every piece of text with its place, and the flat lines. The origin is at the bottom left. */
export interface Pages { kind: 'pages'; pages: { items: Item[]; lines: Segment[] }[] }
/** A mail with one HTML part: every row of its tables, and all of its text. */
export interface Mail { kind: 'mail'; subject: string; text: string; rows: string[][] }

export interface Row {
  /** Where it stands in the file, from 1. */
  line: number
  /** The day of the payment, 2026-01-31. */
  date: string
  /** 12:34:56, if it is printed. */
  time?: string
  /** The day on which a card bill counts it. */
  postedAt?: string
  /** Whole cents. Above zero: the account has more, or owes less. */
  cents: number
  currency: string
  /** The last four digits of the card or account of this statement, or '' if the file prints none. Then the owner is asked, and nothing is booked before. */
  account: string
  /** The balance after this row. A debt is below zero. */
  balance?: number
  /** The number that the bank prints for this payment. Only for identity(), it is not stored. */
  number?: string
  /** Only for a shop. The number of the order, which is stored. A refund with the same number belongs to this purchase. */
  order?: string
  /** Only for a shop, where account is always ''. How it was paid, as printed: 京东白条, 微信支付, 工商银行储蓄卡(9876). */
  paid?: string
  /** Only for a shop. What is printed beside a purchase as returned, in cents above zero. It is shown, never booked: a refund is a row. */
  refunded?: number
  /** What was charged abroad, with the same sign. */
  original?: { currency: string; cents: number }
  /** The last four digits of the account on the other side. */
  peer?: string
  text: {
    /** What the bank calls it, such as 消费. */
    type: string
    /** Who was paid or who paid: the shop rather than the payment company. */
    party: string
    /** Anything else that helps to understand the row. */
    note: string
  }
}

export interface Parsed {
  rows: Row[]
  /** Rows that are no payment, each with the reason. */
  excluded: { line: number; reason: string }[]
  /** Every other line: title, header, footer, empty lines. Together with the rows it must be the whole table. */
  frame: number[]
  totals?: Total[]
  count?: number
  /** The printed period. Its first day is complete. */
  period?: { from: string; to: string }
  /** The printed day of the export. The last day of the period is complete if it was before this day. */
  exportedAt?: string
  /** The printed name of the owner. It is replaced in every text and never stored. */
  holder?: string
}
export interface Total { currency: string; in: number; out: number }

/**
 * purchase: paid to a shop. wallet: paid or received through 支付宝 or 微信. person: to or from somebody, maybe the owner.
 * own-transfer: the bank says that the other side belongs to the owner.
 * card-repayment: of a credit card of this same bank, or of what a shop lends, such as 白条. other-repayment: of a card elsewhere. On a credit card both are a repayment.
 * investment: to or from funds and securities. reward: cash back. unknown: say so rather than guess.
 */
export const roles = ['purchase', 'wallet', 'refund', 'person', 'own-transfer', 'card-repayment', 'other-repayment', 'deposit', 'investment',
  'salary', 'interest', 'housing-fund', 'reward', 'insurance', 'loan', 'fee', 'unknown'] as const
export type Role = typeof roles[number]

/** The file is not imported at all. The message is shown to the owner, so it names the line and the column, never the content. */
export class Reject extends IntakeError {}
