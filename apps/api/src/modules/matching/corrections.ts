import { BadRequestException, NotFoundException } from '@nestjs/common'
import type { InboxActionInput } from '@ledger/shared'
import type { Prisma } from '../../generated/client'
import { unconfirmedReason } from '../../ingest/daily'
import { funding, fundTransitReason, paidByOtherReason } from '../../ingest/ledger'
import { accountPlacer, alipayId, isWallet, ownId } from '../../ingest/login-accounts'
import type { BillRow, Statement } from '../../ingest/parser'
import { contradictedReason, loanContradicted, loanKept, possiblySameReason } from '../../ingest/providers/booking'
import { isShop } from '../../ingest/providers/index'
import { isCard } from '../categories/privacy'
import { hiddenIds } from '../hidden/hidden'
import { outsideReason, transitId, unknownReason } from './candidates'
import { applyExchange, exchangeField } from './exchange'
import { answerField, type ShopAnswer } from './shops'

export const states = new Map([['captured', 'posted'], ['not_charged', 'voided']])

/** The counterpart of an Alipay row can be the other pocket of the same account. */
const isPocket = (record: { source: string; sourceAccount: string } | null, accountId: string) => record?.source === 'alipay' && accountId === ownId(record.sourceAccount, alipayId)

export async function saveCorrection(tx: Prisma.TransactionClient, id: string, input: InboxActionInput) {
  const entry = await tx.transaction.findUnique({ where: { id }, include: { sourceRecord: { select: { source: true, sourceAccount: true } } } })
  if (!entry?.sourceRecordId || entry.mergedIntoId) throw new NotFoundException()
  let field: string
  let value: string
  const state = states.get(input.action)
  const answer = async (value: ShopAnswer) => { await tx.ownerCorrection.upsert({ where: { eventId_field: { eventId: id, field: answerField } }, update: { value }, create: { eventId: id, field: answerField, value } }) }
  // The first answer stays what it is. This one decides only whether the two are joined.
  if (state && entry.reason === contradictedReason) return answer(state === 'posted' ? 'apart' : 'same')
  if (state === 'posted' && [loanContradicted, loanKept].includes(entry.reason ?? '')) return answer('apart')
  if (entry.reason === loanContradicted && ['loan', 'shop_debt'].includes(input.action)) return answer(input.action === 'loan' ? 'loan' : 'same')
  const inTransit = async () => (await tx.posting.findMany({ where: { transactionId: id, accountId: transitId }, select: { id: true } }))
    .some(leg => !leg.id.startsWith('match:'))
  if (state) {
    if (entry.kind === 'transfer' && state === 'posted' && entry.reason !== possiblySameReason) throw new BadRequestException('Choose the transfer counterpart')
    // A bank statement lists only what was booked. The daily mail also lists what the bank gave back later.
    if (state === 'voided' && ![unconfirmedReason, possiblySameReason].includes(entry.reason ?? '') && isCard(entry.sourceRecord?.source ?? '')) throw new BadRequestException('A row of a bank statement was charged')
    field = 'state'
    value = state
    if (isShop(entry.sourceRecord?.source) && state === 'posted' && entry.reason === possiblySameReason) await answer('other')
  } else if (input.action === 'funding_account' && input.value) {
    const account = await tx.account.findUnique({ where: { id: input.value } })
    // What is left of a loan follows from its payments. A payment cannot be booked into it.
    if (!account || account.id === transitId || account.dashboardGroup === 'loan') throw new BadRequestException('Invalid funding account')
    if (entry.kind === 'transfer') {
      if (!await inTransit() || !isPocket(entry.sourceRecord, account.id) && await tx.posting.findFirst({ where: { transactionId: id, accountId: account.id } })) throw new BadRequestException('Invalid transfer counterpart')
    }
    field = 'account'
    value = account.id
  } else if (input.action === 'outside_account' && entry.kind === 'transfer') {
    if (!await inTransit()) throw new BadRequestException('Invalid transfer counterpart')
    field = 'counterpart'
    value = 'outside'
  } else if (input.action === 'link_refund' && input.value && entry.kind === 'refund') {
    const parent = await tx.transaction.findUnique({ where: { id: input.value } })
    if (!parent || (await hiddenIds(tx)).has(parent.id) || parent.kind !== 'expense' || parent.state === 'voided' || parent.currency !== entry.currency ||
        parent.effectiveAt.slice(0, 10) > entry.effectiveAt.slice(0, 10)) throw new BadRequestException('Invalid original transaction')
    field = 'parent'
    value = parent.mergedIntoId ?? parent.id
  } else throw new BadRequestException('Invalid unresolved action')
  // The last answer about the other account counts.
  const replaced = { account: 'counterpart', counterpart: 'account' }[field]
  if (replaced) await tx.ownerCorrection.deleteMany({ where: { eventId: id, field: replaced } })
  await tx.ownerCorrection.upsert({
    where: { eventId_field: { eventId: id, field } }, update: { value }, create: { eventId: id, field, value },
  })
}

