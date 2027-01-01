import type {
  Advice, AiChanges, AiProgress, AiUndoResult, ChatEvent, ChatMessage, AccountDetail, AccountInput, AccountSummary, AccountsOverview, BooksCheck, FamilyLogin, FigureSource, Role, CategoryDetail, CategoryKind, CategoryNode, CategorySummary,
  HoldingInput, HoldingView, LoanInput, LoanPaymentInput, LoanPreview, LoanPrincipalInput, LoanProposal, LoanRateInput, LoanView, DailyImports, ImportBatch, InboxActionInput, InboxItem, MailboxInput, MailboxSettings, McpAccess, McpToken, Overview, OwnerLogin, Setup, Period, Recurring, RecurringInput, Replacement,
  HideInput, Rule, RuleInput, Settings, SettingsPatch, SnapshotInput, SnapshotResult, Trade, TradeInput, TransactionHiding, TransactionPatch,
  TransactionsPage, TransactionView, Utilities, UtilityBillsInput, UtilityReadingInput, UtilityTariffInput, VisibleInvestments,
} from '@ledger/shared'

export class ApiError extends Error {
  constructor(public readonly status: number, message: string) {
    super(message)
  }
}

export const message = (error: unknown) => error instanceof Error ? error.message : '请求失败，请重试'

async function send(path: string, init?: RequestInit) {
  const response = await fetch(`/api${path}`, { cache: 'no-store', ...init })
  if (!response.ok) {
    const body = await response.json().catch(() => null)
    const error = new ApiError(response.status, Array.isArray(body?.message)
      ? body.message.join('；') : body?.message ?? '请求失败，请重试')
    if (response.status === 401 && path !== '/login') window.dispatchEvent(new Event('ledger:session-expired'))
    throw error
  }
  return response
}
async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const content = await (await send(path, init)).text()
  return content ? JSON.parse(content) as T : undefined as T
}

const json = (body: object, method = 'POST'): RequestInit => ({
  method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
})
/** Reads the answer while it is written. */
export async function ask(messages: ChatMessage[], signal: AbortSignal, onEvent: (event: ChatEvent) => void) {
  const reader = (await send('/chat', { ...json({ messages }), signal })).body!.getReader()
  const decoder = new TextDecoder()
  let buffered = ''
  for (;;) {
    const { done, value } = await reader.read()
    if (done) return
    buffered += decoder.decode(value, { stream: true })
    const lines = buffered.split('\n')
    buffered = lines.pop()!
    for (const line of lines) onEvent(JSON.parse(line) as ChatEvent)
  }
}
const id = encodeURIComponent
const deleteMethod = { method: 'DELETE' }

