import type { Prisma } from '../generated/client'
import { cardAccounts } from './cards'

/** currency: only if it is not yuan */
export type Account = { id: string; name: string; kind: string; currency?: string }
/** The sourceAccount of every row of one Alipay or WeChat login: 'alipay' for the first one, then 'alipay:2'. */
export type Login = string
export const isWallet = (source: string | undefined): source is 'wechat' | 'alipay' => source === 'wechat' || source === 'alipay'

/** 余额宝, with the rows that Alipay prints as 余额. It moves money between them without always printing a row. */
export const alipayId = 'alipay-balance'
/** 花呗 and 信用购 of any bank. Alipay collects them in one bill. */
export const huabei: Account = { id: 'huabei', name: '花呗', kind: 'liability' }

/** 1 for the first login of a wallet. */
export const loginNumber = (login: Login) => Number(login.split(':')[1] ?? 1)
export const nextLogin = (source: string, known: Iterable<Login>) => {
  const last = Math.max(0, ...[...known].map(loginNumber))
  return last ? `${source}:${last + 1}` : source
}
/** The id of an account of the first login, for this one. */
export const ownId = (login: Login, id: string) => loginNumber(login) === 1 ? id : `${id}:${loginNumber(login)}`
export const ownAccount = <T extends Account>(login: Login, account: T): T => ({ ...account, id: ownId(login, account.id) })
export const isAlipayWallet = (id: string) => id === alipayId || id.startsWith(alipayId + ':')
/** Accounts that exist once for every login. A bank card is the same account for everyone who pays with it. */
const isPersonal = (id: string) => /^(?:alipay-balance|huabei|wechat-(?:balance|fund|merchant|licaitong))$/.test(id)

const walletNames = { alipay: '余额宝', wechat: '微信零钱' }
const walletIds = { alipay: alipayId, wechat: 'wechat-balance' }
/** The login an account came with, such as alipay:2 for huabei:2. wallet: the account is what the login is known by. */
export function loginOf(accountId: string): { login: Login; wallet: boolean } | null {
  const [, base, further = ''] = /^(alipay-balance|alipay-invest|huabei|wechat-(?:balance|fund|merchant|licaitong))(:\d+)?$/.exec(accountId) ?? []
  return base ? { login: (base.startsWith('wechat') ? 'wechat' : 'alipay') + further, wallet: Object.values(walletIds).includes(base) } : null
}

/** The wallets of which two people have one in the books. */
export async function sharedWallets(db: Prisma.TransactionClient) {
  const logins = await db.sourceRecord.groupBy({ by: ['source', 'sourceAccount'], where: { source: { in: ['wechat', 'alipay'] } } })
  return [...new Set(logins.map(item => item.source))].filter(source => logins.filter(item => item.source === source).length > 1)
}

/** Banks that print their name with and without 中国, or have an official and a common name. */
const bankNames: Record<string, string> = { 邮政储蓄银行: '邮储银行', 上海浦东发展银行: '浦发银行', 浦东发展银行: '浦发银行' }
const withPrefix = new Set(['工商银行', '农业银行', '建设银行', '光大银行', '民生银行', '邮储银行', '邮政储蓄银行'])
export function bankName(printed: string) {
  const short = printed.startsWith('中国') && withPrefix.has(printed.slice(2)) ? printed.slice(2) : printed
  return bankNames[short] ?? short
}
export const bankCard = /^bank:([^:]+):(\d{4})$/
/** The same for an account in another currency under the card, such as bank:兴业银行:1357:HKD. */
export const anyBankCard = /^bank:([^:]+):(\d{4})(?::([A-Z]{3}))?$/
/** The same for two accounts of one card: the bank under any of its names, the last four digits, and the type of the card. */
export function cardKey({ id, kind }: Pick<Account, 'id' | 'kind'>) {
  const [, bank, digits] = bankCard.exec(id) ?? []
  return bank ? JSON.stringify([bankName(bank), digits, kind === 'liability']) : null
}

/** Says which stored account the account that a row prints really is. */
export async function accountPlacer(db: Prisma.TransactionClient, login?: Login) {
  const cards = await cardAccounts(db)
  const known = new Map<string, Account>()
  for (const account of await db.account.findMany({ where: { id: { startsWith: 'bank:' } }, select: { id: true, name: true, kind: true }, orderBy: { id: 'asc' } })) {
    const key = cardKey(account)
    if (key && !known.has(key)) known.set(key, account)
  }
  return {
    prefer: cards.prefer,
    place(printed: Account): Account {
      if (login && isPersonal(printed.id)) return ownAccount(login, printed)
      const account = cards.place(printed)
      const key = cardKey(account)
      if (!key) return account
      const same = known.get(key)
      if (!same) known.set(key, account)
      return same ?? account
    },
  }
}

