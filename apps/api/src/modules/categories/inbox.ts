import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import { createHash, randomUUID } from 'node:crypto'
import type { CategoryKind, InboxActionInput, InboxItem } from '@ledger/shared'
import { retryWrite } from '../../database'
import type { Prisma, PrismaClient } from '../../generated/client'
import type { InboxContributor } from '../../ports'
import { JournalLedger } from '../journal/figures'
import { groupOf, MetricsService } from '../metrics/metrics.service'
import { statementSnapshot } from '../../ingest/ledger'
import { accountLabel } from '../../ingest/people'
import { isHidden } from '../hidden/hidden'
import { CategoriesService } from './categories.service'
import { unclassified } from '../settings/ai'
import { categoryKind, nodes } from './taxonomy'
import { categoryJoins, cents, transactionViews } from './transaction-view'

const types: InboxContributor['types'] = ['uncategorized', 'balance_gap', 'foreign_liability', 'open_entry']
// A line break cannot be part of a merchant key.
const personGroup = '\npersons:'
const personTitles: Record<CategoryKind, string> = { expense: '付给个人的转账和扫码', income: '个人转来的转账和收款', transfer: '' }
type SnapshotType = 'balance_gap' | 'foreign_liability'

function snapshotItem(type: SnapshotType, id: string, accountId: string, name: string, date: string, detail: string): InboxItem {
  const gap = type === 'balance_gap'
  return { id: type + ':' + id, type, title: name, detail, month: date.slice(0, 7), createdAt: date,
    accountId, transactions: [], batchId: null,
    actions: [gap ? { id: 'acknowledge', label: '确认余额', input: 'none', suggestion: null }
      : { id: 'set_cny', label: '填写人民币金额', input: 'cny_amount', suggestion: null }],
  }
}

async function viewsOf(tx: Prisma.TransactionClient, ids: string[]) {
  const views = []
  for (let start = 0; start < ids.length; start += 100) views.push(...await transactionViews(tx, ids.slice(start, start + 100)))
  return views
}

