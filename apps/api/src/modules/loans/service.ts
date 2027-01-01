import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import type { FigureSource, LoanInput, LoanPayee, LoanPaymentInput, LoanPreview, LoanProposal, LoanRateInput, LoanView } from '@ledger/shared'
import { randomUUID } from 'node:crypto'
import { retryWrite } from '../../database'
import type { Prisma, PrismaClient } from '../../generated/client'
import { accountLabel } from '../../ingest/people'
import { depositPrefix } from '../matching/counterparts'
import { typeBalance } from '../accounts/accounts.module'
import { merchantKey } from '../categories/merchants'
import { nodes } from '../categories/taxonomy'
import { cents } from '../categories/transaction-view'
import { JournalLedger } from '../journal/figures'
import { figureSource } from '../journal/source'
import { groupOf, MetricsService, shanghaiToday, snapshotTime, type Account, type LedgerMetrics, type MetricsPorts } from '../metrics/metrics.service'
import { statementCoverage, uncovered } from '../mcp/answers'
import { saysLoan } from './books'
import type { Course, Stretch } from './loan'
import { changesOf } from './preview'

const housing = nodes.get('housing-1')!.id
/** An account that statements bring is no loan, whatever its name is. */
const imported = new RegExp(`^(?:bank:|${depositPrefix}|alipay|wechat|huabei)`)

const isDay = (value: unknown): value is string => {
  try { return typeof value === 'string' && value.length === 10 && Boolean(snapshotTime(value)) && value <= shanghaiToday() } catch { return false }
}
const isAmount = (value: unknown): value is number => Number.isSafeInteger(value) && (value as number) > 0
/** Percent a year, kept in thousandths. */
function rateOf(value: unknown) {
  const rate = typeof value === 'number' ? Math.round(value * 1000) : NaN
  if (!(rate > 0 && rate <= 36_000) || Math.abs(rate / 1000 - (value as number)) > 1e-9) throw new BadRequestException('请填写每年的利率，比如 3.6，最多三位小数。')
  return rate
}

function checked(body: Partial<LoanInput> | null) {
  const { name, accountId, principalCents, date, rate, payments } = body ?? {}
  if (typeof name !== 'string' || !name.trim() || name.length > 100 || accountId != null && typeof accountId !== 'string' ||
      !Array.isArray(payments) || payments.length > 20 || payments.some(item => typeof item?.payee !== 'string' || !item.payee || item.payee.length > 200 || !isAmount(item.cents))) throw new BadRequestException('Invalid loan')
  const typed = principalCents != null || date != null
  if (typed ? !isAmount(principalCents) || !isDay(date) : !accountId) throw new BadRequestException('请填写剩余本金和它的日期，日期不能晚于今天。')
  return { name: name.trim(), accountId: accountId ?? null, typed: typed ? { cents: BigInt(principalCents!), date: date! } : null, rate: rate == null ? null : rateOf(rate),
    payments: [...new Map(payments.map(({ payee, cents }) => [`${cents} ${payee}`, { payee, cents }])).values()] }
}

/** Ends the database transaction of a preview without keeping anything. */
class Preview extends Error {
  constructor(readonly result: LoanPreview) { super('preview') }
}

/** Loans as debts: set up by the owner, estimated between the figures that the owner types, and taken away again. */
export class LoansService {
  constructor(private readonly db: PrismaClient, private readonly metrics: MetricsService, private readonly ports: Pick<MetricsPorts, 'investments'> = {},
    private readonly source: () => Promise<FigureSource> = figureSource) {}

  /** What the books know already, so that the owner types as little as possible. */
  async proposal(): Promise<LoanProposal> {
    if (await this.source() === 'sums') return { available: false, accounts: [], payments: [] }
    const ledger = await this.journal(this.db)
    const taken = new Set(ledger.loans.flatMap(({ loan }) => loan.rules.map(({ payee, cents }) => `${cents} ${payee}`)))
    const groups = new Map<string, LoanPayee & { days: number[]; said: boolean }>()
    for (const row of ledger.rows) {
      if (row.state !== 'posted' || row.hidden || row.currency !== 'CNY' || row.kind !== 'expense' || !saysLoan(row) && row.categoryId !== housing) continue
      const payee = merchantKey(row.counterparty)
      if (!payee) continue
      const size = Math.abs(cents(row.cents))
      const key = `${size} ${payee}`
      if (taken.has(key)) continue
      const day = row.date.slice(0, 10)
      const group = groups.get(key) ?? { payee, name: row.counterparty, cents: size, count: 0, last: day, day: 0, days: [], said: false }
      group.count++
      group.days.push(Number(day.slice(8)))
      group.said ||= saysLoan(row)
      if (day > group.last) group.last = day
      groups.set(key, group)
    }
    const payments = [...groups.values()].sort((a, b) => Number(b.said) - Number(a.said) || b.count - a.count || b.last.localeCompare(a.last)).slice(0, 20)
      .map(({ payee, name, cents, count, last, days }) => ({ payee, name, cents, count, last, day: usualDay(days)! }))
    const accounts = ledger.accounts.filter(canBecomeLoan).map(account => {
      const last = ledger.snapshots.get(account.id)?.at(-1)
      return { id: account.id, name: accountLabel(account), cents: last ? cents(last.balanceCents) : null, date: last?.effectiveAt.slice(0, 10) ?? null }
    }).filter(({ cents }) => cents === null || cents < 0)
    return { available: true, accounts, payments }
  }

