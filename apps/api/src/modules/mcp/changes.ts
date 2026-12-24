import { BadRequestException, ConflictException, HttpException, NotFoundException } from '@nestjs/common'
import type { AiChange as AiChangeView, AiChanges, AiUndoResult } from '@ledger/shared'
import { setTimeout as delay } from 'node:timers/promises'
import type { AiChange, Prisma, PrismaClient } from '../../generated/client'
import { digest } from '../../ingest/archive'
import { createIntake } from '../../ingest/intake'
import { rebuildRows } from '../../ingest/ledger'
import { createServices, type Services } from '../../services'
import { visibleId } from '../categories/transaction-view'
import { hiddenIds } from '../hidden/hidden'
import { shanghaiDay } from '../investments/dates'
import { syncFunds } from '../investments/funds'
import { withdrawAdded } from '../matching/added'
import { accountLabel } from '../../ingest/people'
import { type LedgerMetrics, MetricsService, monthEnd, shanghaiToday } from '../metrics/metrics.service'
import type { Caller } from './access'
import { plain, yuan } from './answers'
import { takeBack, touched, watch, type RowChange } from './rows'

export const changesPerHour = 60
const pageSize = 20
const waitMs = 10_000

/** What a person would notice about the changed thing. masked: for the model, without the names of private persons. */
export type Fields = Record<string, string | null>
export type Work = {
  /** Read before and after the change. */
  view: (masked: boolean) => Promise<Fields>
  /** {} in the title stands for the merchant. Ids that only exist after a real run belong into created. */
  apply: () => Promise<{ title: string; payment?: string; account?: string; answer?: object; created?: object }>
}
export type Request = { reason: string; run: string; request_key: string; dry_run: boolean }

/** Ends the database transaction of a trial without keeping anything. */
class Trial extends Error {
  constructor(readonly answer: object) { super('trial') }
}

/** A database client on top of a transaction that is already open, so that the services of the page work inside it. */
function inside(tx: Prisma.TransactionClient): PrismaClient {
  const client: PrismaClient = new Proxy(tx as PrismaClient, {
    get(target, name) {
      if (name === '$transaction') return (work: unknown) => typeof work === 'function' ? work(client) : Promise.all(work as Promise<unknown>[])
      return Reflect.get(target, name)
    },
  })
  return client
}

type Figures = { months: Map<string, { spending: number; income: number }>; balances: Map<string, { name: string; cents: number | null }>; worth: number | null
  /** What is known at the end of each month that is over, oldest first. */
  ends: Map<string, MonthEnd>; endOf: (month: string) => Promise<MonthEnd> }
type MonthEnd = { worth: number | null; balances: Map<string, { name: string; cents: number | null }> }

async function monthEndOf(ledger: LedgerMetrics, month: string): Promise<MonthEnd> {
  const date = monthEnd(month)
  return { worth: (await ledger.netWorth(date)).total.cents,
    balances: new Map(await Promise.all(ledger.shownAccounts().map(async account => [account.id, { name: plain(accountLabel(account)), cents: (await ledger.balanceAt(account, date)).cents }] as const))) }
}

async function figures({ db, investments }: Services): Promise<Figures> {
  const ledger = await new MetricsService(db, { investments }).read()
  const today = shanghaiToday()
  const groups = await ledger.groups(today)
  const endOf = (month: string) => monthEndOf(ledger, month)
  const ends = new Map<string, MonthEnd>()
  for (const month of ledger.months(today.slice(0, 7)).slice(0, -1)) ends.set(month, await endOf(month))
  return {
    months: new Map(ledger.months(today.slice(0, 7)).map(month => {
      const { expense, income } = ledger.totals({ from: month + '-01', to: monthEnd(month) })
      return [month, { spending: expense.cents!, income: income.cents! }]
    })),
    balances: new Map(groups.flatMap(({ accounts }) => accounts.map(account => [account.id, { name: plain(accountLabel(account)), cents: account.balance.cents }]))),
    worth: (await ledger.netWorth(today)).total.cents, ends, endOf,
  }
}

