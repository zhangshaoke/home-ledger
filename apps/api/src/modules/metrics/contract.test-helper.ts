import type {
  Account, AccountDetail, AccountsOverview, AccountSummary, Amount, CategoryDetail, CategoryNode, CategorySummary,
  InboxItem, LoanNote, Overview, PaymentFlow, Person, Rule, Settings, SnapshotResult, TransactionsPage, TransactionView,
} from '@ledger/shared'

type Check<T> = (value: unknown) => T
function shape<T>(fields: { [K in keyof T]: Check<T[K]> }): Check<T> {
  return value => {
    expect(typeof value).toBe('object')
    expect(value).not.toBeNull()
    expect(Array.isArray(value)).toBe(false)
    expect(Object.keys(value as object).sort()).toEqual(Object.keys(fields).sort())
    for (const key of Object.keys(fields) as (keyof T)[]) fields[key]((value as T)[key])
    return value as T
  }
}
export function list<T>(check: Check<T>): Check<T[]> {
  return value => {
    expect(Array.isArray(value)).toBe(true)
    return (value as unknown[]).map(check)
  }
}
const nullable = <T>(check: Check<T>): Check<T | null> => value => value === null ? null : check(value)
const oneOf = <T extends string | boolean | number>(...options: T[]): Check<T> => value => {
  expect(options).toContain(value)
  return value as T
}
const str: Check<string> = value => { expect(typeof value).toBe('string'); return value as string }
const num: Check<number> = value => { expect(Number.isFinite(value)).toBe(true); return value as number }
const int: Check<number> = value => { expect(Number.isSafeInteger(value)).toBe(true); return value as number }
const bool = oneOf(true, false)
const rate = nullable(num)
const maybeCents = nullable(int)
const text = nullable(str)
const amount = shape<Amount>({
  cents: maybeCents, partial: bool, reasons: list(oneOf('unresolved_rows', 'unmatched_candidates', 'unverified_account',
    'missing_price', 'foreign_liability', 'foreign_unbilled', 'investments_missing', 'unlinked_trade', 'open_entry', 'loan_not_counted')),
})
const point = shape<{ month: string; value: Amount }>({ month: str, value: amount })
const kpi = { value: amount, changeRate: rate, series: list(point) }
const channel = oneOf('wechat', 'alipay', 'cmb_credit', 'manual')
const account = shape<Account>({ id: str, name: str, kind: str, mode: str })
const row = shape<Omit<TransactionView, 'flow'>>({
  id: str, effectiveAt: str, kind: str, state: str, reason: text, counterparty: str, description: str,
  category: text, amountCents: int, currency: str,
  postings: list(shape({ accountId: str, account, amountCents: int, currency: str, effectiveAt: str })),
  categoryId: text, categoryName: text, parentCategoryName: text,
  categorySource: nullable(oneOf('user', 'rule', 'provider', 'merchant', 'keyword', 'ai')), categoryConfirmed: bool, categoryGuessed: bool, note: text, card: text, method: text, channel,
  originalCurrency: text, originalAmountCents: maybeCents,
  mergedCopies: list(shape({ id: str, channel, counterparty: str, effectiveAt: str, amountCents: int })),
})
const transaction: Check<TransactionView> = value => {
  const { flow, ...rest } = value as TransactionView
  return { ...row(rest), ...(flow !== undefined && { flow: shape<PaymentFlow>({ from: list(str), to: list(str) })(flow) }) }
}
const group = oneOf('bank', 'platform', 'credit', 'loan', 'invest')
const loan = nullable(shape<LoanNote>({ cents: int, date: str, estimated: bool, waiting: bool, home: bool }))
const plainSummary = shape<Omit<AccountSummary, 'loan'>>({
  id: str, name: str, personId: oneOf(1, 2), group, institution: text, last4: text, mode: oneOf('auto', 'semi', 'manual'),
  currency: str, balance: amount, updatedAt: text, repaymentDay: maybeCents, toVerify: bool, balanceSince: text,
})
const accountSummary: Check<AccountSummary> = value => {
  const { loan: note, ...rest } = value as AccountSummary
  return { ...plainSummary(rest), ...(note !== undefined && { loan: loan(note)! }) }
}
const kind = oneOf('expense', 'income', 'transfer')
function node(value: unknown): CategoryNode {
  return shape<CategoryNode>({ id: str, name: str, kind, fixed: bool, children: list(node) })(value)
}
const rule = shape<Rule>({
  id: str, field: oneOf('counterparty', 'description', 'channel', 'currency'), op: oneOf('contains', 'equals', 'regex'),
  value: str, categoryId: str, priority: int, categoryName: str, createdFrom: oneOf('manual', 'learned'), monthHits: int,
})
const pacePoint = shape<{ day: number; cents: number }>({ day: int, cents: int })

