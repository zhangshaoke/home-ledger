import type { Product, Provider } from './contract'
import { providers } from './generated/list'

export { providers }

/** Where the rows of a bank come from: bank and product, whatever the format of the file. */
export type DebitSource = `${string}_debit`
export type CreditSource = `${string}_credit`
export type BankSource = DebitSource | CreditSource
export const sourceOf = ({ code, product }: Pick<Provider, 'code' | 'product'>) => `${code}_${product}` as BankSource

const productNames: Partial<Record<Product, string>> = { debit: '储蓄卡', credit: '信用卡' }
/** 工商银行储蓄卡 */
export const productName = ({ bank, product }: Pick<Provider, 'bank' | 'product'>) => bank + (productNames[product] ?? '')

const bySource = new Map(providers.map(provider => [sourceOf(provider) as string, provider]))
const byId = new Map(providers.map(provider => [provider.id, provider]))
/** One of the formats of a source, for what all of them have in common. Undefined for the importers that have no folder. */
export const bankOf = (source: string | undefined): Pick<Provider, 'code' | 'bank' | 'product'> | undefined => bySource.get(source ?? '')
export const providerById = (id: string | undefined) => byId.get(id ?? '')
export const isCredit = (source: string | undefined): source is CreditSource => source === 'cmb_credit' || bankOf(source)?.product === 'credit'
export const sourcesOf = (product: Product) => [...bySource].flatMap(([source, provider]) => provider.product === product ? [source as BankSource] : [])
