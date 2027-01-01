import { BadRequestException, ConflictException, NotFoundException } from '@nestjs/common'
import type { FigureSource, LoanInput, LoanPayee, LoanPaymentInput, LoanPreview, LoanPrincipalInput, LoanProposal, LoanRateInput, LoanView } from '@ledger/shared'
import { randomUUID } from 'node:crypto'
import { retryWrite } from '../../database'
import type { Prisma, PrismaClient } from '../../generated/client'
import { accountLabel } from '../../ingest/people'
import { loanContradicted, loanKept } from '../../ingest/providers/booking'
import { isShopAccount } from '../../ingest/shops'
import { depositPrefix } from '../matching/counterparts'
import { typeBalance } from '../accounts/accounts.module'
import { merchantKey } from '../categories/merchants'
import { nodes } from '../categories/taxonomy'
import { cents } from '../categories/transaction-view'
import { JournalLedger } from '../journal/figures'
import { figureSource } from '../journal/source'
import { groupOf, MetricsService, shanghaiToday, snapshotTime, type Account, type Entry as Row, type LedgerMetrics, type MetricsPorts } from '../metrics/metrics.service'
import { statementCoverage, uncovered } from '../mcp/answers'
import { saysLoan } from './books'
import { falling, periodOf, type Course, type Stretch } from './loan'
import { changesOf } from './preview'
import type { EventPipeline } from '../../ports'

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
      !Array.isArray(payments) || payments.length > 20 || payments.some(item => typeof item?.payee !== 'string' || !item.payee || item.payee.length > 200 || !isAmount(item.cents) || item.falling !== undefined && typeof item.falling !== 'boolean')) throw new BadRequestException('Invalid loan')
  const typed = principalCents != null || date != null
  if (typed ? !isAmount(principalCents) || !isDay(date) : !accountId) throw new BadRequestException('请填写剩余本金和它的日期，日期不能晚于今天。')
  return { name: name.trim(), accountId: accountId ?? null, typed: typed ? { cents: BigInt(principalCents!), date: date! } : null, rate: rate == null ? null : rateOf(rate),
    payments: [...new Map(payments.map(({ payee, cents, falling = false }) => [`${cents} ${payee}`, { payee, cents, falling }])).values()] }
}

function principalOf({ date, cents }: Partial<LoanPrincipalInput>) {
  if (!isDay(date) || !(isAmount(cents) || cents === 0)) throw new BadRequestException('请填写剩余本金和它的日期，日期不能晚于今天。')
  return { date, cents: BigInt(cents) }
}

/** Ends the database transaction of a preview without keeping anything. */
class Preview extends Error {
  constructor(readonly result: LoanPreview) { super('preview') }
}

/** Loans as debts: set up by the owner, estimated between the figures that the owner types, and taken away again. */
export class LoansService {
  constructor(private readonly db: PrismaClient, private readonly metrics: MetricsService, private readonly ports: Pick<MetricsPorts, 'investments'> = {},
    private readonly source: () => Promise<FigureSource> = figureSource, private readonly pipeline?: EventPipeline) {}

