import { BadRequestException, ConflictException } from '@nestjs/common'
import type { Advice, AdvicePoint } from '@ledger/shared'
import { retryWrite } from '../../database'
import type { AdviceState, PrismaClient } from '../../generated/client'
import type { Job } from '../../ports'
import { shanghaiDay } from '../investments/dates'
import type { InvestmentsService } from '../investments/service'
import type { MetricsService } from '../metrics/metrics.service'
import { deepSeekRequest, effectiveKey, type AiConfig } from '../settings/ai-key'
import { adviceRequest, readSuggestions, type Suggestion } from './ai'
import { readFacts } from './facts'
import { judge, moved, order, type Finding } from './findings'
import { limits } from './limits'

const settleMs = 5 * 60_000
const firstRetryMs = 60_000
const longestRetryMs = 6 * 3600_000
const requestMs = 60_000
const row = { where: { id: 1 } }
type Ratios = Record<string, Finding['ratios']>

export class AdviceService {
  constructor(private readonly db: PrismaClient, private readonly metrics: MetricsService, private readonly investments: InvestmentsService,
    private readonly config: AiConfig, private readonly request: typeof fetch = fetch, private readonly now = () => new Date()) {}

  /** What the ledger says, without what the owner does not want to see. */
  async judgement() {
    const [{ facts, history }, dismissals] = await Promise.all([
      readFacts(this.db, this.metrics, this.investments, shanghaiDay(this.now())), this.db.adviceDismissal.findMany(),
    ])
    const hidden = new Map(dismissals.map(item => [item.findingId, JSON.parse(item.ratios) as Finding['ratios']]))
    const result = judge(facts)
    return { ...result, facts, history, findings: result.findings.filter(({ id, ratios }) => {
      const before = hidden.get(id)
      return !before || moved(before, ratios, limits.dismissed)
    }) }
  }

  async view(): Promise<Advice> {
    const [{ facts, history, findings, skipped, gaps }, state, { key }] = await Promise.all([
      this.judgement(), this.db.adviceState.findUnique(row), effectiveKey(this.config),
    ])
    const ai = !key ? 'no_key' : state?.enabled ? 'on' : 'off'
    const byId = new Map(findings.map(finding => [finding.id, finding]))
    // Advice about something that is no longer true is not shown.
    const suggestions = ai === 'on' && state?.suggestions
      ? (JSON.parse(state.suggestions) as Suggestion[]).filter(item => item.ids.every(id => byId.has(id))) : []
    const points: AdvicePoint[] = suggestions.map(({ ids, ...text }) => {
      const based = ids.map(id => byId.get(id)!)
      for (const id of ids) byId.delete(id)
      const unique = <T>(items: T[], key: (item: T) => string) => [...new Map(items.map(item => [key(item), item])).values()]
      return { ids, source: 'ai', ...text, figures: unique(based.flatMap(item => item.figures), item => item.label),
        links: unique(based.flatMap(item => item.links), item => item.href), notes: [...new Set(based.flatMap(item => item.notes))] }
    })
    for (const { id, title, reason, step, priority, figures, links, notes } of byId.values()) {
      points.push({ ids: [id], source: 'local', title, reason, step, priority, figures, links, notes })
    }
    return {
      points: points.sort((a, b) => order(a.priority, a.ids) - order(b.priority, b.ids)), skipped, gaps, distribution: history, months: facts.months.map(item => item.month),
      ai: { state: ai, analyzedAt: suggestions.length ? state!.analyzedAt!.toISOString() : null, failed: ai === 'on' && Boolean(state?.failures),
        request: findings.length ? this.body(findings) : null },
    }
  }

  async enable(enabled: unknown) {
    if (typeof enabled !== 'boolean') throw new BadRequestException('Invalid switch')
    if (enabled && !(await effectiveKey(this.config)).key) throw new BadRequestException('请先设置 DeepSeek API key')
    const data = { enabled, failures: 0, retryAt: null }
    await retryWrite(() => this.db.adviceState.upsert({ ...row, create: { id: 1, ...data }, update: data }))
    return this.view()
  }