export const contract = {
  accounts: shape<AccountsOverview>({
    loan, assets: shape(kpi), liabilities: shape(kpi), netWorth: shape({ ...kpi, change: amount, accountsCents: maybeCents, onTheWayCents: int, unfilledCents: int }),
    toVerify: shape({ count: int, names: list(str), dueDate: str }),
    groups: list(shape({ group, name: str, total: amount, accounts: list(accountSummary) })),
  }),
  accountSummary,
  accountDetail: shape<AccountDetail>({
    account: accountSummary, month: str, inflow: amount, outflow: amount, change: amount,
    series: list(point), entries: list(transaction), entryCount: int,
  }),
  snapshot: shape<SnapshotResult>({ computedCents: maybeCents, differenceCents: maybeCents }),
  node,
  categorySummary: shape<CategorySummary>({
    month: str, kind, total: shape(kpi), count: int, dailyAverageCents: maybeCents,
    largest: nullable(shape({ id: str, name: str, cents: int, share: num, detail: text })),
    fastestGrowing: nullable(shape({ id: str, name: str, cents: int, increaseCents: int, changeRate: num })),
    fixed: shape({ cents: int, share: rate, names: list(str) }),
    categories: list(shape({ id: str, name: str, cents: int, share: rate, changeRate: rate })),
    uncategorized: shape({ count: int, cents: int }),
  }),
  categoryDetail: shape<CategoryDetail>({
    id: str, name: str, month: str, cents: int, share: rate, changeCents: int,
    sixMonthAverageCents: maybeCents, yearProjectionCents: maybeCents, months: list(shape({ month: str, cents: int })),
    children: list(shape({ id: str, name: str, cents: int, previousCents: int, count: int })), rules: list(rule),
  }),
  transactions: shape<TransactionsPage>({ page: int, pageSize: int, total: int, accounts: list(account), entries: list(transaction) }),
  transaction,
  rule,
  settings: shape<Settings>({ savingsTarget: num, aiEnabled: bool, chatEnabled: bool, aiConfigured: bool, aiKeySource: nullable(oneOf('saved', 'env')),
    people: value => list(shape<Person>({ id: oneOf(1, 2), name: str }))(value) as Settings['people'], province: text, petrolProvince: text }),
  overview: shape<Overview>({
    period: oneOf('month', 'quarter', 'year'), month: str, from: str, to: str, lastImportAt: text, inboxCount: int,
    netWorth: shape({
      total: amount, change: amount, changeRate: rate, yearChange: amount, loan, assets: amount, liabilities: amount,
      cash: amount, investments: amount, series: list(point), bridge: shape({
        opening: amount, income: amount, expense: amount, investmentReturn: amount, adjustments: amount, unrecorded: amount, named: list(shape({ key: oneOf('timing', 'unknown_account', 'by_hand', 'not_yet', 'loan_repaid', 'loan_start', 'loan_open', 'open'), value: amount })), unexplained: amount, closing: amount,
      }),
    }),
    income: shape({ ...kpi, reimbursementCents: int }), expense: shape({ ...kpi, count: int, dailyAverageCents: maybeCents, repaid: nullable(shape({ cents: maybeCents, estimated: bool })) }),
    surplus: shape({ ...kpi, yearToDate: amount }), investmentReturn: shape({ ...kpi, marketValue: amount }),
    allocation: list(shape({ key: str, name: str, cents: int, rate, changeRate: rate })),
    savings: shape({ rate, target: num, aboveTargetCents: maybeCents, averageRate: rate, monthsMet: int, series: list(shape({ month: str, rate })) }),
    pace: shape({ current: list(pacePoint), previous: list(pacePoint), highlight: nullable(shape({ day: int, name: str, cents: int })) }),
    upcoming: list(shape({
      id: str, date: str, title: str, detail: str, kind: oneOf('repayment', 'recurring', 'reminder', 'expected'),
      cnyCents: maybeCents, approximate: bool, originalCurrency: text, originalCents: maybeCents,
    })),
    accountGroups: list(shape({ group, name: str, detail: str, total: amount, share: rate, accountCount: int, missingBalances: list(str) })), accountCount: int,
    recent: list(transaction), transactionCount: int,
  }),
  inboxItem: shape<InboxItem>({
    id: str, type: oneOf('password', 'match', 'unresolved', 'uncategorized', 'balance_gap', 'foreign_liability', 'mail_manual', 'trade_link', 'top_up'),
    title: str, detail: str, month: text, createdAt: str, transactions: list(transaction), batchId: text, accountId: text,
    actions: list(shape({ id: str, label: str, input: oneOf('none', 'category', 'transaction', 'account', 'cny_amount', 'text'), suggestion: text })),
  }),
  ok: shape<{ ok: true }>({ ok: oneOf(true) }),
}