  /** Every figure before and after. The loan is really set up, and then the database goes back. */
  async preview(body: LoanInput): Promise<LoanPreview> {
    const input = checked(body)
    await this.allowed()
    return this.attempt(tx => this.create(tx, input))
  }

  async add(body: LoanInput) {
    const input = checked(body)
    await this.allowed()
    return { id: await retryWrite(() => this.db.$transaction(tx => this.create(tx, input), { timeout: 30_000 })) }
  }

  async previewRemoval(id: string) {
    await this.allowed()
    return this.attempt(tx => this.drop(tx, id).then(() => id))
  }
  async remove(id: string) {
    await retryWrite(() => this.db.$transaction(tx => this.drop(tx, id)))
    return { ok: true }
  }

  async setRate(id: string, body: LoanRateInput | null) {
    const rate = rateOf(body?.rate)
    const from = body?.from
    if (!isDay(from)) throw new BadRequestException('请填写新利率从哪天开始，不能晚于今天。')
    await retryWrite(() => this.db.$transaction(async tx => {
      await this.exists(tx, id)
      // The first rate the owner knows holds for the time before too.
      const key = { loanId: id, from: await tx.loanRate.count({ where: { loanId: id } }) ? from : '' }
      await tx.loanRate.upsert({ where: { loanId_from: key }, create: { ...key, rate }, update: { rate } })
    }))
    return this.view(id)
  }

  /** A payment that no statement of the books shows, for example from the housing fund. */
  async addPayment(id: string, body: LoanPaymentInput | null) {
    const { date, cents } = body ?? {}
    if (!isDay(date) || !isAmount(cents)) throw new BadRequestException('请填写金额和日期，日期不能晚于今天。')
    await retryWrite(() => this.db.$transaction(async tx => {
      await this.exists(tx, id)
      await tx.loanPayment.create({ data: { id: randomUUID(), loanId: id, date, amountCents: BigInt(cents) } })
    }))
    return this.view(id)
  }
  async removePayment(id: string, payment: string) {
    if (!(await this.db.loanPayment.deleteMany({ where: { id: payment, loanId: id } })).count) throw new NotFoundException('没有这笔还款')
    return this.view(id)
  }

  async view(id: string): Promise<LoanView> {
    const ledger = await this.metrics.read()
    const state = ledger instanceof JournalLedger ? ledger.loans.find(({ loan }) => loan.id === id) : undefined
    const note = ledger instanceof JournalLedger ? ledger.loanNote(shanghaiToday(), { id }) : null
    if (!state?.course || !note) throw new NotFoundException('没有这笔贷款')
    const { loan, course } = state
    const open = course.stretches.reduce((sum, stretch) => sum + stretch.open, 0n)
    // Without a rate nobody knows yet what the instalments after the last figure were for.
    const split = (payment: Course['paid'][number]['payment']) => loan.rates.length > 0 || payment.kind === 'prepayment'
    const paid = course.paid.filter(({ payment }) => split(payment) || payment.day <= course.last.day).reduce((sum, { payment }) => sum + payment.cents, 0n)
    const repaid = course.start.cents - course.left
    const states = await this.states(ledger as JournalLedger, state.loan.id)
    return {
      ...note, id, name: ledger.accounts.find(account => account.id === id)!.name, converted: loan.converted, rate: loan.rates.length ? loan.rates.at(-1)!.rate / 1000 : null,
      payees: loan.rules.filter(rule => {
        const own = ledger.rows.filter(row => merchantKey(row.counterparty) === rule.payee)
        return !own.length || own.some(row => !row.hidden)
      }).map(({ payee, cents: size }) => ({ payee, cents: cents(size) })),
      repaidCents: open ? null : cents(repaid), interestCents: open ? null : cents(paid - repaid), openCents: cents(open),
      principals: [{ id: course.start.id, date: course.start.day, cents: cents(course.start.cents), interestCents: null, correctionCents: 0, state: 'first' as const },
        ...course.stretches.map(stretch => ({ id: stretch.to.id, date: stretch.to.day, cents: cents(stretch.to.cents), interestCents: states.get(stretch) === 'clear' && !stretch.explained && !stretch.open ? cents(stretch.interest) : null,
          correctionCents: cents(stretch.correction), state: states.get(stretch)! }))].reverse(),
      payments: course.paid.map(({ payment, fall }) => {
        const stretch = course.stretches.find(({ from, to }) => payment.day > from.day && payment.day <= to.day)
        // One instalment between two figures: the bank itself says how it was split.
        const alone = payment.kind === 'instalment' && stretch?.clear && !stretch.open && course.paid.filter(({ payment: other }) => other.kind === 'instalment' && other.day > stretch.from.day && other.day <= stretch.to.day).length === 1
        const known = alone || split(payment)
        const principal = alone ? fall + stretch.correction : fall
        const outside = loan.outside.some(item => item.id === payment.id)
        return { id: payment.id, date: payment.day, name: outside ? '账本以外的还款' : ledger.row(payment.id)?.counterparty ?? '', cents: cents(payment.cents), repaidCents: known ? cents(principal) : null,
          interestCents: known ? cents(payment.cents - principal) : null, kind: outside ? 'outside' as const : payment.cents < 0n ? 'refund' as const : payment.kind === 'prepayment' ? 'principal' as const : 'instalment' as const }
      }).filter(({ id }) => !ledger.hidden.has(id)).reverse(),
    }
  }

