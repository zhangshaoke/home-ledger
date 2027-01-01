import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import type { InboxAction, InboxActionInput, InboxItem, InboxType, TransactionView } from '@ledger/shared'
import type { Prisma, PrismaClient } from '../../generated/client'
import { unconfirmedReason } from '../../ingest/daily'
import { fundTransitReason, isFundTransitDescription, paidByOtherReason } from '../../ingest/ledger'
import { accountLabel, withPeople } from '../../ingest/people'
import { debitSources } from '../../ingest/providers/index'
import { accountContradicted, contradictedReason, exchangeContradicted, loanContradicted, possiblySameReason } from '../../ingest/providers/booking'
import { digest } from '../../ingest/archive'
import type { EventPipeline, InboxContributor, TransactionViews } from '../../ports'
import { type Event, outsideReason, transitId, unknownReason } from '../matching/candidates'
import { isCard } from '../categories/privacy'
import { hiddenIds } from '../hidden/hidden'
import { saveCorrection, states } from '../matching/corrections'
import { printedDigits } from '../matching/counterparts'
import { chosenQuestions, dropChosen, keepChosen } from '../matching/chosen'
import { answerExchange, exchangeDoubts, exchanges, keepExchange, possibleExchange } from '../matching/exchange'
import { ambiguousReason, type Matching, matchWrite } from '../matching/matching'
import { contradictions, loanDoubts } from '../matching/shops'

const action = (id: string, label: string, input: InboxAction['input']): InboxAction => ({ id, label, input, suggestion: null })
const exchangeId = 'exchange:'
const groupId = (group: Event[]) => digest(JSON.stringify(group.map(event => event.id)))

async function unresolvedGroups(tx: Prisma.TransactionClient, hidden: Set<string>) {
  const found = (await tx.transaction.findMany({
    where: {
      sourceRecordId: { not: null }, mergedIntoId: null, state: { not: 'voided' },
      OR: [{ state: 'unresolved' }, { reason: { notIn: [ambiguousReason, fundTransitReason, outsideReason] } }],
    },
    orderBy: { id: 'asc' },
    select: { id: true, effectiveAt: true, state: true, kind: true, reason: true, category: true, counterparty: true,
      currency: true, amountCents: true, description: true, sourceRecord: { select: { source: true } }, postings: { select: { id: true, accountId: true, amountCents: true, account: { select: { name: true, last4: true } } } } },
  })).filter(row => !hidden.has(row.id)).map(row => ({ ...row,
    // Prisma cannot split a query for ordered postings of many rows. Their ids are new after every reading, so the question goes without them.
    postings: row.postings.sort((a, b) => a.id < b.id ? -1 : 1).map(({ accountId, amountCents, account }) => ({ accountId, amountCents, account })) }))
  const contradicted = await contradictions(tx, found.flatMap(row => row.reason === contradictedReason ? [row.id] : []), hidden)
  const doubts = await exchangeDoubts(tx, found.flatMap(row => row.reason === exchangeContradicted ? [row.id] : []), hidden)
  const lent = await loanDoubts(tx, found.flatMap(row => row.reason === loanContradicted ? [row.id] : []), hidden)
  const chosen = await chosenQuestions(tx, found.flatMap(row => row.reason === accountContradicted ? [row.id] : []), hidden)
  // Like an exchange, it is only asked while the owner can see both sides.
  // That question also shows the other row, which does not ask for its own side at the same time.
  const shown = new Set([...chosen.values()].flatMap(({ doubts }) => doubts.map(({ other }) => other.id)))
  const rows = found.filter(row => !(shown.has(row.id) && row.reason === unknownReason) && !contradicted.get(row.id)?.hidden && !doubts.get(row.id)?.hidden && !lent.get(row.id)?.hidden && (row.reason !== accountContradicted || chosen.has(row.id)))
  const groups = new Map<string, typeof rows>()
  for (const row of rows) {
    if (row.state === 'posted' && row.kind === 'transfer' && row.reason === 'unknown_transfer_counterpart' &&
        row.sourceRecord?.source === 'alipay' && row.category === '投资理财' && isFundTransitDescription(row.description)) continue
    // A refund counts in its month under the category of its merchant, with or without its purchase. The transaction list shows the mark.
    if (row.state === 'posted' && row.kind === 'refund' && row.reason === 'unlinked_refund') continue
    const key = row.reason === paidByOtherReason ? paidByOtherReason + row.kind : row.kind === 'refund' || isOwnTransfer(row) || [unconfirmedReason, possiblySameReason, accountContradicted, contradictedReason, exchangeContradicted, loanContradicted].includes(row.reason ?? '') ? row.id : JSON.stringify([row.counterparty, row.kind, row.category, row.reason])
    const group = groups.get(key)
    if (group) group.push(row)
    else groups.set(key, [row])
  }
  return [...groups.values()].map(group => ({
    key: digest(JSON.stringify(group, (_, value) => typeof value === 'bigint' ? String(value) : value)), group,
    ...(group[0].reason === contradictedReason && { against: contradicted.get(group[0].id)! }), doubt: doubts.get(group[0].id), lent: lent.get(group[0].id), chosen: chosen.get(group[0].id),
  }))
}

