import type { Product, Provider } from './contract'
import { providers, stored } from './generated/list'

export { providers, stored }

/** Where the rows of a bank come from: bank and product, whatever the format of the file. */
export type DebitSource = `${string}_debit`
export type CreditSource = `${string}_credit`
export type BankSource = DebitSource | CreditSource
export type ShopSource = `${string}_shop`
export const sourceOf = ({ code, product }: Pick<Provider, 'code' | 'product'>) => `${code}_${product}` as BankSource | ShopSource

const productNames: Partial<Record<Product, string>> = { debit: '储蓄卡', credit: '信用卡' }
/** 工商银行储蓄卡, 京东 */
export const productName = ({ bank, product }: Pick<Provider, 'bank' | 'product'>) => bank + (productNames[product] ?? '')

type Bank = Pick<Provider, 'bank' | 'product'> & { /** what the pages call it */ name: string }
const bySource = new Map<string, Bank>([
  ...providers.map(provider => [sourceOf(provider), { bank: provider.bank, product: provider.product, name: productName(provider) }] as const),
  ...stored.map(({ source, bank, product, name }) => [source, { bank, product, name }] as const),
])
const byId = new Map(providers.map(provider => [provider.id, provider]))
/** What all formats of a source have in common. Undefined for a wallet and for rows that were typed in. */
export const bankOf = (source: string | undefined) => {
  const found = bySource.get(source ?? '')
  return found?.product === 'wallet' ? undefined : found
}
/** 微信, 招行信用卡, 工商银行储蓄卡 */
export const sourceName = (source: string) => bySource.get(source)?.name
export const providerById = (id: string | undefined) => byId.get(id ?? '')
export const isCredit = (source: string | undefined): source is CreditSource => bankOf(source)?.product === 'credit'
export const isDebit = (source: string | undefined): source is DebitSource => bankOf(source)?.product === 'debit'
export const isShop = (source: string | undefined): source is ShopSource => bankOf(source)?.product === 'shop'
export const sourcesOf = (product: Product) => [...bySource].flatMap(([source, bank]) => bank.product === product ? [source] : [])
export const debitSources = sourcesOf('debit') as DebitSource[]
/** The older format whose files cover the days of this source. */
export const storedFormat = (source: string) => stored.find(item => item.source === source && item.product !== 'wallet' && !item.daily)?.id

const joint = stored.find(item => item.oneBill)!
/** The bank with one bill for all credit cards of a person. */
export const oneBill = { bank: joint.bank, source: joint.source }
/** Starts the source account of every row that came with the mail of its day, before the bill. */
const { account, ...shown } = stored.find(item => item.daily)!.daily!
export const dailyPrefix = `${account}:`

/** The senders of bills that the mailbox knows. */
export const mailRoutes = stored.flatMap(({ mail, bank }) => mail ? [{ ...mail, bank }] : []).sort((a, b) => a.place - b.place)
export type MailRoute = typeof mailRoutes[number]
/** The mail of every day: what the pages call it, and the name of its file when it comes from the mailbox. */
export const dailyMail = mailRoutes.flatMap(({ label, bill }) => bill.in === 'daily' ? [{ ...shown, label, file: bill.file }] : [])[0]