  /** Whether an open amount waits for a statement, or the owner has to look. */
  async states(ledger: JournalLedger, id: string) {
    const { loan, course } = ledger.loans.find(state => state.loan.id === id)!
    const result = new Map<Stretch, 'clear' | 'waiting' | 'question'>()
    const unclear = course?.stretches.filter(({ clear, explained }) => !clear && !explained) ?? []
    for (const stretch of course?.stretches ?? []) result.set(stretch, 'clear')
    if (!unclear.length) return result
    const sources = await this.payingSources(ledger, loan.rules, course!)
    for (const stretch of unclear) {
      const range = { from: new Date(Date.parse(stretch.from.day) + 86_400_000).toISOString().slice(0, 10), to: stretch.to.day }
      result.set(stretch, sources.some(source => !uncovered(source, range).length) ? 'question' : 'waiting')
    }
    return result
  }

  /** The statements of the accounts that paid this loan. */
  private async payingSources(ledger: JournalLedger, rules: { payee: string; cents: bigint }[], course: Course) {
    const ids = new Set([...course.paid.map(({ payment }) => payment.id), ...ledger.rows.filter(row => row.kind === 'expense' && rules.some(rule => rule.cents === (row.cents < 0n ? -row.cents : row.cents) && rule.payee === merchantKey(row.counterparty))).map(row => row.id)])
    const accounts = [...ledger.legs].filter(([, legs]) => legs.some(leg => ids.has(leg.transactionId))).map(([id]) => id)
    if (!accounts.length) return []
    const [used, sources] = await Promise.all([
      this.db.sourceRecord.findMany({ where: { source: { notIn: ['wechat', 'alipay'] }, transaction: { postings: { some: { accountId: { in: accounts } } } } }, distinct: ['source', 'sourceAccount'], select: { source: true, sourceAccount: true } }),
      statementCoverage(this.db),
    ])
    const keys = new Set(used.map(({ source, sourceAccount }) => source === 'cmb_credit' ? source : sourceAccount))
    return sources.filter(source => keys.has(source.account))
  }

  private journal(tx: PrismaClient | Prisma.TransactionClient) {
    return new MetricsService(tx, { investments: this.ports.investments, source: async () => 'journal' }).read() as Promise<JournalLedger>
  }

  private async allowed() {
    if (await this.source() === 'sums') throw new ConflictException('现在用的是以前的算法，它不认识贷款。请先在「设置」的「记账核对」里换回新算法。')
  }

  private async attempt(change: (tx: Prisma.TransactionClient) => Promise<string>): Promise<LoanPreview> {
    try {
      await this.db.$transaction(async tx => {
        const before = await this.journal(tx)
        const id = await change(tx)
        const after = await this.journal(tx)
        const start = [before, after].flatMap(ledger => ledger.loans.find(({ loan }) => loan.id === id)?.course?.start.day ?? [])[0] ?? ''
        throw new Preview({ start, changes: await changesOf(before, after) })
      }, { timeout: 30_000 })
    } catch (error) {
      if (error instanceof Preview) return error.result
      throw error
    }
    throw new Error('unreachable')
  }

  private async exists(tx: Prisma.TransactionClient, id: string) {
    const loan = await tx.loan.findUnique({ where: { accountId: id } })
    if (!loan) throw new NotFoundException('没有这笔贷款')
    return loan
  }