export const api = {
  setup: () => request<Setup>('/setup'),
  choosePassword: (password: string, province: string) => request<{ ok: true }>('/setup', json({ password, province: province || null })),
  login: (password: string) => request<{ ok: true }>('/login', json({ password })),
  logout: () => request<{ ok: true }>('/logout', { method: 'POST' }),
  session: () => request<{ role: Role }>('/session'),
  imports: (page: number) => request<ImportBatch[]>(`/imports?page=${page}`),
  dailyImports: () => request<DailyImports>('/imports/daily'),
  upload: (file: File) => {
    const body = new FormData()
    body.set('file', file)
    return request<ImportBatch>('/imports/upload', { method: 'POST', body })
  },
  password: (key: string, password: string) => request<ImportBatch>(`/imports/${id(key)}/password`, json({ password })),
  replacement: (key: string, hash: string) => request<Replacement>(`/imports/${id(key)}/replacement/${id(hash)}`),
  replaceFormat: (key: string, hash: string, plan: string) => request<ImportBatch>(`/imports/${id(key)}/replacement/${id(hash)}`, json({ plan })),
  transactions: (filters: URLSearchParams) => request<TransactionsPage>(`/transactions?${filters}`),
  patchTransaction: (key: string, input: TransactionPatch) => request<TransactionView>(`/transactions/${id(key)}`, json(input, 'PATCH')),
  merge: (key: string, otherId: string) => request<TransactionView>(`/transactions/${id(key)}/merge`, json({ otherId })),
  mergeCandidates: (key: string) => request<TransactionView[]>(`/transactions/${id(key)}/merge-candidates`),
  unmerge: (key: string, otherId: string) => request<TransactionView>(`/transactions/${id(key)}/unmerge`, json({ otherId })),
  hiddenTransactions: (filters: URLSearchParams) => request<TransactionsPage>(`/hidden-transactions?${filters}`),
  hiding: (key: string) => request<TransactionHiding>(`/hidden-transactions/${id(key)}`),
  hide: (key: string, input: HideInput) => request<{ ok: true }>(`/hidden-transactions/${id(key)}`, json(input)),
  overview: (period: Period, month: string) => request<Overview>(`/overview?period=${period}&month=${month}`),
  accounts: (month?: string, person = '') => request<AccountsOverview>(month ? `/accounts?month=${id(month)}${person && `&person=${id(person)}`}` : '/accounts'),
  account: (key: string, month: string) => request<AccountDetail>(`/accounts/${id(key)}?month=${month}`),
  saveAccount: (input: AccountInput, key?: string) => key
    ? request<AccountSummary>(`/accounts/${id(key)}`, json(input, 'PATCH')) : request<AccountSummary>('/accounts', json(input)),
  snapshot: (key: string, input: SnapshotInput) => request<SnapshotResult>(`/accounts/${id(key)}/snapshots`, json(input)),
  loanProposal: () => request<LoanProposal>('/loans/new'),
  previewLoan: (input: LoanInput) => request<LoanPreview>('/loans/preview', json(input)),
  addLoan: (input: LoanInput) => request<{ id: string }>('/loans', json(input)),
  loan: (key: string) => request<LoanView>(`/loans/${id(key)}`),
  previewLoanRemoval: (key: string) => request<LoanPreview>(`/loans/${id(key)}/removal`),
  removeLoan: (key: string) => request<{ ok: true }>(`/loans/${id(key)}`, deleteMethod),
  setLoanRate: (key: string, input: LoanRateInput) => request<LoanView>(`/loans/${id(key)}/rate`, json(input)),
  previewLoanPrincipal: (key: string, principal: string, input: LoanPrincipalInput | null) => input
    ? request<LoanPreview>(`/loans/${id(key)}/principals/${id(principal)}/preview`, json(input)) : request<LoanPreview>(`/loans/${id(key)}/principals/${id(principal)}/removal`),
  setLoanPrincipal: (key: string, principal: string, input: LoanPrincipalInput) => request<LoanView>(`/loans/${id(key)}/principals/${id(principal)}`, json(input, 'PUT')),
  removeLoanPrincipal: (key: string, principal: string) => request<LoanView>(`/loans/${id(key)}/principals/${id(principal)}`, deleteMethod),
  addLoanPayment: (key: string, input: LoanPaymentInput) => request<LoanView>(`/loans/${id(key)}/payments`, json(input)),
  removeLoanPayment: (key: string, payment: string) => request<LoanView>(`/loans/${id(key)}/payments/${id(payment)}`, deleteMethod),
  categories: () => request<CategoryNode[]>('/categories'),
  categorySummary: (month: string, kind: CategoryKind) => request<CategorySummary>(`/categories/summary?month=${month}&kind=${kind}`),
  category: (key: string, month: string) => request<CategoryDetail>(`/categories/${id(key)}?month=${month}`),
  rules: () => request<Rule[]>('/rules'),
  saveRule: (input: RuleInput, key?: string) => key
    ? request<Rule>(`/rules/${id(key)}`, json(input, 'PATCH')) : request<Rule>('/rules', json(input)),
  deleteRule: (key: string) => request<{ ok: true }>(`/rules/${id(key)}`, deleteMethod),
  settings: () => request<Settings>('/settings'),
  aiProgress: () => request<AiProgress>('/settings/ai-progress'),
  booksCheck: () => request<BooksCheck>('/settings/books'),
  chooseFigures: (source: FigureSource) => request<BooksCheck>('/settings/books', json({ source }, 'PUT')),
  exportBooks: async () => {
    const response = await send('/export')
    return { name: /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'home-ledger.beancount', content: await response.blob() }
  },
  setDeepSeekKey: (key: string) => request<Settings>('/settings/deepseek-key', json({ key }, 'PUT')),
  deleteDeepSeekKey: () => request<Settings>('/settings/deepseek-key', deleteMethod),
  ownerLogin: () => request<OwnerLogin>('/settings/password'),
  changePassword: (oldPassword: string, password: string) => request<{ ok: true }>('/settings/password', json({ oldPassword, password }, 'PUT')),
  familyLogin: () => request<FamilyLogin>('/settings/family'),
  setFamilyPassword: (password: string) => request<FamilyLogin>('/settings/family', json({ password }, 'PUT')),
  removeFamilyPassword: () => request<FamilyLogin>('/settings/family', deleteMethod),
  mailbox: () => request<MailboxSettings>('/settings/mailbox'),
  testMailbox: (input: MailboxInput) => request<{ ok: true }>('/settings/mailbox/test', json(input)),
  saveMailbox: (input: MailboxInput) => request<MailboxSettings>('/settings/mailbox', json(input, 'PUT')),
  removeMailbox: () => request<MailboxSettings>('/settings/mailbox', deleteMethod),
  collectMailbox: () => request<MailboxSettings>('/settings/mailbox/collect', { method: 'POST' }),
  mcpAccess: () => request<McpAccess>('/settings/mcp'),
  createMcpToken: (name: string, scope: 'read' | 'write') => request<McpToken>('/settings/mcp', json({ name, scope })),
  aiChanges: (page: number) => request<AiChanges>(`/settings/mcp/changes?page=${page}`),
  undoAiChange: (key: string, run: boolean) => request<AiUndoResult>(`/settings/mcp/changes/${id(key)}/undo`, json({ run })),
  revokeMcpToken: (key: string) => request<{ ok: true }>(`/settings/mcp/${id(key)}`, deleteMethod),
  saveSettings: (input: SettingsPatch) => request<Settings>('/settings', json(input, 'PATCH')),
  investments: (month: string) => request<VisibleInvestments>(`/investments?month=${month}`),
  holding: (input: HoldingInput) => request<HoldingView>('/holdings', json(input)),
  shares: (key: string, input: { shares: string; date: string }) => request<HoldingView>(`/holdings/${id(key)}`, json(input, 'PUT')),
  trades: (key: string) => request<Trade[]>(`/holdings/${id(key)}/trades`),
  trade: (key: string, input: TradeInput) => request<Trade>(`/holdings/${id(key)}/trades`, json(input)),
  deleteTrade: (key: string) => request<{ ok: true }>(`/trades/${id(key)}`, deleteMethod),
  inbox: () => request<InboxItem[]>('/inbox'),
  inboxAction: (key: string, input: InboxActionInput) => request<{ ok: true }>(`/inbox/${id(key)}`, json(input)),
  advice: () => request<Advice>('/advice'),
  enableAdvice: (enabled: boolean) => request<Advice>('/advice', json({ enabled }, 'PATCH')),
  analyzeAdvice: () => request<Advice>('/advice/analyze', json({})),
  dismissAdvice: (ids: string[]) => request<Advice>('/advice/dismiss', json({ ids })),
  utilities: () => request<Utilities>('/utilities'),
  saveBills: (input: UtilityBillsInput) => request<Utilities>('/utilities/bills', json(input, 'PUT')),
  addReading: (input: UtilityReadingInput) => request<Utilities>('/utilities/readings', json(input)),
  deleteReading: (key: string) => request<Utilities>(`/utilities/readings/${id(key)}`, deleteMethod),
  saveTariff: (input: UtilityTariffInput, key?: string) => key
    ? request<Utilities>(`/utilities/tariffs/${id(key)}`, json(input, 'PATCH')) : request<Utilities>('/utilities/tariffs', json(input)),
  deleteTariff: (key: string) => request<Utilities>(`/utilities/tariffs/${id(key)}`, deleteMethod),
  recurring: () => request<Recurring[]>('/recurring'),
  saveRecurring: (input: RecurringInput, key?: string) => key
    ? request<Recurring>(`/recurring/${id(key)}`, json(input, 'PATCH')) : request<Recurring>('/recurring', json(input)),
  deleteRecurring: (key: string) => request<{ ok: true }>(`/recurring/${id(key)}`, deleteMethod),
}
