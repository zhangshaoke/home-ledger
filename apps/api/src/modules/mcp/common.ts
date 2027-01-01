import { BadRequestException, HttpException } from '@nestjs/common'
import type { InboxType } from '@ledger/shared'
import * as z from 'zod/v4'
import type { PrismaClient } from '../../generated/client'
import type { InboxContributor } from '../../ports'
import { accountLabel } from '../../ingest/people'
import type { AdviceService } from '../advice/service'
import type { CategoriesService } from '../categories/categories.service'
import { nodes } from '../categories/taxonomy'
import type { InvestmentsService } from '../investments'
import { type LedgerMetrics, type MetricsService, monthEnd, shanghaiToday } from '../metrics/metrics.service'
import type { RecurringCharges } from '../recurring/recurring'
import type { UtilitiesService } from '../utilities/service'
import { Gaps, plain, type Range } from './answers'

export interface LedgerServices {
  db: PrismaClient; metrics: MetricsService; categories: CategoriesService; investments: InvestmentsService
  recurring: RecurringCharges; advice: AdviceService; utilities: UtilitiesService; inbox: InboxContributor[]
}

export const inboxNames: Record<InboxType, string> = {
  password: '等待密码', match: '待确认合并', unresolved: '流水待核对', uncategorized: '待分类',
  balance_gap: '余额差额', foreign_liability: '外币负债', mail_manual: '邮件待手动导入', trade_link: '待关联投资交易', top_up: '该充值了', login: '账单是谁的', card: '账单是哪张卡的', open_entry: '未平', loan_payment: '是不是还贷款', loan_check: '贷款待核对',
}
export const kindNames: Record<string, string> = { expense: 'spending', fee: 'fee', income: 'income', refund: 'refund', transfer: 'transfer' }
/** A sentence for the model. */
export const badRequest = (text: string) => new BadRequestException(text)

export const currentMonth = () => shanghaiToday().slice(0, 7)
export const isMonth = z.string().regex(/^[1-9]\d{3}-(0[1-9]|1[0-2])$/, 'Use YYYY-MM').refine(value => value <= currentMonth(), 'The month is in the future')
export const month = isMonth.optional().describe('Month as YYYY-MM. Default: the current month.')
export const monthRange = (first: string, last = first): Range => ({ from: first + '-01', to: monthEnd(last) })

/** The head of every answer. A period that has not ended is marked. */
export function head({ from, to }: Range, signRule: string) {
  return { currency: 'CNY', sign_rule: signRule, as_of: shanghaiToday(), period: { from, to, finished: to < shanghaiToday() } }
}

export function missingBalances(gaps: Gaps, names: string[], ...affects: string[]) {
  if (names.length) gaps.add('account_without_balance', `The owner never entered a balance for: ${names.map(plain).join('、')}. Only imported rows of these accounts count.`, ...affects)
}

export function categoryNamed(name: string) {
  const node = [...nodes.values()].find(node => node.name === name.trim())
  if (!node) throw new HttpException(`Unknown category. Known: ${[...nodes.values()].filter(node => node.root.id === node.id).map(node => `${node.name} (${node.children.map(child => child.name).join('、')})`).join('; ')}`, 400)
  return node
}

export function accountNamed(ledger: Pick<LedgerMetrics, 'accounts'>, name: string) {
  const known = ledger.accounts.filter(account => account.kind !== 'clearing')
  const fits = known.filter(account => account.id === name || account.name === name.trim() || accountLabel(account) === name.trim())
  if (fits.length === 1) return fits[0]
  throw new HttpException(fits.length ? `Several accounts have this name. Use the id: ${fits.map(account => account.person ? `${account.id} of ${plain(account.person)}` : account.id).join(', ')}`
    : 'Unknown account. Use a name or id from list_accounts.', 400)
}

export interface LedgerTool {
  name: string; title: string; description: string; input: z.ZodObject
  /** The input must have passed the schema. */
  answer: (input: Record<string, unknown>) => Promise<{ text: string; isError?: true }>
}

export const ownNames = (ledger: LedgerMetrics) => new Set(['本人', ...ledger.accounts.flatMap(item => [item.name, item.institution ?? ''])])

/** Collects tools. An answer always ends with what is missing behind it. */
export function toolList() {
  const tools: LedgerTool[] = []

  function tool<Shape extends z.ZodRawShape>(name: string, title: string, description: string, shape: Shape,
    run: (input: z.output<z.ZodObject<Shape>>, gaps: Gaps) => Promise<object>) {
    tools.push({ name, title, description, input: z.strictObject(shape), answer: async input => {
      const gaps = new Gaps()
      try {
        const answer = await run(input as z.output<z.ZodObject<Shape>>, gaps)
        return { text: JSON.stringify({ ...answer, gaps: gaps.list() }) }
      } catch (error) {
        // Other messages can contain values from the ledger.
        return { isError: true, text: error instanceof HttpException ? error.message : 'The ledger could not answer. Try again.' }
      }
    } })
  }

  return { tools, tool }
}
