import { Prisma } from '../../generated/client'
import { debitSources, type DebitSource } from '../../ingest/parsers/debit'
import { personName, withoutPrefix } from './person-name'

export const cardSources = ['cmb_credit', ...debitSources] as const
export const isCard = (source: string | undefined): source is 'cmb_credit' | DebitSource => cardSources.some(item => item === source)

// Card statements print the full name where the wallet export masks it.
export function personalCardName(name: string) {
  const text = withoutPrefix(name.replace(/\s/g, ''))
  return /^\p{Script=Han}{2,4}$/u.test(text) || text.includes('*')
}
/** A name that never leaves this machine, whatever kind of row it stands on. */
export const privateName = (name: string, source: string | undefined) => personName(name) || isCard(source) && personalCardName(name)

/** One event (alias e) or its observations (alias o) show a payment between persons. */
export const personEvidence = Prisma.sql`(
  e.kind = 'transfer' OR instr(e.counterparty, '*') > 0 OR instr(e.counterparty, '＊') > 0
  OR coalesce(e.category, '') GLOB '*转账*' OR coalesce(e.category, '') GLOB '*红包*'
  OR coalesce(e.category, '') GLOB '*亲友代付*' OR coalesce(e.category, '') GLOB '*二维码付*'
  OR coalesce(e.category, '') GLOB '*二维码收款*'
  OR coalesce(json_extract(o.payload, '$.type'), '') GLOB '*转账*'
  OR coalesce(json_extract(o.payload, '$.type'), '') GLOB '*红包*'
  OR coalesce(json_extract(o.payload, '$.type'), '') GLOB '*亲友代付*'
  OR coalesce(json_extract(o.payload, '$.type'), '') GLOB '*二维码付*'
  OR coalesce(json_extract(o.payload, '$.type'), '') GLOB '*二维码收款*'
)`

const texts = [Prisma.sql`e.category`, Prisma.sql`e.description`, Prisma.sql`json_extract(o.payload, '$.type')`, Prisma.sql`json_extract(o.payload, '$.description')`]
const contains = (words: string[], fields = texts) => Prisma.sql`(${Prisma.join(fields.flatMap(text =>
  words.map(word => Prisma.sql`instr(upper(coalesce(${text}, '')), ${word}) > 0`)), ' OR ')})`

/** A bill that several persons share. */
export const groupEvidence = contains(['群收款', 'AA收款', 'AA付款', 'AA制'])
/** A payment by code: the wallet does not say if a shop or a person holds the code. */
export const codeEvidence = contains(['收钱码', '收款码', '赞赏码', '二维码收款', '二维码付', '扫码收款', '扫码付款', '面对面', '个人收款'])
/** A wallet names the person who paid by the owner's code, or whom the owner paid directly. For a refund this also reads the purchase. */
export const directEvidence = Prisma.sql`(${groupEvidence} OR ${contains(['转账', '红包', '亲友代付', '赞赏', '个人收款'], [texts[0], texts[2]])}
  OR (e.kind = 'income' AND ${codeEvidence}))`
/** Payments the ledger does not ask about, although their names stay on this machine. */
export const sharedEvidence = Prisma.sql`(${groupEvidence} OR ${codeEvidence})`

/** The statement parser could not rule out that the name is a person. */
export const flaggedEvidence = Prisma.sql`coalesce(json_extract(o.payload, '$.private'), 0) = 1`
/** Every reason to keep the name of one event on this machine. */
export const privateEvidence = Prisma.sql`(${personEvidence} OR ${sharedEvidence} OR ${flaggedEvidence})`