export function dashboardInbox(db: PrismaClient, categories: CategoriesService, metrics: MetricsService, aiState = async () => false): InboxContributor {
  /** Merchants nobody could classify, and one item for all payments to persons, one for all income from them. */
  async function merchantItems(client: Prisma.TransactionClient, waitsForAi: boolean) {
    const rows = await client.$queryRaw<{ id: string; merchant: string | null; label: string | null; personal: number; asked: number }[]>`
        SELECT t.id, classification.merchant, classification.label, classification.personal, classification.asked
        FROM transactions t ${categoryJoins}
        WHERE ${unclassified} AND t.kind <> 'refund' AND NOT ${isHidden}
        ORDER BY t.effectiveAt DESC, t.id
      `
    const visible = new Map(rows.filter(row => row.personal || !waitsForAi || !row.label || row.asked).map(row => [row.id, row]))
    const items = new Map<string, InboxItem>()
    for (const view of await viewsOf(client, [...visible.keys()])) {
      const { personal, merchant } = visible.get(view.id)!
      const name = view.counterparty
      const kind = categoryKind(view.kind)
      const group = personal ? personGroup + kind : merchant ?? (name.trim() || view.id)
      const item = items.get(group) ?? {
        id: 'uncategorized:' + createHash('sha256').update(group).digest('hex'), type: 'uncategorized',
        title: personal ? personTitles[kind] : name || '未分类交易', detail: '',
        month: view.effectiveAt.slice(0, 7), createdAt: view.effectiveAt,
        transactions: [], batchId: null, accountId: null, actions: [],
      }
      items.set(group, item)
      item.transactions.push(view)
      const actionId = 'category:' + kind
      if (!item.actions.some(action => action.id === actionId)) item.actions.push({
        id: actionId, label: kind === 'income' ? '选择收入分类' : '选择支出分类', input: 'category', suggestion: null,
      })
    }
    for (const [group, item] of items) if (group.startsWith(personGroup)) {
      // An answer covers exactly the rows that were shown.
      const rows = item.transactions.map(row => row.id).sort()
      item.id = 'uncategorized:' + group.slice(1) + ':' + createHash('sha256').update(JSON.stringify(rows)).digest('hex')
    }
    for (const item of items.values()) {
      const totals = new Map<string, number>()
      for (const row of item.transactions) totals.set(row.currency, (totals.get(row.currency) ?? 0) + row.amountCents)
      const amounts = [...totals].map(([currency, total]) => new Intl.NumberFormat('zh-CN', { style: 'currency', currency }).format(total / 100))
      item.detail = item.transactions.length + ' 笔 · 合计 ' + amounts.join(' / ')
    }
    return [...items.values()]
  }

  /** 未平. There is nothing to answer, but the payment is named. A hidden one stays hidden. */
  async function openItems(ledger: JournalLedger) {
    const views = new Map((await viewsOf(db, ledger.open.map(({ origin }) => origin.id).filter(id => !ledger.hidden.has(id)))).map(view => [view.id, view]))
    return ledger.open.map(({ origin, day, lacks }, index): InboxItem => {
      const view = views.get(origin.id)
      return { id: `open_entry:${view ? origin.id : `hidden-${index + 1}`}`, type: 'open_entry', title: !view ? '一笔已隐藏的流水' : view.counterparty || view.description || '一笔流水',
        detail: '两边相差 ' + lacks.map(({ currency, cents: value }) => currency === 'CNY' ? `${Math.abs(cents(value))} 分` : `${currency} ${Math.abs(cents(value)) / 100}`).join('、'),
        month: day.slice(0, 7), createdAt: day, transactions: view ? [view] : [], batchId: null, accountId: null, actions: [] }
    })
  }

  return {
    types,
    async list(reading) {
      const [items, ledger] = await Promise.all([aiState().then(waits => merchantItems(db, waits)), reading ?? metrics.read()])
      for (const account of ledger.accounts) {
        const snapshots = ledger.snapshots.get(account.id) ?? []
        for (const snapshot of snapshots) {
          if (!snapshot.acknowledged && ledger.hasGap(account, snapshot)) {
            const check = ledger.snapshotCheck(account, snapshot)
            const detail = check.ambiguous ? '该日有缺少准确时间的流水' : `账面与快照相差 ${check.differenceCents} 分`
            items.push(snapshotItem('balance_gap', snapshot.id, account.id, accountLabel(account), snapshot.effectiveAt, detail))
          }
          // Every statement brings further balances. One question for each account is enough, about the latest one.
          const old = snapshot.id.startsWith(statementSnapshot) && snapshot !== snapshots[snapshots.length - 1]
          const quote = old ? null : ledger.foreignQuote(account, snapshot)
          if (quote) items.push(snapshotItem('foreign_liability', quote.key, account.id, accountLabel(account), quote.effectiveAt,
            `${account.currency} ${cents(quote.balanceCents) / 100}`))
        }
      }
      if (ledger instanceof JournalLedger) items.push(...await openItems(ledger))
      return items
    },
    async act(id: string, input: InboxActionInput) {
      const [type, key] = [id.slice(0, id.indexOf(':')), id.slice(id.indexOf(':') + 1)]
      if (!types.includes(type as InboxItem['type']) || !key) throw new NotFoundException('Inbox item not found')
      if (type === 'balance_gap' || type === 'foreign_liability') {
        await retryWrite(() => db.$transaction(async tx => {
          const snapshot = await tx.balanceSnapshot.findUnique({ where: { id: key.split('@', 1)[0] }, include: { account: true } })
          if (!snapshot) throw new NotFoundException('Snapshot not found')
          if (type === 'balance_gap' && input?.action === 'acknowledge') {
            await tx.balanceSnapshot.update({ where: { id: key }, data: { acknowledged: true } })
          } else if (type === 'foreign_liability' && input?.action === 'set_cny') {
            // The action transports integer cents, with positive input accepted as debt magnitude.
            if (typeof input.value !== 'string' || !/^-?\d{1,16}$/.test(input.value) || !Number.isSafeInteger(Number(input.value))) {
              throw new BadRequestException('Invalid CNY balance cents')
            }
            const ledger = await new MetricsService(tx).read()
            const quote = ledger.foreignQuote(snapshot.account, snapshot)
            if (!quote || quote.key !== key) throw new BadRequestException('Foreign balance changed. Refresh the inbox')
            const entered = BigInt(input.value)
            const cnyCents = groupOf(snapshot.account) === 'credit' && quote.balanceCents < 0n && entered > 0n ? -entered : entered
            if (quote.effectiveAt === snapshot.effectiveAt) {
              await tx.balanceSnapshot.update({ where: { id: snapshot.id }, data: { cnyCents } })
            } else {
              await tx.balanceSnapshot.create({ data: {
                id: randomUUID(), accountId: snapshot.accountId, effectiveAt: quote.effectiveAt,
                balanceCents: quote.balanceCents, cnyCents, acknowledged: true,
              } })
            }
          } else throw new BadRequestException('Invalid inbox action')
        }))
        return
      }
      const waitsForAi = await aiState()
      await retryWrite(() => db.$transaction(async tx => {
        const item = (await merchantItems(tx, waitsForAi)).find(item => item.id === id)
        const persons = key.startsWith(personGroup.slice(1))
        if (!item) throw persons ? new ConflictException('These payments changed. Refresh the inbox')
          : new NotFoundException('Merchant has already been classified')
        const choice = nodes.get(input?.value ?? '')
        const selected = item.transactions.filter(row => categoryKind(row.kind) === choice?.kind)
        if (!choice || !selected.length || input.action !== 'category:' + choice.kind) throw new BadRequestException('Invalid inbox action')
        const { counterparty } = selected[0]
        if (persons || !counterparty.trim() || counterparty.length > 256) await categories.setCategory(tx, selected.map(row => row.id), choice.id)
        else await categories.learnMerchant(tx, counterparty, choice.id)
      }, { timeout: 30000 }))
    },
  }
}