const difference = (before: number | null, after: number | null) => ({
  before: before === null ? null : yuan(before), after: after === null ? null : yuan(after),
  change: before === null || after === null ? null : (after > before ? '+' : '') + yuan(after - before),
})

/** Months in a row that move by the same amount. change is null when one side is unknown. */
export type Move = { from: string; to: string; change: string | null; before?: string | null; after?: string | null; lowest_change?: string; highest_change?: string }
const maxMoves = 12

function moves(points: { month: string; before: number | null; after: number | null }[]): Move[] {
  const found: Move[] = []
  let last = ''
  for (const { month, before, after } of points) {
    const change = difference(before, after)
    const key = before === after ? '' : change.change ?? `${change.before} ${change.after}`
    if (key && key === last) found.at(-1)!.to = month
    else if (key) found.push({ from: month, to: month, ...change.change === null ? change : { change: change.change } })
    last = key
  }
  if (found.length <= maxMoves) return found
  // A price moves every month by another amount. The latest months tell enough, the others are one line.
  const early = found.slice(0, 1 - maxMoves)
  const sizes = early.flatMap(({ change }) => change === null ? [] : [change]).sort((a, b) => Number(a) - Number(b))
  return [{ from: early[0].from, to: early.at(-1)!.to, change: null, ...sizes.length && { lowest_change: sizes[0], highest_change: sizes.at(-1) } }, ...found.slice(1 - maxMoves)]
}

/** A payment before a known balance leaves today as it is and moves the time before. */
async function pastMoves(before: Figures, after: Figures) {
  const list = [...new Set([...before.ends.keys(), ...after.ends.keys()])].sort()
  const points: { month: string; a: MonthEnd; b: MonthEnd }[] = []
  // The first row of the books can be another one now.
  for (const month of list) points.push({ month, a: before.ends.get(month) ?? await before.endOf(month), b: after.ends.get(month) ?? await after.endOf(month) })
  const accounts = new Map(points.flatMap(({ a, b }) => [...a.balances, ...b.balances].map(([id, { name }]) => [id, name])))
  return {
    net_worth: moves(points.map(({ month, a, b }) => ({ month, before: a.worth, after: b.worth }))),
    balances: [...accounts].flatMap(([id, account]) => moves(points.map(({ month, a, b }) => ({ month, before: a.balances.get(id)?.cents ?? null, after: b.balances.get(id)?.cents ?? null }))).map(move => ({ account, ...move }))),
  }
}

const monthName = (month: string) => `${month.slice(0, 4)}年${Number(month.slice(5))}月`
/** The same in one line for the owner, or null when only the present moves. */
export function pastLine(past?: { net_worth: Move[]; balances: (Move & { account: string })[] }) {
  if (!past) return null
  const size = (amount: string) => '¥' + amount.replace(/^[+-]/, '').replace(/\B(?=(\d{3})+\.)/g, ',')
  const text = (move: Move, name: string) => {
    const several = move.from !== move.to
    const when = monthName(move.from) + (several ? '至' + monthName(move.to) : '')
    const what = move.change !== null ? `${several ? '各' : ''}${move.change.startsWith('-') ? '少' : '多'} ${size(move.change)}`
      : move.before === null && move.after ? `从未知变为 ${move.after.startsWith('-') ? '-' : ''}${size(move.after)}` : move.after === null ? '变为未知' : '有变化'
    return `${when}的月末${name}${what}`
  }
  const lines = past.net_worth.length ? past.net_worth.map(move => text(move, '净资产')) : past.balances.map(move => text(move, `余额（${move.account}）`))
  return lines.length ? `影响：${lines.slice(-3).join('；')}${lines.length > 3 ? '；更早的月份也有变化' : ''}` : null
}

