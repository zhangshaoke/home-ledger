import { monthOffset, type MetricsService } from '../metrics/metrics.service'
import { accountNamed, categoryNamed, currentMonth } from '../mcp/tools'

type Input = Record<string, string | number | undefined>
const monthName = (month: string) => `${month.slice(0, 4) === currentMonth().slice(0, 4) ? '' : month.slice(0, 4) + ' 年 '}${Number(month.slice(5))} 月`
const link = (path: string, values: Input) => {
  const query = new URLSearchParams(Object.entries(values).flatMap(([key, value]) => value === undefined ? [] : [[key, String(value)]]))
  return query.size ? `${path}?${query}` : path
}

/** What a successful call looked at, in plain words, and the page that shows the same. */
export async function source(name: string, input: Input, metrics: MetricsService): Promise<{ label: string; href: string | null }> {
  const asked = input.month as string | undefined
  const month = asked ?? currentMonth()
  const past = month === currentMonth() ? '' : monthName(month) + '底'
  const category = input.category as string | undefined
  switch (name) {
    case 'get_overview': return { href: link('/', { period: input.period, month }),
      label: input.period === 'year' ? `${month.slice(0, 4)} 年总览` : input.period === 'quarter' ? `${month.slice(0, 4)} 年第 ${Math.ceil(Number(month.slice(5)) / 3)} 季度总览` : `${monthName(month)}总览` }
    case 'list_accounts': return { label: past + '账户余额', href: link('/accounts', { month: asked }) }
    case 'get_net_worth_history': return { label: `近 ${input.months} 个月净资产`, href: link('/', { range: Number(input.months) <= 3 ? 3 : Number(input.months) <= 12 ? 12 : 'all' }) }
    case 'get_spending': {
      const node = category === undefined ? null : categoryNamed(category)
      const kind = node?.kind ?? (input.kind === 'income' ? 'income' : 'expense')
      const count = Number(input.months)
      const months = count > 1 ? monthName(monthOffset(month, 1 - count)) + (count > 2 ? '到 ' : '和 ') + monthName(month) : monthName(month)
      return { label: months + (node?.name ?? (kind === 'income' ? '收入' : '支出')), href: link('/transactions/categories' + (node ? '/' + encodeURIComponent(node.id) : ''), { month, kind }) }
    }
    case 'list_transactions': {
      const account = input.account === undefined ? undefined : accountNamed(await metrics.read(), String(input.account))
      const node = category === undefined || category === 'unclassified' || category === 'guessed' ? null : categoryNamed(category)
      const parts = [asked && monthName(asked), account?.name, node?.name ?? (category && { unclassified: '待分类', guessed: '猜的分类' }[category]), input.search && `「${input.search}」`]
      return { label: parts.filter(Boolean).join(' ') + '流水', href: link('/transactions', { month: asked, account: account?.id, category: node?.id ?? (category === 'unclassified' ? 'none' : category), q: input.search }) }
    }
    case 'get_investments': return { label: past + '投资持仓', href: link('/investments', { month: asked }) }
    case 'list_recurring': return { label: '固定扣款', href: '/' }
    case 'get_utilities': return { label: '生活缴费推算', href: '/utilities' }
    case 'get_findings': return { label: '资金分布和可以优化的地方', href: '/advice' }
    case 'get_data_status': return { label: '账单和余额是否完整', href: '/import' }
    case 'explain_balance': {
      const account = accountNamed(await metrics.read(), String(input.account))
      return { label: `${account.name}的余额怎么来的`, href: link('/transactions', { account: account.id }) }
    }
    case 'list_card_bills': return { label: '信用卡账单和之后的还款', href: '/accounts' }
    case 'get_coverage': return { label: '哪些日子有账单', href: '/import' }
    case 'get_transaction': return { label: '一笔流水的来源', href: '/transactions' }
    case 'list_open_questions': return { label: '待处理', href: '/inbox' }
    case 'list_category_rules': return { label: '分类规则', href: '/transactions/categories' }
    default: return { label: name, href: null }
  }
}