type Row = Awaited<ReturnType<typeof unresolvedGroups>>[number]['group'][number]

/** A bank row that moved money to or from another account of the owner. Each can have a different one. */
function isOwnTransfer(row: { kind: string; reason: string | null; sourceRecord: { source: string } | null }) {
  return row.kind === 'transfer' && row.reason === unknownReason && debitSources.some(source => source === row.sourceRecord?.source)
}

const format = (cents: bigint, currency: string) =>
  new Intl.NumberFormat('zh-CN', { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(Number(cents) / 100)

const numbered = ({ name, last4, person }: { name: string; last4: string | null; person?: string }) =>
  accountLabel({ name: last4 && !name.includes(last4) ? `${name}（${last4}）` : name, person })

function transferTitle(row: Row, people: Map<string, string | undefined>, digits?: string) {
  const leg = row.postings.find(posting => posting.accountId !== transitId)
  return [row.effectiveAt.slice(0, 10), numbered({ name: leg?.account.name ?? '', last4: leg?.account.last4 ?? null, person: people.get(leg?.accountId ?? '') }),
    `${leg && leg.amountCents > 0n ? '转入' : '转出'} ${format(row.amountCents, row.currency)}`, digits && `对方尾号 ${digits}`].filter(Boolean).join(' · ')
}

function groupTitle(group: Row[]) {
  const totals = new Map<string, bigint>()
  for (const row of group) totals.set(row.currency, (totals.get(row.currency) ?? 0n) + row.amountCents)
  const amounts = [...totals].map(([currency, total]) => format(total, currency))
  const name = group[0].reason === paidByOtherReason ? `别人付款的${group[0].kind === 'refund' ? '退款' : '消费'}` : group[0].counterparty || '流水需要确认'
  return `${name} · ${group.length} 笔 · 合计 ${amounts.join(' / ')}`
}

function chosenText(kind: string, { accountId, doubts: [doubt], file }: NonNullable<Awaited<ReturnType<typeof unresolvedGroups>>[number]['chosen']>, accounts: Map<string, string>) {
  const found = file === null ? '后来的账单' : `「${file}」`
  if (doubt.accountId === accountId) return `你选过这笔钱的另一边是「${accounts.get(accountId)}」。${found}里，这个账户有同样金额的一笔，可能就是它。现在两笔都先照原样记着。`
  const said = accountId === undefined ? '你回答过，这笔钱的另一边是「不在账本里的账户」'
    : `你选过这笔${kind === 'transfer' ? '钱的另一边是' : kind === 'refund' ? '退到了' : '是从'}「${accounts.get(accountId)}」${kind === 'expense' ? '付的' : ''}`
  return `${said}。但${found}里，「${accounts.get(doubt.accountId)}」有同样金额的一笔，可能是同一笔钱。现在两笔都先照原样记着。`
}

export class MatchingContributor implements InboxContributor {
  readonly types: InboxType[] = ['password', 'match', 'unresolved']

  constructor(
    private readonly db: PrismaClient, private readonly matching: Matching,
    private readonly pipeline: EventPipeline, private readonly views: TransactionViews,
  ) {}

  async list(): Promise<InboxItem[]> {
    const { batches, groups, unresolved, exchanged, digits, people, accounts } = await this.db.$transaction(async tx => {
      const hidden = await hiddenIds(tx)
      const unresolved = await unresolvedGroups(tx, hidden)
      const accounts = await withPeople(tx, await tx.account.findMany())
      return {
      batches: await tx.importBatch.findMany({ where: { status: 'waiting_password' }, select: { id: true, filename: true, createdAt: true } }),
      groups: await this.matching.groups(tx, hidden),
      exchanged: await exchanges(tx, hidden),
      unresolved, digits: await printedDigits(tx, unresolved.flatMap(({ group }) => isOwnTransfer(group[0]) ? [group[0].id] : [])),
      people: new Map(accounts.map(account => [account.id, account.person])), accounts: new Map(accounts.map(account => [account.id, numbered(account)])),
      }
    }, { timeout: 30_000 })
    const ids = [...new Set([...groups.flatMap(group => group.map(event => event.id)), ...unresolved.flatMap(({ group, doubt, lent, chosen }) => [...group.map(row => row.id), ...doubt ? [doubt.bankId] : [], ...lent ? [lent.paymentId] : [], ...chosen ? [chosen.doubts[0].other.id] : []]),
      ...exchanged.flatMap(({ sides }) => sides.map(({ row }) => row.id))])]
    const entries = new Map<string, TransactionView>()
    for (let i = 0; i < ids.length; i += 100) {
      for (const entry of await this.views.byIds(ids.slice(i, i + 100))) entries.set(entry.id, entry)
    }
    return [
      ...batches.map(batch => ({
        id: `password:${batch.id}`, type: 'password' as const, title: /\.pdf$/i.test(batch.filename) ? '账单需要 PDF 打开密码' : '账单需要解压密码', detail: batch.filename,
        month: null, createdAt: batch.createdAt.toISOString(), transactions: [], batchId: batch.id, accountId: null, actions: [],
      })),
      ...groups.map(group => {
        const latest = group.map(event => event.effectiveAt).sort().at(-1)!
        const counts = new Map<string, number>()
        for (const event of group) counts.set(event.source, (counts.get(event.source) ?? 0) + 1)
        const anchor = group.find(event => counts.get(event.source) === 1) ?? group[0]
        return {
          id: `match:${groupId(group)}`, type: 'match' as const, title: '存在多笔可能重复的流水',
          detail: `为「${anchor.counterparty || anchor.description}」选择同一笔交易的另一条流水`,
          month: latest.slice(0, 7), createdAt: latest, transactions: group.flatMap(event => entries.get(event.id) ?? []),
          batchId: null, accountId: null, actions: [
            action(`confirm:${anchor.id}`, '确认匹配', 'transaction'),
            ...group.filter(event => event.id !== anchor.id).map(event => action(`confirm:${event.id}`, `从 ${event.counterparty || event.description} 确认匹配`, 'transaction')),
          ],
        }
      }),
      ...exchanged.map(({ key, sides }) => {
        const latest = sides.map(({ row }) => row.effectiveAt).sort().at(-1)!
        return {
          id: `unresolved:${exchangeId}${key}`, type: 'unresolved' as const, detail: possibleExchange,
          title: [sides[0].row.effectiveAt.slice(0, 10), ...sides.map(({ row, leg }) =>
            `${accountLabel({ name: leg.account.name, person: people.get(leg.accountId) })} ${leg.amountCents > 0n ? '转入' : '转出'} ${format(row.amountCents, row.currency)}`)].join(' · '),
          month: latest.slice(0, 7), createdAt: latest, transactions: sides.flatMap(({ row }) => entries.get(row.id) ?? []),
          batchId: null, accountId: null, actions: [action('exchange', '是自己换汇，不算收支', 'none'), action('no_exchange', '不是', 'none')],
        }
      }),
      ...unresolved.map(({ key, group, against, doubt, lent, chosen }) => {
        const row = group[0]
        const latest = group.map(entry => entry.effectiveAt).sort().at(-1)!
        const own = isOwnTransfer(row)
        const statement = group.some(entry => isCard(entry.sourceRecord?.source))
        const inTransit = group.every(entry => entry.postings.some(posting => posting.accountId === transitId))
        return {
          id: `unresolved:${key}`, type: 'unresolved' as const, title: own ? transferTitle(row, people, digits.get(row.id)) : groupTitle(group),
          detail: doubt ? `你回答过「是自己换汇」。但${doubt.file === null ? '后来的账单' : `「${doubt.file}」`}里有一笔 ${format(row.amountCents, row.currency)}，${doubt.card ? '是同一张卡、同样的金额，看来是同一笔钱' : '金额一样，没写是哪张卡付的，可能是同一笔钱'}。现在两笔都先照原样记着。`
            : chosen ? chosenText(row.kind, chosen, accounts)
            : lent ? `你回答过这是「${lent.loan}」的还款。但${lent.file === null ? '后来的账单' : `「${lent.file}」`}里，同样金额的一笔写着是还${lent.debt}，看来是同一笔钱。现在仍按还「${lent.loan}」记。`
            : against === undefined ? row.reason ?? 'unverified_status'
            : `你回答过「是另一笔」。但${against.file === null ? '后来的账单' : `「${against.file}」`}里，同样金额的那一笔写着同一个商家，看来是同一笔。现在仍按你的回答，记两笔。${against.loan ? `如果是同一笔，就不再算还「${against.loan}」。` : ''}`,
          month: latest.slice(0, 7), createdAt: latest, transactions: [...group.map(entry => entry.id), ...doubt ? [doubt.bankId] : [], ...lent ? [lent.paymentId] : [], ...chosen ? [chosen.doubts[0].other.id] : []].flatMap(id => entries.get(id) ?? []),
          batchId: null, accountId: row.postings.find(posting => posting.accountId !== transitId)?.accountId ?? null,
          actions: row.reason === unconfirmedReason ? [action('captured', '标为已扣款', 'none'), action('not_charged', '标为未扣款', 'none')]
            : row.reason === possiblySameReason ? [action('captured', '是另一笔，记下来', 'none'), action('not_charged', '是同一笔，不再记', 'none')]
            : row.reason === exchangeContradicted ? [action('exchange', '是两笔，以后不再问', 'none'), action('no_exchange', '是同一笔，不是换汇', 'none')]
            : lent ? [action('loan', `是还「${lent.loan}」，以后不再问`, 'none'), action('shop_debt', `是还${lent.debt}`, 'none')]
            : row.reason === accountContradicted ? [action('captured', '是两笔，以后不再问', 'none'), action('not_charged', '是同一笔，只记一笔', 'none')]
            : row.reason === contradictedReason ? [action('captured', '是另一笔，以后不再问', 'none'), action('not_charged', '是同一笔，只记一笔', 'none')]
            : row.reason === paidByOtherReason ? [action('not_charged', '不计入账本', 'none'), action('funding_account', '选择付款的账户', 'account')] : [
            ...(row.kind === 'transfer' && !(statement && row.state === 'unresolved') ? [] : [action('captured', '标为已扣款', 'none')]),
            ...(statement ? [] : [action('not_charged', '标为未扣款', 'none')]),
            ...(row.kind !== 'transfer' || inTransit ? [action('funding_account', own ? '选择账本里的账户' : '选择资金账户', 'account')] : []),
            ...(row.kind === 'transfer' && row.reason === unknownReason && inTransit ? [action('outside_account', '不在账本里的账户', 'none')] : []),
            ...(row.kind === 'refund' ? [action('link_refund', '关联原消费', 'transaction')] : []),
          ],
        }
      }),
    ]
  }

  async act(id: string, input: InboxActionInput) {
    const colon = id.indexOf(':')
    const type = id.slice(0, colon)
    const key = id.slice(colon + 1)
    if (type === 'password') throw new BadRequestException('Submit the password through the import password endpoint')
    if (type === 'match') {
      const anchor = input.action.startsWith('confirm:') ? input.action.slice(8) : ''
      const other = input.value
      if (!anchor || !other) throw new BadRequestException('Choose the other transaction to merge')
      await matchWrite(this.db, this.pipeline, async tx => {
        const group = (await this.matching.groups(tx, await hiddenIds(tx))).find(group => groupId(group) === key)
        if (!group?.some(event => event.id === anchor) || !group.some(event => event.id === other)) {
          throw new ConflictException('The match candidates changed')
        }
        return this.matching.confirm(tx, anchor, other)
      })
      return
    }
    if (type !== 'unresolved' || !key) throw new NotFoundException()
    if (key.startsWith(exchangeId)) {
      if (!['exchange', 'no_exchange'].includes(input.action)) throw new BadRequestException('Invalid unresolved action')
      await matchWrite(this.db, this.pipeline, async tx => {
        const pair = (await exchanges(tx, await hiddenIds(tx))).find(pair => pair.key === key.slice(exchangeId.length))
        if (!pair) throw new ConflictException('The match candidates changed')
        return answerExchange(tx, pair.sides.map(({ row }) => row.id), input.action === 'exchange')
      })
      return
    }
    await matchWrite(this.db, this.pipeline, async tx => {
      const { group, doubt, chosen } = (await unresolvedGroups(tx, await hiddenIds(tx))).find(candidate => candidate.key === key) ?? {}
      if (!group) throw new ConflictException('The match candidates changed')
      if (doubt) {
        if (!['exchange', 'no_exchange'].includes(input.action)) throw new BadRequestException('Invalid unresolved action')
        return input.action === 'exchange' ? keepExchange(tx, group[0].id) : this.matching.confirm(tx, group[0].id, doubt.bankId)
      }
      if (chosen) {
        if (!states.has(input.action)) throw new BadRequestException('Invalid unresolved action')
        return input.action === 'captured' ? keepChosen(tx, group[0].id, chosen.doubts) : dropChosen(tx, group[0].id, chosen.doubts)
      }
      if (input.action === 'link_refund' && group.length !== 1) throw new BadRequestException('Choose one refund')
      const ids = group.map(row => row.id)
      for (const id of ids) await saveCorrection(tx, id, input)
      return ids
    })
  }
}