  async dismiss(ids: unknown) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 50 || ids.some(id => typeof id !== 'string')) throw new BadRequestException('Invalid point')
    const { findings } = await this.judgement()
    for (const { id, ratios } of findings.filter(finding => ids.includes(finding.id))) {
      const data = { ratios: JSON.stringify(ratios) }
      await retryWrite(() => this.db.adviceDismissal.upsert({ where: { findingId: id }, create: { findingId: id, ...data }, update: data }))
    }
    return this.view()
  }

  /** The button. The owner asked for it, so neither the daily limit nor the backoff applies. */
  async analyze() {
    const [state, { key }] = await Promise.all([this.db.adviceState.findUnique(row), effectiveKey(this.config)])
    if (!state?.enabled || !key) throw new BadRequestException('AI 建议还没有开启')
    const [trigger, { findings }] = [await this.trigger(), await this.judgement()]
    if (!findings.length) await this.nothing(trigger)
    else if (!await this.ask(findings, trigger, key)) throw new ConflictException('正在分析，请稍后再看')
    return this.view()
  }

  /** Looks every minute whether something happened. Asks at most once a day and only when the findings changed. */
  job(): Job {
    let seen: string | undefined
    let seenAt = 0
    return { name: 'money-advice', cron: '* * * * *', run: async () => {
      const state = await this.db.adviceState.findUnique(row)
      if (!state?.enabled) return
      const { key } = await effectiveKey(this.config)
      if (!key || await this.db.startupTask.count() || await this.db.importBatch.count({ where: { status: 'pending' } })) return
      const now = this.now()
      const trigger = await this.trigger()
      if (trigger === state.trigger && !state.failures) return
      // Several files or balances often follow each other.
      if (trigger !== seen) {
        seen = trigger
        seenAt = +now
        return
      }
      if (+now - seenAt < settleMs || state.retryAt && state.retryAt > now ||
          state.analyzedAt && shanghaiDay(state.analyzedAt) === shanghaiDay(now)) return
      const { findings } = await this.judgement()
      if (!findings.length) await this.nothing(trigger)
      else if (state.failures || this.isNew(state, findings)) await this.ask(findings, trigger, key)
      else await retryWrite(() => this.db.adviceState.update({ ...row, data: { trigger } }))
    } }
  }

  private isNew(state: AdviceState, findings: Finding[]) {
    if (!state.ratios) return true
    const before = JSON.parse(state.ratios) as Ratios
    return Object.keys(before).length !== findings.length ||
      findings.some(({ id, ratios }) => !before[id] || moved(before[id], ratios, limits.noticeable))
  }

  /** Changes with every finished import, every entered balance and every month. */
  private async trigger() {
    const [imports, [balances]] = await Promise.all([
      this.db.importBatch.aggregate({ where: { status: 'completed' }, _count: true, _max: { completedAt: true } }),
      this.db.$queryRaw<{ count: bigint; total: number | null; cny: number | null; last: string | null }[]>`
        SELECT count(*) AS count, total(balanceCents) AS total, total(cnyCents) AS cny, max(effectiveAt) AS last FROM balance_snapshots`,
    ])
    return JSON.stringify([shanghaiDay(this.now()).slice(0, 7), imports._count, imports._max.completedAt,
      Number(balances.count), Number(balances.total), Number(balances.cny), balances.last])
  }

  private body(findings: Finding[]) { return adviceRequest(this.config.model ?? 'deepseek-flash', findings) }

  private async nothing(trigger: string) {
    await retryWrite(() => this.db.adviceState.update({ ...row, data: { trigger, ratios: '{}', suggestions: null, failures: 0, retryAt: null } }))
  }

  /** Web and worker can both ask, so the database holds the turn. Returns false when the other one has it. */
  private async ask(findings: Finding[], trigger: string, key: string) {
    const now = this.now()
    const lockedUntil = new Date(+now + requestMs * 1.5)
    const claimed = await retryWrite(() => this.db.adviceState.updateMany({
      where: { id: 1, enabled: true, OR: [{ lockedUntil: null }, { lockedUntil: { lte: now } }] }, data: { lockedUntil },
    }))
    if (!claimed.count) return false
    const mine = { id: 1, lockedUntil }
    try {
      const response = await deepSeekRequest({ timeoutMs: requestMs, ...this.config }, this.request, key, '/chat/completions', this.body(findings))
      if (!response.ok) {
        await response.body?.cancel()
        throw new Error('DeepSeek request failed')
      }
      const suggestions = readSuggestions((await response.json()).choices[0].message.content, new Set(findings.map(finding => finding.id)))
      const ratios: Ratios = Object.fromEntries(findings.map(finding => [finding.id, finding.ratios]))
      await retryWrite(() => this.db.adviceState.updateMany({ where: { ...mine, enabled: true }, data: {
        trigger, ratios: JSON.stringify(ratios), suggestions: JSON.stringify(suggestions), analyzedAt: this.now(), failures: 0, retryAt: null, lockedUntil: null,
      } }))
    } catch {
      // Errors of the provider can contain credentials. The last result stays.
      const failures = ((await this.db.adviceState.findUnique(row))?.failures ?? 0) + 1
      const retryAt = new Date(+this.now() + Math.min(firstRetryMs * 2 ** Math.min(failures - 1, 20), longestRetryMs))
      await retryWrite(() => this.db.adviceState.updateMany({ where: mine, data: { failures, retryAt, lockedUntil: null } }))
    }
    return true
  }
}