  /** What the books know already, so that the owner types as little as possible. */
  async proposal(): Promise<LoanProposal> {
    if (await this.source() === 'sums') return { available: false, accounts: [], payments: [] }
    const ledger = await this.journal(this.db)
    const taken = new Set(ledger.loans.flatMap(({ loan }) => loan.rules.map(({ payee, cents }) => `${cents} ${payee}`)))
    const payees = new Map<string, Paid[]>()
    for (const row of ledger.rows) {
      if (row.state !== 'posted' || row.hidden || row.currency !== 'CNY' || row.kind !== 'expense' || ledger.ofLoans.has(row.id) || !saysLoan(row) && row.categoryId !== housing) continue
      const payee = merchantKey(row.counterparty)
      const size = Math.abs(cents(row.cents))
      if (!payee || taken.has(`${size} ${payee}`)) continue
      payees.set(payee, [...payees.get(payee) ?? [], { name: row.counterparty, day: row.date.slice(0, 10), cents: BigInt(size), said: saysLoan(row) }])
    }
    const payments = [...payees].flatMap(([payee, paid]) => seriesOf(paid).map(({ own, step }) => ({ payee, own, step, said: own.some(({ said }) => said) })))
      .sort((a, b) => Number(b.said) - Number(a.said) || b.own.length - a.own.length || b.own[0].day.localeCompare(a.own[0].day) || Number(b.own[0].cents - a.own[0].cents)).slice(0, 20)
      .map(({ payee, own, step }): LoanPayee => ({ payee, name: own.at(-1)!.name, cents: cents(own[0].cents), count: own.length, last: own[0].day, day: usualDay(own.map(({ day }) => Number(day.slice(8))))!, fallCents: step }))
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
    await retryWrite(() => this.db.$transaction(tx => this.drop(tx, id), { timeout: 30_000 }))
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

  /** Every figure before and after a correction. null: as if it had never been typed. */
  async previewPrincipal(id: string, principal: string, body: Partial<LoanPrincipalInput> | null): Promise<LoanPreview> {
    const typed = body && principalOf(body)
    await this.allowed()
    return this.attempt(tx => this.retype(tx, id, principal, typed))
  }
  async setPrincipal(id: string, principal: string, body: Partial<LoanPrincipalInput>) {
    const typed = principalOf(body)
    await this.allowed()
    await retryWrite(() => this.db.$transaction(tx => this.retype(tx, id, principal, typed)))
    return this.view(id)
  }
  async removePrincipal(id: string, principal: string) {
    await this.allowed()
    await retryWrite(() => this.db.$transaction(tx => this.retype(tx, id, principal, null)))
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
      payees: loan.rules.flatMap<LoanView['payees'][number]>(({ payee, cents: size, fallsFrom }, index) => {
        const own = ledger.rows.filter(row => merchantKey(row.counterparty) === payee)
        if (own.length && own.every(row => row.hidden)) return []
        if (!fallsFrom) return [{ payee, cents: cents(size), falling: false }]
        // After a new rate there are several rules for one series.
        if (loan.rules.findIndex(rule => rule.payee === payee && rule.fallsFrom) !== index) return []
        const last = course.paid.filter(({ payment }) => payment.usual && !ledger.hidden.has(payment.id) && own.some(({ id }) => id === payment.id)).at(-1)
        return [{ payee, cents: cents(last?.payment.cents ?? size), falling: true }]
      }),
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
    const { course } = ledger.loans.find(state => state.loan.id === id)!
    const result = new Map<Stretch, 'clear' | 'waiting' | 'question'>()
    const unclear = course?.stretches.filter(({ clear, explained }) => !clear && !explained) ?? []
    for (const stretch of course?.stretches ?? []) result.set(stretch, 'clear')
    if (!unclear.length) return result
    const sources = await this.payingSources(ledger, id)
    for (const stretch of unclear) {
      const range = { from: new Date(Date.parse(stretch.from.day) + 86_400_000).toISOString().slice(0, 10), to: stretch.to.day }
      result.set(stretch, sources.some(source => !uncovered(source, range).length) ? 'question' : 'waiting')
    }
    return result
  }

  /** The statements of the accounts that paid this loan. */
  private async payingSources(ledger: JournalLedger, id: string) {
    const accounts = [...ledger.legs].filter(([, legs]) => legs.some(leg => ledger.ofLoans.get(leg.transactionId) === id)).map(([id]) => id)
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

  private async retype(tx: Prisma.TransactionClient, id: string, principal: string, typed: ReturnType<typeof principalOf> | null) {
    await this.exists(tx, id)
    const all = await tx.balanceSnapshot.findMany({ where: { accountId: id }, orderBy: { effectiveAt: 'asc' } })
    const old = all.find(item => item.id === principal)?.effectiveAt.slice(0, 10)
    if (!old) throw new NotFoundException('没有这个剩余本金')
    const others = all.filter(({ effectiveAt }) => !effectiveAt.startsWith(old))
    if (!typed && !others.length) throw new ConflictException('这是唯一填过的剩余本金，不能删除，只能修改。不想再记的话，请用「不再记这笔贷款」。')
    if (typed && others.some(({ effectiveAt }) => effectiveAt.startsWith(typed.date))) throw new ConflictException('这一天已经填过剩余本金。请直接修改那一个，或先删除其中一个。')
    if (typed?.date !== old) await tx.balanceSnapshot.deleteMany({ where: { accountId: id, effectiveAt: { startsWith: old } } })
    if (typed) await typeBalance(tx, id, snapshotTime(typed.date), -typed.cents)
    // That the next one is right was said beside the old figure.
    for (const day of new Set([old, typed?.date ?? old])) {
      const next = others.find(({ effectiveAt }) => effectiveAt.slice(0, 10) > day)
      if (next?.acknowledged) await tx.balanceSnapshot.update({ where: { id: next.id }, data: { acknowledged: false } })
    }
    return id
  }

  private async create(tx: Prisma.TransactionClient, { name, accountId, typed, rate, payments }: ReturnType<typeof checked>) {
    const ledger = await this.journal(tx)
    const named = new Map(ledger.accounts.map(account => [account.id, account]))
    const rows: Row[] = []
    const rules: Prisma.LoanRuleCreateManyInput[] = []
    for (const { payee, cents, falling: falls } of payments) {
      const paid = ledger.rows.filter(row => row.kind === 'expense' && row.state === 'posted' && row.currency === 'CNY' && merchantKey(row.counterparty) === payee)
      const same = paid.filter(row => (row.cents < 0n ? -row.cents : row.cents) === BigInt(cents))
      const rule = await tx.loanRule.findUnique({ where: { payee_amountCents: { payee, amountCents: BigInt(cents) } } })
      const owner = rule?.loanId ?? same.map(row => ledger.ofLoans.get(row.id)).find(Boolean)
      if (owner) throw new ConflictException(`这笔还款已经属于「${named.get(owner)?.name ?? '另一笔贷款'}」，同一笔贷款不用再加一次。`)
      const last = same.map(row => row.date.slice(0, 10)).sort().at(-1)
      if (falls && !last) throw new BadRequestException('Invalid loan')
      const line = falls && falling({ day: last!, cents: BigInt(cents) }, paid.map(paidOf), Number(last!.slice(8)))
      rows.push(...line ? paid.filter(row => { const { day, cents } = paidOf(row); return line(day, cents) }) : same)
      rules.push({ payee, amountCents: BigInt(cents), loanId: '', fallsFrom: falls ? last! : null })
    }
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
    for (const rule of rules) await tx.loanRule.create({ data: { ...rule, loanId: id } })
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
    // What a shop lists about these payments was only held back because of the loan.
    const held = await tx.transaction.findMany({ where: { reason: { in: [loanContradicted, loanKept] } }, select: { id: true } })
    if (held.length) await this.pipeline?.run(tx, held.map(({ id }) => id))
  }
}

interface Paid { name: string; day: string; cents: bigint; said: boolean }
const paidOf = ({ date, cents }: Row) => ({ day: date.slice(0, 10), cents: cents < 0n ? -cents : cents })
/** The payments to one payee, put together: what falls a little every month, and what always has the same amount. Newest first. */
function seriesOf(paid: Paid[]) {
  let rest = [...paid].sort((a, b) => b.day.localeCompare(a.day))
  const result: { own: Paid[]; step: number | null }[] = []
  for (const from of rest) {
    if (!rest.includes(from)) continue
    const dueDay = Number(from.day.slice(8))
    const line = falling(from, rest, dueDay)
    const own = rest.filter(({ day, cents }) => line(day, cents))
    // An amount that comes back in another month does not fall. It is an instalment whose rate changed.
    const repeats = own.some(one => rest.some(({ day, cents }) => cents === one.cents && periodOf(day, dueDay) !== periodOf(one.day, dueDay)))
    if (line.step === null || repeats) continue
    result.push({ own, step: line.step })
    rest = rest.filter(item => !own.includes(item))
  }
  for (const size of new Set(rest.map(({ cents }) => cents))) result.push({ own: rest.filter(({ cents }) => cents === size), step: null })
  return result
}
/** The day of the month on which most payments were made. */
function usualDay(days: number[]) {
  const counts = new Map<number, number>()
  for (const day of days) counts.set(day, (counts.get(day) ?? 0) + 1)
  return [...counts].sort(([a, x], [b, y]) => y - x || a - b)[0]?.[0] ?? null
}
const canBecomeLoan = (account: Account) => account.kind !== 'clearing' && account.mode === 'manual' && account.currency === 'CNY' && !['loan', 'invest'].includes(groupOf(account)) && !imported.test(account.id) && !isShopAccount(account.id)
/** A debt kept by hand that is within 5 % of the typed one. */
function isNear(ledger: LedgerMetrics, account: Account, principal: bigint) {
  const debt = -(ledger.snapshots.get(account.id)?.at(-1)?.balanceCents ?? 0n)
  return debt > 0n && (debt > principal ? debt - principal : principal - debt) * 20n <= principal
}

