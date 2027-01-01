import type { Account } from './login-accounts'
import type { ShopSource } from './providers/index'

type Own = { account: Account; names: RegExp }
/** What a shop itself keeps for its customer. credit: what was bought with it is owed to the shop until it is repaid, as with 花呗. */
const shops: Record<string, { name: RegExp; credit: Own; others: Own[] }> = {
  jd_shop: {
    name: /京东|网银在线|jingdong|\bjd\b/i,
    credit: { account: { id: 'jd-baitiao', name: '京东白条', kind: 'liability' }, names: /^(?:京东)?白条(?!.*[+＋&、])/ },
    others: [
      { account: { id: 'jd-xiaojinku', name: '京东小金库', kind: 'fund' }, names: /^(?:京东)?小金库(?:零用钱)?$/ },
      { account: { id: 'jd-balance', name: '京东钱包余额', kind: 'wallet' }, names: /^(?:京东)?(?:钱包|账户)?余额$/ },
    ],
  },
  meituan_shop: {
    name: /美团|大众点评|三快|meituan|dianping/i,
    credit: { account: { id: 'meituan-yuefu', name: '美团月付', kind: 'liability' }, names: /^(?:美团)?月付(?!.*[+＋&、])/ },
    others: [{ account: { id: 'meituan-balance', name: '美团余额', kind: 'wallet' }, names: /^(?:美团)?(?:钱包|账户)?余额$/ }],
  },
}

/** The account a shop keeps itself, by the way of payment that it prints. */
export function shopAccount(source: ShopSource, method: string) {
  const { credit, others } = shops[source]
  return [credit, ...others].find(({ names }) => names.test(method.replace(/\s/g, '')))?.account
}
/** What is owed to the shop. */
export const shopCredit = (source: ShopSource) => shops[source].credit.account
/** Whether the account is one that a shop keeps. */
export const isShopAccount = (id: string) => Object.values(shops).some(({ credit, others }) => [credit, ...others].some(({ account }) => account.id === id))
/** Whether a bank or a wallet names this shop. */
export const namesShop = (source: ShopSource, text: string) => shops[source].name.test(text.normalize('NFKC'))
/** Somebody else paid. */
export const shopOtherPayer = (method: string) => /^(?:京东)?亲密[卡付]/.test(method) ? '亲密卡' : null
/** The wallet that the shop was paid through, which then has the same payment in its own file. */
export const shopWallet = (method: string) => /微信|财付通/.test(method) ? 'wechat' : /支付宝|花呗/.test(method) ? 'alipay' : undefined