/** The figures of the page that the change moves. */
async function effects(before: Figures, after: Figures) {
  const months = (kind: 'spending' | 'income') => [...new Set([...before.months.keys(), ...after.months.keys()])].sort().flatMap(month => {
    const [a, b] = [before.months.get(month)?.[kind] ?? 0, after.months.get(month)?.[kind] ?? 0]
    return a === b ? [] : [{ month, ...difference(a, b) }]
  })
  return {
    spending: months('spending'), income: months('income'),
    balances: [...new Set([...before.balances.keys(), ...after.balances.keys()])].flatMap(id => {
      const [a, b] = [before.balances.get(id), after.balances.get(id)]
      return (a?.cents ?? null) === (b?.cents ?? null) ? [] : [{ account: (b ?? a)!.name, ...difference(a?.cents ?? null, b?.cents ?? null) }]
    }),
    net_worth: difference(before.worth, after.worth),
    past_month_ends: await pastMoves(before, after),
  }
}

const compare = (before: Fields, after: Fields) => [...new Set([...Object.keys(before), ...Object.keys(after)])]
  .map(name => ({ name, before: before[name] ?? null, after: after[name] ?? null })).filter(field => field.before !== field.after)

/** Everything an AI tool changes goes through here: tried first, logged, limited, never twice, and undone again. */
export class Changes {
  private queue: Promise<unknown> = Promise.resolve()
  private savedOn = ''

  constructor(
    private readonly db: PrismaClient, private readonly dataDir: string,
    /** Keeps imports and the page from writing at the same time. */
    private readonly exclusive: <T>(work: () => Promise<T>) => Promise<T>,
    private readonly backup: () => Promise<unknown>,
    private readonly mayWrite: (tokenId: string) => Promise<boolean>,
  ) {}

  /** prepare gets services that work inside the transaction, and an id that is the same in the trial and in the real run. */
  async run(caller: Caller, tool: string, input: Request & Record<string, unknown>, prepare: (services: Services, id: string) => Promise<Work>): Promise<object> {
    const { reason, run, request_key: requestKey, dry_run: trial, ...rest } = input
    const request = digest(JSON.stringify([tool, reason, run, rest]))
    const id = digest(JSON.stringify([caller.id, requestKey])).slice(0, 16)
    return this.inTurn(async () => {
      if (!await this.mayWrite(caller.id)) throw new BadRequestException('This access token was revoked or may not change anything.')
      const known = await this.db.aiChange.findUnique({ where: { tokenId_requestKey: { tokenId: caller.id, requestKey } } })
      if (known) {
        if (known.request !== request) throw new ConflictException('This request_key was used for a different change. Use a new one for every change.')
        return { ...JSON.parse(known.answer), repeated: true, ...(known.undoneAt && { undone_since: true }) }
      }
      if (!trial) {
        const recent = await this.db.aiChange.findMany({ where: { createdAt: { gt: new Date(Date.now() - 3600_000) } }, orderBy: { createdAt: 'asc' }, select: { createdAt: true } })
        if (recent.length >= changesPerHour) {
          const free = Math.max(1, Math.ceil((+recent[recent.length - changesPerHour].createdAt + 3600_000 - Date.now()) / 60_000))
          throw new ConflictException(`The ledger takes at most ${changesPerHour} changes per hour. The next one is possible in ${free} minutes. Tell the user what is left.`)
        }
        await this.save()
      }
      return this.inTransaction(trial, async (tx, services) => {
        const changed = await watch(tx)
        const before = await figures(services)
        const work = await prepare(services, id)
        const [full, masked] = [await work.view(false), await work.view(true)]
        const { title, payment, account, answer = {}, created } = await work.apply()
        const rows = await changed()
        const [fullAfter, maskedAfter] = [await work.view(false), await work.view(true)]
        const merchant = (fields: Fields, old: Fields) => fields['商户'] ?? old['商户'] ?? ''
        const result = {
          ...answer, title: plain(title.replace('{}', () => merchant(maskedAfter, masked))), changed: compare(masked, maskedAfter), effects: await effects(before, await figures(services)),
          ...(rows.some(row => row.table === 'category_rules') && !tool.includes('category_rule') && { also: 'The ledger learned this category for the merchant, so other payments of the merchant can have changed too.' }),
        }
        if (!rows.length) return { status: 'nothing_to_change', ...result }
        if (trial) return { status: 'dry_run', ...result }
        const written = { status: 'written', change_id: id, ...result, ...created }
        await tx.aiChange.create({ data: {
          id, tokenId: caller.id, tokenName: caller.name, run, requestKey, request, tool, reason, title: title.replace('{}', () => merchant(fullAfter, full)),
          transactionId: payment ?? null, accountId: account ?? null, fields: JSON.stringify(compare(full, fullAfter)), rows: JSON.stringify(rows), answer: JSON.stringify(written),
        } })
        return written
      })
    })
  }