export async function applyCorrections(tx: Prisma.TransactionClient, id: string) {
  const fields = await tx.ownerCorrection.findMany({
    where: { eventId: id },
    orderBy: [{ updatedAt: 'asc' }, { eventId: 'asc' }],
  })
  if (!fields.length) return
  const values = new Map(fields.map(item => [item.field, item.value]))
  const exchanged = values.get(exchangeField)
  if (exchanged) return applyExchange(tx, id, exchanged)
  const row = await tx.transaction.findUnique({ where: { id }, include: { postings: true, sourceRecord: true } })
  if (!row) return
  const fundable = ['unknown_funding_account', 'unproven_split_funding', paidByOtherReason].includes(row.reason ?? '')
  const state = values.get('state') ?? (values.has('account') && fundable ? 'posted' : row.state)
  let reason = row.reason
  const data: Prisma.TransactionUncheckedUpdateInput = {}
  const parentId = values.get('parent')
  if (parentId) {
    const parent = await tx.transaction.findUnique({ where: { id: parentId }, select: { id: true, mergedIntoId: true } })
    if (parent) {
      data.parentId = parent.mergedIntoId ?? parent.id
      if (reason === 'unlinked_refund') reason = null
    }
  }

  // A row that only makes way for a loan is no row that the owner crossed out. It can come back.
  if (state === 'voided' && (values.has('state') || row.reason !== loanKept)) {
    await tx.posting.deleteMany({ where: { transactionId: { in: [row.id, `${row.id}:fee`] } } })
    await tx.transaction.updateMany({ where: { id: { in: [row.id, `${row.id}:fee`] } }, data: { ...data, state, reason: null } })
    return
  }
  const requestedAccount = values.get('account')
  let accountId = requestedAccount
  if (!accountId && (values.has('state') || parentId) && row.postings.length === 0 && row.kind !== 'transfer') {
    const parent = parentId && await tx.posting.findFirst({ where: { transactionId: typeof data.parentId === 'string' ? data.parentId : parentId } })
    accountId = parent ? parent.accountId : undefined
    if (!accountId && row.sourceRecord) {
      const observation = await tx.observation.findFirst({
        where: { sourceRecordId: row.sourceRecord.id }, orderBy: [{ exportedAt: 'desc' }, { id: 'asc' }],
      })
      const printed = observation && funding(row.sourceRecord.source as Statement['source'], (JSON.parse(observation.payload) as BillRow).method)
      if (printed) {
        const { id, name, kind } = (await accountPlacer(tx, isWallet(row.sourceRecord.source) ? row.sourceRecord.sourceAccount : undefined)).place(printed)
        const account = { id, name, kind }
        await tx.account.upsert({ where: { id: account.id }, update: {}, create: account })
        accountId = account.id
      }
    }
  }
  if (row.kind === 'transfer') {
    const leg = row.postings.find(p => p.accountId === transitId && !p.id.startsWith('match:'))
    if (requestedAccount && leg && (isPocket(row.sourceRecord, requestedAccount) || !row.postings.some(p => p.accountId === requestedAccount))) {
      await tx.posting.update({ where: { id: leg.id }, data: { accountId: requestedAccount } })
      if (reason === unknownReason) reason = null
    } else if (values.has('counterpart') && leg && reason === unknownReason) reason = outsideReason
  } else if (accountId) {
    const leg = row.postings[0]
    if (leg && leg.accountId !== accountId) await tx.posting.update({ where: { id: leg.id }, data: { accountId } })
    if (!leg) await tx.posting.create({ data: {
      id: `correction:${row.id}:funding`, transactionId: row.id, accountId,
      amountCents: row.kind === 'expense' ? -row.amountCents : row.amountCents,
      currency: row.currency, effectiveAt: row.effectiveAt,
    } })
    if (['unknown_funding_account', 'unproven_split_funding', paidByOtherReason].includes(reason ?? '')) reason = null
  }
  if (values.has('state')) {
    const open = row.kind === 'transfer' && !requestedAccount && row.postings.some(leg => leg.accountId === transitId)
    // That it is another payment does not say where the money went.
    reason = open && [possiblySameReason, contradictedReason, unknownReason].includes(row.reason ?? '') ? values.has('counterpart') ? outsideReason : row.category === '投资理财' ? fundTransitReason : unknownReason
      : row.kind === 'refund' && !row.parentId && !parentId ? 'unlinked_refund'
      : row.kind !== 'transfer' && row.postings.length === 0 && !accountId ? 'unknown_funding_account' : null
  }
  await tx.transaction.update({ where: { id: row.id }, data: { ...data, state, reason } })
}