/** The bill of 花呗 is named after 信用购 too once the login paid with that. A name that the owner gave stays. */
export async function nameCredit(db: Prisma.TransactionClient, login: Login) {
  const used = await db.$queryRaw<unknown[]>`
    SELECT 1 FROM source_records r JOIN observations o ON o.sourceRecordId = r.id
    WHERE r.sourceAccount = ${login} AND json_extract(o.payload, '$.method') LIKE '%信用购%' LIMIT 1`
  const names = [huabei.name, '花呗/信用购']
  const [from, to] = used.length ? names : names.reverse()
  await db.account.updateMany({ where: { id: ownId(login, huabei.id), name: from }, data: { name: to } })
}

/** Accounts of one card that were made under two names of its bank become one. */
export async function foldBankNames(tx: Prisma.TransactionClient) {
  const groups = new Map<string, Prisma.AccountGetPayload<{ include: { snapshots: true; _count: { select: { postings: true; holdings: true } } } }>[]>()
  for (const account of await tx.account.findMany({ where: { id: { startsWith: 'bank:' } }, orderBy: { id: 'asc' }, include: { snapshots: true, _count: { select: { postings: true, holdings: true } } } })) {
    const key = cardKey(account)
    if (key) groups.set(key, [...groups.get(key) ?? [], account])
  }
  for (const group of groups.values()) {
    if (group.length < 2) continue
    // The account the owner did most with stays.
    const [target, ...others] = group.sort((a, b) => b.snapshots.length - a.snapshots.length || b._count.postings - a._count.postings)
    const days = new Set(target.snapshots.map(item => item.effectiveAt.slice(0, 10)))
    for (const other of others) {
      if (other._count.holdings || other.mode !== target.mode || other.currency !== target.currency) continue
      for (const { id, effectiveAt } of other.snapshots) {
        const day = effectiveAt.slice(0, 10)
        if (days.has(day)) await tx.balanceSnapshot.delete({ where: { id } })
        else await tx.balanceSnapshot.update({ where: { id }, data: { accountId: target.id } })
        days.add(day)
      }
      await renameAccount(tx, other.id, target.id)
      const kept = target
      await tx.account.update({ where: { id: target.id }, data: { dashboardGroup: kept.dashboardGroup ?? other.dashboardGroup, institution: kept.institution ?? other.institution,
        last4: kept.last4 ?? other.last4, repaymentDay: kept.repaymentDay ?? other.repaymentDay } })
      await tx.account.delete({ where: { id: other.id } })
    }
  }
}

async function renameAccount(tx: Prisma.TransactionClient, from: string, to: string) {
  await tx.posting.updateMany({ where: { accountId: from }, data: { accountId: to } })
  await tx.ownerCorrection.updateMany({ where: { field: 'account', value: from }, data: { value: to } })
  await tx.recurringCharge.updateMany({ where: { accountId: from }, data: { accountId: to } })
  await tx.$executeRaw`UPDATE match_decisions SET patch = replace(patch, ${JSON.stringify(from)}, ${JSON.stringify(to)}) WHERE patch IS NOT NULL`
}

/** What the owner said about rows that turn out to be of another login: 支付宝 meant the Alipay of that person. */
export async function moveCorrections(tx: Prisma.TransactionClient, login: Login, ids: string[]) {
  const said: { eventId: string; field: string; value: string }[] = []
  for (let i = 0; i < ids.length; i += 400) said.push(...await tx.ownerCorrection.findMany({ where: { eventId: { in: ids.slice(i, i + 400) }, field: 'account' } }))
  for (const { eventId, field, value } of said) {
    if (!isPersonal(value)) continue
    const { name, kind } = await tx.account.findUniqueOrThrow({ where: { id: value } })
    const printed = Object.entries(walletIds).find(([, id]) => id === value)?.[0] as keyof typeof walletNames | undefined
    const account = ownAccount(login, { id: value, name: printed ? walletNames[printed] : name, kind })
    await tx.account.upsert({ where: { id: account.id }, update: {}, create: account })
    await tx.ownerCorrection.update({ where: { eventId_field: { eventId, field } }, data: { value: account.id } })
  }
}
