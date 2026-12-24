import type { Person, PersonId } from '@ledger/shared'
import { AsyncLocalStorage } from 'node:async_hooks'
import type { Prisma } from '../generated/client'
import type { EventStage } from '../ports'
import { statementSnapshot } from './ledger'
import { bankCard, isWallet, type Login, loginNumber, loginOf } from './login-accounts'

type Db = Prisma.TransactionClient
export const first: PersonId = 1
export const second: PersonId = 2
export const isPersonId = (value: unknown): value is PersonId => value === first || value === second

export const defaultNames = { firstPerson: '我', secondPerson: '家人' }
/** Common words, not names. In a text of the books they are part of the name of a shop or a dish. */
const commonWords = ['家人', '老婆']
/** What stands for the two people where their names must not go. */
const neutral = new Map<number, string>([[first, '本人'], [second, '家人']])
const nameless = new AsyncLocalStorage<true>()

/** Everything read inside gets 本人 and 家人 for the names of the two people. For all that is sent to DeepSeek. */
export const withoutNames = <T>(run: () => T) => nameless.run(true, run)

async function storedNames(db: Db) {
  const settings = await db.dashboardSettings.findUnique({ where: { id: 1 } })
  return new Map<number, string>([[first, settings?.firstPerson ?? defaultNames.firstPerson], [second, settings?.secondPerson ?? defaultNames.secondPerson]])
}
export const personNames = async (db: Db) => nameless.getStore() ? neutral : storedNames(db)

/** The names by person once the accounts belong to two people. Empty before, when nobody has to be told apart. */
export async function shownPeople(db: Db): Promise<Map<number, string>> {
  const owners = await db.account.groupBy({ by: ['personId'], where: { kind: { not: 'clearing' } } })
  return owners.length > 1 ? personNames(db) : new Map()
}
/** The same for an answer. Missing with one person. */
export const peopleField = (people: Map<number, string>): { people?: Person[] } =>
  people.size ? { people: [...people].map(([id, name]) => ({ id: id as PersonId, name })) } : {}

type Owned = { kind: string; personId: number }
/** Money on its way belongs to nobody. */
export const personOf = ({ kind, personId }: Owned, people: Map<number, string>) => {
  const person = kind === 'clearing' ? undefined : people.get(personId)
  return person === undefined ? {} : { person }
}
export async function withPeople<T extends Owned>(db: Db, accounts: T[]) {
  const people = await shownPeople(db)
  return accounts.map(account => ({ ...account, ...personOf(account, people) }))
}
/** The name of an account in a text. */
export const accountLabel = ({ name, person }: { name: string; person?: string }) => person ? `${name}（${person}）` : name

/**
 * Takes the names of the two people out of texts that go to DeepSeek. 我 is what everybody says about themselves, so it tells nothing.
 * A common word goes only from what the owner types.
 */
export async function nameRemover(db: Db, typed: boolean) {
  const names = [...await storedNames(db)].filter(([, name]) => name !== defaultNames.firstPerson && (typed || !commonWords.includes(name))).sort(([, a], [, b]) => b.length - a.length)
  if (!names.length) return (text: string) => text
  const escaped = names.map(([, name]) => name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    // A short Latin name can be part of another word.
    .map(name => `${/^[a-z\d]/i.test(name) ? '(?<![a-z\\d])' : ''}${name}${/[a-z\d]$/i.test(name) ? '(?![a-z\\d])' : ''}`)
  const pattern = new RegExp(escaped.join('|'), 'giu')
  return (text: string) => text.replace(pattern, found => neutral.get(names.find(([, name]) => name.toLowerCase() === found.toLowerCase())?.[0] ?? second)!)
}

/** Whose each login is. */
export async function loginPeople(db: Db) {
  const said = new Map((await db.loginPerson.findMany()).map(item => [item.login, item.personId]))
  return (login: Login) => (said.get(login) ?? (loginNumber(login) === 1 ? first : second)) as PersonId
}
export async function setLoginPerson(db: Db, login: Login, personId: PersonId) {
  await db.loginPerson.upsert({ where: { login }, create: { login, personId }, update: { personId } })
}

const sourceNames: Record<string, string> = { alipay: '支付宝', wechat: '微信' }
/** What each login is called: 支付宝, with the person once there are two. A further one of the same person has a number. */
export async function loginNames(db: Db, logins: Iterable<Login>) {
  const [people, ownerOf] = await Promise.all([shownPeople(db), loginPeople(db)])
  const names = new Map<Login, string>()
  for (const login of new Set(logins)) {
    const base = accountLabel({ name: sourceNames[login.split(':')[0]], person: people.get(ownerOf(login)) })
    names.set(login, [...names.values()].includes(base) ? `${base} ${loginNumber(login)}` : base)
  }
  return names
}

/**
 * Says whose every account is that the owner has not decided. The accounts of a login belong to its person. A bank card belongs to
 * the second person while only rows of that person's logins name it. An own statement, a balance or a name that the owner
 * entered speaks for the first person, or for whoever has the card by then. The same books always give the same answer.
 */
export async function assignPeople(db: Db) {
  const ownerOf = await loginPeople(db)
  const accounts = await db.account.findMany({ where: { personChosen: false, kind: { not: 'clearing' } },
    select: { id: true, name: true, personId: true, snapshots: { select: { id: true } } } })
  const cards = new Map<string, boolean>()
  for (const { id, source, login } of await db.$queryRaw<{ id: string; source: string; login: string }[]>`
    SELECT DISTINCT p.accountId AS id, r.source, r.sourceAccount AS login
    FROM postings p JOIN transactions t ON t.id = p.transactionId JOIN source_records r ON r.id = t.sourceRecordId
    WHERE p.accountId GLOB 'bank:*'`) {
    cards.set(id, (cards.get(id) ?? true) && isWallet(source) && ownerOf(login) === second)
  }
  const moved: Record<PersonId, string[]> = { 1: [], 2: [] }
  for (const { id, name, personId, snapshots } of accounts) {
    const own = loginOf(id)
    const [, bank, digits] = bankCard.exec(id) ?? []
    if (!own && (!bank || ![`${bank} ${digits}`, `${bank}信用卡 ${digits}`].includes(name) || snapshots.some(item => !item.id.startsWith(statementSnapshot)))) continue
    const person = own ? ownerOf(own.login) : cards.get(id) ? second : first
    if (person !== personId) moved[person].push(id)
  }
  for (const person of [first, second]) {
    if (moved[person].length) await db.account.updateMany({ where: { id: { in: moved[person] } }, data: { personId: person } })
  }
}

/** Accounts can appear or get their first rows in every other stage, so this one is the last. */
export const peopleStage: EventStage = {
  async run(tx, changedIds) {
    await assignPeople(tx)
    return changedIds
  },
}