  private async create(tx: Prisma.TransactionClient, { name, accountId, typed, rate, payments }: ReturnType<typeof checked>) {
    const ledger = await this.journal(tx)
    const named = new Map(ledger.accounts.map(account => [account.id, account]))
    for (const { payee, cents } of payments) {
      const rule = await tx.loanRule.findUnique({ where: { payee_amountCents: { payee, amountCents: BigInt(cents) } } })
      if (rule) throw new ConflictException(`这笔还款已经属于「${named.get(rule.loanId)?.name ?? '另一笔贷款'}」，同一笔贷款不用再加一次。`)
    }
    const rows = ledger.rows.filter(row => row.kind === 'expense' && row.state === 'posted' && payments.some(({ payee, cents }) => (row.cents < 0n ? -row.cents : row.cents) === BigInt(cents) && merchantKey(row.counterparty) === payee))
    const settings = { dueDay: usualDay(rows.map(row => Number(row.date.slice(8, 10)))) }
    let id = accountId
    if (id) {
      const account = named.get(id)
      if (!account || !canBecomeLoan(account)) throw new BadRequestException('这个账户不能改成贷款。只有自己填余额的人民币账户可以。')
      const balances = ledger.snapshots.get(id) ?? []
      if (!typed && !balances.length || balances.some(item => item.balanceCents > 0n)) throw new BadRequestException('这个账户的余额不是欠款，不能改成贷款。')
      await tx.loan.create({ data: { accountId: id, ...settings, converted: true, previousGroup: account.dashboardGroup, previousRepaymentDay: account.repaymentDay } })
      await tx.account.update({ where: { id }, data: { dashboardGroup: 'loan', repaymentDay: null } })
    } else {
      // The same debt twice would be the worst fault of all.
      const same = ledger.accounts.find(account => account.name === name) ?? ledger.accounts.find(account => canBecomeLoan(account) && isNear(ledger, account, typed!.cents))
      if (same) throw new ConflictException(groupOf(same) === 'loan' ? `已经有一笔叫「${same.name}」的贷款，请换个名字。` : `账户「${same.name}」看起来已经记着这笔贷款。请选它，不要另加一个，否则会算两遍。`)
      const payer = rows.length ? [...ledger.legs].find(([, legs]) => legs.some(leg => leg.transactionId === rows[0].id))?.[0] : undefined
      id = randomUUID()
      await tx.account.create({ data: { id, name, kind: 'liability', dashboardGroup: 'loan', mode: 'manual', personId: named.get(payer ?? '')?.personId ?? 1 } })
      await tx.loan.create({ data: { accountId: id, ...settings, converted: false } })
    }
    if (typed) await typeBalance(tx, id, snapshotTime(typed.date), -typed.cents)
    if (rate !== null) await tx.loanRate.create({ data: { loanId: id, from: '', rate } })
    for (const { payee, cents } of payments) await tx.loanRule.create({ data: { payee, amountCents: BigInt(cents), loanId: id } })
    return id
  }

  /** An account that was there before is again what it was. Its typed balances stay, also the later ones, because they are true. */
  private async drop(tx: Prisma.TransactionClient, id: string) {
    const { converted, previousGroup, previousRepaymentDay } = await this.exists(tx, id)
    const own = { where: { loanId: id } }
    await tx.loanRate.deleteMany(own)
    await tx.loanRule.deleteMany(own)
    await tx.loanChoice.deleteMany(own)
    await tx.loanPayment.deleteMany(own)
    await tx.loan.delete({ where: { accountId: id } })
    if (converted) await tx.account.update({ where: { id }, data: { dashboardGroup: previousGroup, repaymentDay: previousRepaymentDay } })
    else {
      await tx.balanceSnapshot.deleteMany({ where: { accountId: id } })
      await tx.account.delete({ where: { id } })
    }
    // What belongs to no loan only matters while there is one.
    if (!await tx.loan.count()) await tx.loanChoice.deleteMany()
  }
}

/** The day of the month on which most payments were made. */
function usualDay(days: number[]) {
  const counts = new Map<number, number>()
  for (const day of days) counts.set(day, (counts.get(day) ?? 0) + 1)
  return [...counts].sort(([a, x], [b, y]) => y - x || a - b)[0]?.[0] ?? null
}
const canBecomeLoan = (account: Account) => account.kind !== 'clearing' && account.mode === 'manual' && account.currency === 'CNY' && !['loan', 'invest'].includes(groupOf(account)) && !imported.test(account.id)
/** A debt kept by hand that is within 5 % of the typed one. */
function isNear(ledger: LedgerMetrics, account: Account, principal: bigint) {
  const debt = -(ledger.snapshots.get(account.id)?.at(-1)?.balanceCents ?? 0n)
  return debt > 0n && (debt > principal ? debt - principal : principal - debt) * 20n <= principal
}