  /** One change, or its whole run, for the owner. */
  async undoOnPage(id: string, wholeRun: boolean): Promise<AiUndoResult> {
    const change = await this.db.aiChange.findUnique({ where: { id } })
    if (!change) throw new NotFoundException('没有这条修改')
    return this.inTurn(async () => (await this.undo(wholeRun ? { tokenId: change.tokenId, run: change.run } : { id }, '本人', false)).result)
  }

  /** The same for a model, only for changes made with its own token. A payment that was hidden since does not exist for it. */
  async undoForTool(caller: Caller, { change_id: id, run, dry_run: trial, reason }: { change_id?: string; run?: string; dry_run: boolean; reason: string }) {
    if ((id === undefined) === (run === undefined)) throw new BadRequestException('Give either change_id or run.')
    return this.inTurn(async () => {
      if (!await this.mayWrite(caller.id)) throw new BadRequestException('This access token was revoked or may not change anything.')
      const visible = await this.visible(await this.db.aiChange.findMany({ where: { tokenId: caller.id, ...(id === undefined ? { run } : { id }) } }))
      if (!visible.length) throw new NotFoundException('No such change was made with this access token. Read list_changes.')
      const { result, moved } = await this.undo({ id: { in: visible.map(change => change.id) } }, `${caller.name}：${reason}`, trial)
      const titles = new Map(visible.map(change => [change.id, (JSON.parse(change.answer) as { title: string }).title]))
      return { status: trial ? 'dry_run' : 'done', undone: result.undone.map(id => ({ change_id: id, title: titles.get(id) })),
        left_alone: result.left.map(({ id, reason }) => ({ change_id: id, title: titles.get(id), reason })), effects: moved }
    })
  }

