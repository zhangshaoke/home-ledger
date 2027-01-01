import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import type { InboxActionInput, InboxItem, InboxType } from '@ledger/shared'
import { retryWrite } from '../database'
import type { Prisma, PrismaClient } from '../generated/client'
import type { InboxContributor } from '../ports'
import type { Imports } from './imports'
import { anyBankCard, bankName } from './login-accounts'
import type { StoredCoverage } from './logins'
import { accountLabel, withPeople } from './people'
import { bankOf, productName } from './providers/index'

const waiting = { status: 'waiting_card' }
const openFiles = (coverage: string | null) => (JSON.parse(coverage ?? '[]') as StoredCoverage[]).filter(file => file.card === '')
const isDigits = (text: string) => /^\d{4}$/.test(text)

/** The cards of this bank and kind in the books, by their last four digits. */
async function knownCards(db: Prisma.TransactionClient, source: string) {
  const { bank, product } = bankOf(source)!
  const accounts = await withPeople(db, await db.account.findMany({ where: { id: { startsWith: 'bank:' } }, orderBy: { id: 'asc' } }))
  return new Map(accounts.flatMap(account => {
    const [, printed, digits, currency] = anyBankCard.exec(account.id) ?? []
    if (!digits || bankName(printed) !== bank || (account.kind === 'liability') !== (product === 'credit')) return []
    // The accounts of a card in several currencies are one answer.
    const name = currency && account.name.endsWith(` ${currency}`) ? account.name.slice(0, -currency.length - 1) : account.name
    return [[digits, accountLabel({ ...account, name: name.includes(digits) ? name : `${name} ${digits}` })]]
  }))
}

/**
 * Asks which card a statement is of when it prints no number. Only the owner can tell, also when the books have one card of the bank:
 * the file can be of another one, and its rows would get into the wrong account.
 */
export class CardInbox implements InboxContributor {
  readonly types: InboxType[] = ['card']

  constructor(private readonly db: PrismaClient, private readonly imports: Imports) {}

  async list(): Promise<InboxItem[]> {
    const batches = await this.db.importBatch.findMany({ where: waiting, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] })
    const items: InboxItem[] = []
    for (const batch of batches) for (const { hash, source, parsed, spans = [], typed } of openFiles(batch.coverage)) {
      const name = productName(bankOf(source)!)
      const [from] = spans.map(span => span.from).sort()
      const to = spans.map(span => span.to).sort().at(-1)
      const action = (id: string, label: string) => ({ id, label, input: 'none' as const, suggestion: null })
      items.push({
        id: `card:${batch.id}:${hash}`, type: 'card', title: '这是哪张卡的账单？',
        detail: `${batch.filename} · ${name} · ${from} 至 ${to} · ${parsed} 笔。账单里没有印卡号。${typed ? `账本里还没有尾号 ${typed} 的${name}，请核对卡号。` : ''}`,
        month: null, createdAt: batch.createdAt.toISOString(), transactions: [], batchId: batch.id, accountId: null,
        actions: [
          ...(typed ? [action(`new:${typed}`, `卡号没错，是 ${typed}`)] : []),
          ...[...await knownCards(this.db, source)].map(([digits, label]) => action(`card:${digits}`, label)),
          { id: 'digits', label: typed ? '改卡号' : '确定', input: 'text' as const, suggestion: null },
        ],
      })
    }
    return items
  }

  /** The caller holds the import lock. */
  async act(id: string, { action, value = '' }: InboxActionInput) {
    const [, batchId, hash] = /^card:([a-f0-9]{64}):([a-f0-9]{64})$/.exec(id) ?? []
    const batch = batchId && await this.db.importBatch.findUnique({ where: { id: batchId } })
    if (!batch) throw new NotFoundException()
    const coverage = JSON.parse(batch.coverage ?? '[]') as StoredCoverage[]
    const file = coverage.find(item => item.hash === hash)
    if (!file) throw new NotFoundException()
    if (file.card !== '') throw new ConflictException('This file already has a card')
    const [, kind, chosen] = /^(card|new):(\d{4})$/.exec(action) ?? []
    const digits = action === 'digits' ? value.normalize('NFKC').trim() : chosen ?? ''
    if (!isDigits(digits)) throw new BadRequestException('请输入卡号的后四位数字')
    const known = (await knownCards(this.db, file.source)).has(digits)
    if (kind === 'card' && !known || kind === 'new' && digits !== file.typed) throw new BadRequestException('Unknown card')
    // A mistyped number would make a new account, so a card that is not in the books is asked once more.
    if (known || kind === 'new') file.card = digits
    else file.typed = digits
    const updated = await retryWrite(() => this.db.importBatch.update({ where: { id: batch.id }, data: { coverage: JSON.stringify(coverage) } }))
    if (!coverage.some(item => item.card === '')) await this.imports.answered(updated)
  }
}
