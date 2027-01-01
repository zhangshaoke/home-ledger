import type { IncomingMessage, ServerResponse } from 'node:http'
import type { AccountDetail, AiChanges, CategoryKind, CategorySummary, McpAccess, Period, SnapshotResult, TransactionHiding, TransactionsPage } from '@ledger/shared'
import { accounts, advice, overviewOf, aiChanges, booksCheck, mcpTokens, batches, dailyImports, replacement, categoryDetail, categoryNodes, categorySummary, inbox, investments,
  mailbox, marker, overview, rows, rules, settings } from './fixtures'
import { utilities } from './utilities'

const isReplacement = /^\/imports\/[^/]+\/replacement\/[^/]+$/

export function fixtureServer() {
  const transactions = structuredClone(rows)
  const hiddenRows = new Set<string>()
  const queue = structuredClone(inbox)
  const currentBatches = structuredClone(batches)
  let expired = false
  let figures = booksCheck.source
  return function handle(req: IncomingMessage, response: ServerResponse, next: () => void) {
    const url = new URL(req.url ?? '/', 'http://localhost')
    if (!url.pathname.startsWith('/api/')) return next()
    void route(req, url).then(({ body, status = 200 }) => {
      response.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', 'X-Ledger-Fixture': marker })
      response.end(JSON.stringify(body) + '\n')
    }, () => {
      response.writeHead(400, { 'Content-Type': 'application/json' })
      response.end(JSON.stringify({ message: '示例请求格式有误' }))
    })
  }

  async function route(req: IncomingMessage, url: URL): Promise<{ body: unknown; status?: number }> {
    const path = url.pathname.slice(4)
    const month = url.searchParams.get('month') ?? '2026-11'
    const scenario = req.headers['x-ledger-scenario']
    const empty = scenario === 'empty'
    const edge = scenario === 'edge'
    const ok = { body: { ok: true } }
    if (req.method !== 'GET') {
      let raw = ''
      for await (const bytes of req) raw += String(bytes)
      const input = req.headers['content-type']?.includes('application/json') ? JSON.parse(raw) : {}
      if (path === '/login') {
        if (input.password !== 'ledger-fixture-password') return { status: 401, body: { message: '密码不正确' } }
        expired = false
        return ok
      }
      if (path === '/logout') { expired = true; return ok }
      if (path.startsWith('/settings/mailbox')) return path.endsWith('/test') ? ok : { body: mailbox }
      if (path === '/settings/books') {
        figures = input.source
        return { body: { ...booksCheck, source: figures } }
      }
      if (path === '/settings/family') return { body: { active: req.method === 'PUT' } }
      if (path === '/_fixture/expire') { expired = true; return ok }
      if (expired) return { status: 401, body: { message: '请登录' } }
      if (isReplacement.test(path)) return { body: currentBatches[0] }
      if (path.startsWith('/hidden-transactions/')) {
        const id = decodeURIComponent(path.split('/')[2])
        if (input.action === 'hide') hiddenRows.add(id)
        else hiddenRows.delete(id)
        return ok
      }
      if (/^\/transactions\//.test(path)) {
        const [, , id, operation] = path.split('/')
        const row = transactions.find(item => item.id === id)
        if (!row) return { status: 404, body: { message: '流水不存在' } }
        if (operation === 'merge') {
          const other = transactions.find(item => item.id === input.otherId)
          if (!other || row.id === other.id) return { status: 400, body: { message: '候选流水无效' } }
          row.mergedCopies.push(other)
        } else if (operation === 'unmerge') row.mergedCopies = row.mergedCopies.filter(copy => copy.id !== input.otherId)
        else {
          row.note = input.note
          row.categoryId = input.categoryId
          row.categoryName = categoryNodes.flatMap(node => [node, ...node.children]).find(node => node.id === input.categoryId)?.name ?? null
        }
        return { body: row }
      }
      if (path.endsWith('/snapshots')) return { body: { computedCents: 41238015, differenceCents: input.balanceCents - 41238015 } satisfies SnapshotResult }
      if (path === '/advice') return { body: Object.assign(advice, { ai: { ...advice.ai, state: input.enabled ? 'on' : 'off' } }) }
      if (path === '/advice/analyze') return { body: Object.assign(advice, { ai: { ...advice.ai, analyzedAt: '2026-12-22T02:00:00Z' } }) }
      if (path === '/advice/dismiss') return { body: Object.assign(advice, { points: advice.points.filter(point => !input.ids.includes(point.ids[0])) }) }
      if (path.startsWith('/settings/mcp/changes/')) {
        const chosen = aiChanges.find(change => change.id === path.split('/')[4])!
        const undone = aiChanges.filter(change => !change.undoneAt && (change === chosen || input.run && change.run === chosen.run))
        for (const change of undone) Object.assign(change, { undoneAt: '2026-12-23T02:00:00Z', undoneBy: '本人' })
        for (const change of aiChanges) change.openInRun = aiChanges.filter(item => item.run === change.run && !item.undoneAt).length
        return { body: { undone: undone.map(change => change.id), left: [] } }
      }
      if (path.startsWith('/utilities/')) return { body: utilities }
      if (path === '/chat') return { body: { type: 'error', code: 'down' } }
      if (path === '/settings') { Object.assign(settings, input, input.people && { people: input.people.map((name: string, i: number) => ({ id: i + 1, name })) }); return { body: settings } }
      if (path.startsWith('/inbox/')) {
        const id = decodeURIComponent(path.slice(7))
        const index = queue.findIndex(row => row.id === id)
        if (index >= 0) queue.splice(index, 1)
      }
      if (path.endsWith('/password')) {
        const batch = currentBatches.find(batch => batch.id === path.split('/')[2])
        if (input.password !== 'sample' || !batch) return { status: 400, body: { message: '解压密码不正确' } }
        batch.status = 'completed'
        batch.completedAt = '2026-12-21T00:00:00Z'
        const index = queue.findIndex(item => item.batchId === batch.id)
        if (index >= 0) queue.splice(index, 1)
        return { body: batch }
      }
      if (path === '/imports/upload') return { body: currentBatches[1] }
      return ok
    }
    if (path === '/setup') return { body: { needed: scenario === 'setup' } }
    if (expired) return { status: 401, body: { message: '请登录' } }
    if (scenario === 'error' && !path.startsWith('/imports')) return { status: 503, body: { message: '示例服务暂不可用' } }
    if (path === '/loans/new') return { body: { available: true, accounts: [], payments: [] } }
    if (path === '/session') return { body: { role: 'owner' } }
    if (path === '/settings/books') return { body: { ...booksCheck, source: figures } }
    if (path === '/settings/family') return { body: { active: false } }
    if (path === '/settings/password') return { body: { changeable: true } }
    if (path === '/settings/mailbox') return { body: mailbox }
    if (path === '/overview') {
      const body = structuredClone(overview)
      body.month = month
      body.savings.target = settings.savingsTarget
      body.inboxCount = queue.length === inbox.length ? overview.inboxCount : queue.length
      body.period = (url.searchParams.get('period') ?? 'month') as Period
      if (body.period === 'quarter') body.from = '2026-10-01'
      if (body.period === 'year') body.from = '2026-01-01'
      if (edge) {
        body.netWorth.total = { cents: 1284560000, partial: true, reasons: ['unresolved_rows', 'foreign_liability'] }
        body.expense.value = { ...body.expense.value, partial: true, reasons: ['foreign_unbilled'] }
        body.netWorth.series = [{ month, value: body.netWorth.total }]
        body.investmentReturn.value = { cents: null, partial: true, reasons: ['missing_price'] }
        body.upcoming[1]!.cnyCents = null
        body.upcoming[1]!.approximate = false
        body.recent = [edgeTransaction(), ...body.recent.slice(0, 1)]
      }
      if (empty) {
        body.netWorth.series = []
        body.income.series = []
        body.expense.series = []
        body.recent = []
        body.upcoming = []
        body.allocation = []
        body.accountGroups = []
        body.pace = { current: [], previous: [], highlight: null }
      }
      return { body }
    }
    if (path === '/accounts') return { body: empty ? { ...overviewOf(), groups: [] } : overviewOf(url.searchParams.get('person') ?? undefined) }
    if (path.startsWith('/accounts/')) {
      const account = accounts.find(item => item.id === decodeURIComponent(path.slice(10)))
      if (!account) return { status: 404, body: { message: '账户不存在' } }
      const values = [346000, 353000, 356900, 364000, 367000, 380000, 390000, 400000, 403000, 412380.15]
      return { body: {
        account, month, inflow: { cents: 3860000, partial: false, reasons: [] },
        outflow: { cents: -1820000, partial: false, reasons: [] }, change: { cents: 2040000, partial: false, reasons: [] },
        series: values.map((value, i) => ({ month: `2026-${String(i + 2).padStart(2, '0')}`,
          value: { cents: Math.round(value * 100), partial: false, reasons: [] } })),
        entries: transactions.slice(5).concat(transactions[2]!).sort((a, b) => b.effectiveAt.localeCompare(a.effectiveAt)), entryCount: 14,
      } satisfies AccountDetail }
    }
    if (path === '/categories') return { body: categoryNodes }
    if (path === '/categories/summary') {
      const kind = (url.searchParams.get('kind') ?? 'expense') as CategoryKind
      const body: CategorySummary = { ...categorySummary, month, kind }
      if (empty) body.categories = []
      else if (kind !== 'expense') {
        const node = categoryNodes.find(item => item.kind === kind)!
        body.categories = [{ id: node.id, name: node.name, cents: 3860000, share: 1, changeRate: null }]
        body.total = overview.income
        body.largest = null
        body.fastestGrowing = null
        body.fixed = { cents: 0, share: null, names: [] }
      }
      return { body }
    }
    if (path.startsWith('/categories/')) {
      const id = decodeURIComponent(path.slice(12))
      if (id === 'c0') return { body: { ...categoryDetail, month } }
      const node = categoryNodes.find(item => item.id === id)
      if (!node) return { status: 404, body: { message: '分类不存在' } }
      const cents = categorySummary.categories.find(item => item.id === id)?.cents ?? 3860000
      return { body: { ...categoryDetail, name: node.name, id, month, cents, children: [], rules: [], months: [{ month, cents }] } }
    }
    if (path === '/investments') {
      const body = structuredClone(investments)
      body.month = month
      if (empty) Object.assign(body, { funds: [], stocks: [], allocation: [] })
      if (edge) {
        body.marketValue.value = { cents: 42680000, partial: true, reasons: ['missing_price'] }
        body.stocks[1]!.marketValue = { cents: null, partial: true, reasons: ['missing_price'] }
        body.stocks[1]!.priceDate = null
        body.stocks[1]!.holdingReturn = body.stocks[1]!.realizedReturn = { cents: null, partial: true, reasons: ['missing_price'] }
        body.stocks[1]!.holdingReturnRate = null
        body.funds[0]!.priceIssue = { date: '2026-11-30', reason: 'unclear_currency' }
      }
      return { body }
    }
    if (/^\/holdings\/[^/]+\/trades$/.test(path)) return { body: [
      { id: 'initial', type: 'opening', date: '2026-01-01', shares: '100', amountCents: 189000, feeCents: 0, automatic: false },
      { id: 'extra', type: 'buy', date: '2026-10-25', shares: '100', amountCents: 197000, feeCents: 100, automatic: false },
    ] }
    if (path.startsWith('/hidden-transactions/')) {
      const row = transactions.find(row => row.id === decodeURIComponent(path.split('/')[2]))
      if (!row) return { status: 404, body: { message: '流水不存在' } }
      return { body: { along: 0, merchant: row.counterparty || null, automatic: false,
        others: transactions.filter(other => other !== row && other.counterparty === row.counterparty && !hiddenRows.has(other.id)).length } satisfies TransactionHiding }
    }
    if (path === '/transactions' || path === '/hidden-transactions') {
      const q = url.searchParams.get('q')?.toLowerCase()
      const category = url.searchParams.get('category')
      const account = url.searchParams.get('account')
      const person = accounts.find(item => String(item.personId) === url.searchParams.get('person'))?.person
      const copies = new Set(transactions.flatMap(row => row.mergedCopies.map(copy => copy.id)))
      const matching = (edge ? [edgeTransaction(), ...transactions] : empty ? [] : transactions).filter(row =>
        !copies.has(row.id) && hiddenRows.has(row.id) === (path === '/hidden-transactions') && (!category || (row.categoryId ?? 'none') === category)
        && (!url.searchParams.has('id') || row.id === url.searchParams.get('id')) && (!q || `${row.counterparty} ${row.description}`.toLowerCase().includes(q))
        && (!account || row.postings.some(posting => posting.accountId === account))
        && (!person || row.postings.some(posting => posting.account.person === person)))
      return { body: { page: 1, pageSize: 100, total: matching.length,
        accounts: accounts.map(({ id, name, person, group, mode }) => ({ id, name, person, kind: group, mode })), people: overviewOf().people, entries: matching } satisfies TransactionsPage }
    }
    if (/^\/transactions\/[^/]+\/merge-candidates$/.test(path)) {
      const current = transactions.find(row => row.id === path.split('/')[2])
      return { body: transactions.filter(row => row.id !== current?.id && !current?.mergedCopies.some(copy => copy.id === row.id)).slice(0, 2) }
    }
    if (path === '/imports') return { body: empty ? [] : currentBatches }
    if (isReplacement.test(path)) return { body: replacement }
    if (path === '/imports/daily') return { body: empty ? { ...dailyImports, total: 0, failed: 0, batches: [] } : dailyImports }
    if (path === '/inbox') return { body: empty ? [] : queue }
    if (path === '/rules') return { body: rules }
    if (path === '/settings') return { body: settings }
    if (path === '/settings/mcp') return { body: { tokens: empty ? [] : mcpTokens, maxTokens: 10 } satisfies McpAccess }
    if (path === '/settings/mcp/changes') return { body: { total: empty ? 0 : aiChanges.length, page: 1, pageSize: 20, changes: empty ? [] : aiChanges } satisfies AiChanges }
    if (path === '/advice') return { body: empty ? { ...advice, points: [], gaps: [], distribution: [], months: [] } : advice }
    if (path === '/utilities') return { body: utilities }
    if (path === '/recurring') return { body: [] }
    return { body: { message: '此示例请求未实现' }, status: 404 }
  }
}

function edgeTransaction() {
  const row = structuredClone(rows[0]!)
  row.id = 'edge'
  row.counterparty = '跨城市国际在线服务与数字内容订阅有限公司超级长示例商户名称'.repeat(4)
  row.postings[0]!.amountCents = -1234567899
  row.amountCents = 1234567899
  row.originalCurrency = 'USD'
  row.originalAmountCents = 2000
  return row
}