  async listForTool(caller: Caller, page: number) {
    const changes = await this.visible(await this.db.aiChange.findMany({ where: { tokenId: caller.id }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] }))
    return { total: changes.length, page, page_size: pageSize, changes: changes.slice((page - 1) * pageSize, page * pageSize).map(change => {
      const { title, changed } = JSON.parse(change.answer) as { title: string; changed: object[] }
      return { change_id: change.id, at: change.createdAt.toISOString(), run: change.run, tool: change.tool, title, reason: change.reason, changed, undone: change.undoneAt !== null }
    }) }
  }

  async page(page: number): Promise<AiChanges> {
    const [total, changes, hidden, open] = await Promise.all([
      this.db.aiChange.count(), this.db.aiChange.findMany({ orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: (page - 1) * pageSize, take: pageSize }), hiddenIds(this.db),
      this.db.aiChange.groupBy({ by: ['tokenId', 'run'], where: { undoneAt: null }, _count: true }),
    ])
    return { total, page, pageSize, changes: await Promise.all(changes.map(async (change): Promise<AiChangeView> => {
      const root = change.transactionId && await visibleId(this.db, change.transactionId)
      // A payment that the owner hid shows up on no page, and so not here either.
      const secret = root ? hidden.has(root) : change.transactionId !== null && hidden.has(change.transactionId)
      const account = change.accountId && await this.db.account.findUnique({ where: { id: change.accountId }, select: { id: true } })
      return {
        id: change.id, createdAt: change.createdAt.toISOString(), tokenName: change.tokenName, run: change.run, undoneAt: change.undoneAt?.toISOString() ?? null, undoneBy: secret ? null : change.undoneBy,
        ...(secret ? { reason: '', title: '一笔已隐藏的流水', fields: [], transactionId: null, past: null }
          : { reason: change.reason, title: change.title, fields: JSON.parse(change.fields) as AiChangeView['fields'], transactionId: root,
            past: change.undoneAt ? null : pastLine((JSON.parse(change.answer) as { effects?: { past_month_ends?: Parameters<typeof pastLine>[0] } }).effects?.past_month_ends) }),
        accountId: account ? account.id : null, openInRun: open.find(item => item.tokenId === change.tokenId && item.run === change.run)?._count ?? 0,
      }
    })) }
  }

  private async visible(changes: AiChange[]) {
    const hidden = await hiddenIds(this.db)
    const result: AiChange[] = []
    for (const change of changes) {
      const { transactionId: id } = change
      if (!id || !hidden.has(id) && !hidden.has(await visibleId(this.db, id) ?? id)) result.push(change)
    }
    return result
  }

  private async undo(where: Prisma.AiChangeWhereInput, by: string, trial: boolean) {
    if (!trial) await this.save()
    return this.inTransaction(trial, async (tx, services) => {
      const changes = await tx.aiChange.findMany({ where, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }] })
      const before = await figures(services)
      const result: AiUndoResult = { undone: [], left: [] }
      // Joined payments stand alone meanwhile, so an added one can go without leaving a trace in the real one.
      const roots = [...(await withdrawAdded(tx)).values()]
      const all: RowChange[] = []
      for (const change of changes) {
        const rows = JSON.parse(change.rows) as RowChange[]
        const reason = change.undoneAt ? '已经撤销过' : await takeBack(tx, rows)
        if (reason) {
          // In a whole run, what was undone before needs no word.
          if (!change.undoneAt || changes.length === 1) result.left.push({ id: change.id, title: change.title, reason })
          continue
        }
        await tx.aiChange.update({ where: { id: change.id }, data: { undoneAt: new Date(), undoneBy: by } })
        result.undone.push(change.id)
        all.push(...rows)
      }
      const { ids, rebuilt } = touched(all)
      // Everything below is worked out from what was put back.
      const changed = [...new Set([...roots, ...ids, ...rebuilt, ...rebuilt.length ? await rebuildRows(tx, rebuilt) : []])]
      if (changed.length) await services.pipeline.run(tx, changed)
      if (all.some(row => row.table.startsWith('holding'))) await syncFunds(tx)
      await services.categories.categorizer.rebuild(tx)
      return { result, moved: await effects(before, await figures(services)) }
    })
  }

  private async inTransaction<T extends object>(trial: boolean, work: (tx: Prisma.TransactionClient, services: Services) => Promise<T>): Promise<T> {
    try {
      return await this.db.$transaction(async tx => {
        const client = inside(tx)
        const answer = await work(tx, createServices(client, createIntake(client, this.dataDir)))
        if (trial) throw new Trial(answer)
        return answer
      }, { timeout: 120_000, maxWait: 30_000 })
    } catch (error) {
      if (error instanceof Trial) return error.answer as T
      throw error
    }
  }

  /** One backup before the first change of a day. Without it nothing is written. */
  private async save() {
    const today = shanghaiToday()
    if (this.savedOn === today) return
    const last = await this.db.aiChange.findFirst({ orderBy: { createdAt: 'desc' }, select: { createdAt: true } })
    if (!last || shanghaiDay(last.createdAt) !== today) {
      try {
        await this.backup()
      } catch {
        throw new HttpException('The backup before the first change of the day failed, so nothing was written. Tell the user.', 503)
      }
    }
    this.savedOn = today
  }

  /** One at a time. A model can send several calls at once, and an import that is running ends soon. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(async () => {
      for (const deadline = Date.now() + waitMs; ;) {
        let started = false
        try {
          return await this.exclusive(() => { started = true; return work() })
        } catch (error) {
          if (started || !(error instanceof ConflictException) || Date.now() > deadline) throw error
          await delay(200)
        }
      }
    })
    this.queue = result.catch(() => {})
    return result
  }
}
