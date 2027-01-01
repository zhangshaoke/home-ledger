// What the API answers and the page reads.
import type { Account, LedgerEntry } from './index'

export type Period = 'month' | 'quarter' | 'year'

/** cents is null when nothing can be computed. partial means some input is missing or unresolved. */
export interface Amount {
  cents: number | null
  partial: boolean
  reasons: PartialReason[]
}
export type PartialReason =
  | 'unresolved_rows' | 'unmatched_candidates' | 'unverified_account'
  | 'missing_price' | 'foreign_liability' | 'foreign_unbilled' | 'investments_missing' | 'unlinked_trade' | 'open_entry'
  /** before the first typed principal of a loan */
  | 'loan_not_counted'

/**
 * timing: a payment whose two dates lie in two periods. unknown_account: its own account is unknown.
 * by_hand: rows of an account that only shows what the owner enters. not_yet: a transfer of a later day. open: what an entry lacks.
 * loan_repaid: what a debt fell, without payments marked as principal. loan_start: the debt on the day the books begin to know it.
 * loan_open: what no payment in the books explains yet. It comes back with a minus sign.
 */
export type BridgePart = 'timing' | 'unknown_account' | 'by_hand' | 'not_yet' | 'loan_repaid' | 'loan_start' | 'loan_open' | 'open'

/** month is YYYY-MM, date is YYYY-MM-DD, both in Asia/Shanghai. Rates are fractions: 0.63 is 63%. */
export interface MonthPoint { month: string; value: Amount }
export interface Kpi { value: Amount; changeRate: number | null; series: MonthPoint[] }

export interface TransactionView extends LedgerEntry {
  categoryId: string | null
  categoryName: string | null
  parentCategoryName: string | null
  /** merchant: from other rows of the same merchant. keyword: the name says what it is. */
  categorySource: 'user' | 'rule' | 'provider' | 'merchant' | 'keyword' | 'ai' | null
  /** true when a category is applied, including every AI classification */
  categoryConfirmed: boolean
  /** true when the AI was not sure about the applied category */
  categoryGuessed: boolean
  note: string | null
  /** last four digits of the card that paid, when the name of the account does not show them */
  card: string | null
  /** wallet or device the card mail names beside the merchant, such as 京东支付 or Apple Pay */
  method: string | null
  channel: Channel
  originalCurrency: string | null
  originalAmountCents: number | null
  /** copies from other sources merged into this event. Copies never appear as their own rows. */
  mergedCopies: { id: string; channel: Channel; counterparty: string; effectiveAt: string; amountCents: number }[]
  /** what the file of a shop says about this payment. Missing if no shop has it. */
  order?: { shop: string; seller: string; goods: string; number: string | null }
  /** only in the list of payments, and only while the figures come from the journal. Missing when nothing moved. */
  flow?: PaymentFlow
}
/** Names of accounts and categories, and words such as 在途 and 账本以外. */
export interface PaymentFlow { from: string[]; to: string[] }
export type Channel = 'wechat' | 'alipay' | `${string}_credit` | `${string}_debit` | `${string}_shop` | 'manual'
/** One of the two people of the books. Not a login: both see the same page. */
export type PersonId = 1 | 2
export interface Person { id: PersonId; name: string }
/** GET /api/transactions?page=&pageSize=&month=&account=&person=&category=&q=&id= . person: an account of 1 or 2 paid or received. category=none means uncategorized, category=guessed means the AI was not sure. */
export interface TransactionsPage {
  page: number
  pageSize: number
  total: number
  accounts: Account[]
  /** missing while every account belongs to one person */
  people?: Person[]
  entries: TransactionView[]
}
/** POST /api/transactions/:id/merge and /unmerge. For unmerge, :id is the visible event and otherId one of mergedCopies. */
export interface MergeInput { otherId: string }
/** GET /api/hidden-transactions/:id . What hiding or showing this row means. */
export interface TransactionHiding {
  /** refunds and fees that are hidden and shown together with it */
  along: number
  /** null when the row does not name a merchant */
  merchant: string | null
  /** further visible rows of the merchant */
  others: number
  /** new rows of the merchant are hidden from the start */
  automatic: boolean
}
/** POST /api/hidden-transactions/:id . merchant also starts or ends the automatic hiding of the merchant. */
export interface HideInput { action: 'hide' | 'show'; merchant?: boolean }
export interface TransactionPatch {
  categoryId?: string | null
  note?: string | null
  saveAsRule?: RuleInput
}

/** Who is logged in. The family view only reads, and does not get the fields marked with "owner only". */
export type Role = 'owner' | 'family'
/** Whether the family has a password of its own. */
export interface FamilyLogin { active: boolean }
/** needed: nobody has chosen the owner's password yet. */
export interface Setup { needed: boolean }
/** changeable: false while LEDGER_PASSWORD_HASH sets the owner's password. */
export interface OwnerLogin { changeable: boolean }

export interface Overview {
  period: Period
  month: string
  from: string
  to: string
  /** owner only */
  lastImportAt?: string | null
  /** owner only */
  inboxCount?: number
  netWorth: {
    total: Amount
    change: Amount
    changeRate: number | null
    yearChange: Amount
    /** null: no loan is known at the end of the period */
    loan: LoanNote | null
    assets: Amount
    liabilities: Amount
    cash: Amount
    investments: Amount
    /** every month with data, oldest first. The page slices 3 months, 1 year or all. */
    series: MonthPoint[]
    bridge: {
      opening: Amount
      income: Amount
      expense: Amount
      investmentReturn: Amount
      adjustments: Amount
      /** transfers to and from accounts that are not in the books */
      unrecorded: Amount
      /** what moved net worth beside all of these, by its name. Empty while the figures come from the old sums. */
      named: { key: BridgePart; value: Amount }[]
      unexplained: Amount
      closing: Amount
    }
  }
  income: Kpi & { reimbursementCents: number }
  /** repaid: how much of it was principal of loans. null: nothing was paid */
  expense: Kpi & { count: number; dailyAverageCents: number | null; repaid: RepaidPart | null }
  surplus: Kpi & { yearToDate: Amount }
  investmentReturn: Kpi & { marketValue: Amount }
  /** top three expense categories, then other, then saved. rate is the share of income. */
  allocation: { key: string; name: string; cents: number; rate: number | null; changeRate: number | null }[]
  savings: {
    rate: number | null
    target: number
    aboveTargetCents: number | null
    averageRate: number | null
    monthsMet: number
    series: { month: string; rate: number | null }[]
  }
  pace: {
    current: { day: number; cents: number }[]
    previous: { day: number; cents: number }[]
    highlight: { day: number; name: string; cents: number } | null
  }
  upcoming: UpcomingItem[]
  accountGroups: {
    group: AccountGroupKey; name: string; detail: string; total: Amount; share: number | null; accountCount: number
    /** names of accounts that never had a real balance */
    missingBalances: string[]
  }[]
  accountCount: number
  recent: TransactionView[]
  transactionCount: number
}
/** What is left of the loans, as a positive number. date: when the owner typed the principal, the oldest of several. */
export interface LoanNote {
  cents: number
  date: string
  /** paid since then, so the rest is an estimate */
  estimated: boolean
  /** a payment is not in the books yet */
  waiting: boolean
  /** an account holds the value of a home */
  home: boolean
}
/** cents is null while only the next typed principal can tell. */
export interface RepaidPart { cents: number | null; estimated: boolean }
export interface UpcomingItem {
  id: string
  date: string
  title: string
  detail: string
  /** expected: a prepaid balance that likely runs out. It is no debt. */
  kind: 'repayment' | 'recurring' | 'reminder' | 'expected'
  /** negative for money out, null when no CNY amount is known */
  cnyCents: number | null
  approximate: boolean
  originalCurrency: string | null
  originalCents: number | null
}

export type AccountGroupKey = 'bank' | 'platform' | 'credit' | 'loan' | 'invest'
export type AccountMode = 'auto' | 'semi' | 'manual'
export interface AccountSummary {
  id: string
  name: string
  personId: PersonId
  /** the name of the person, once the accounts belong to two people */
  person?: string
  group: AccountGroupKey
  institution: string | null
  last4: string | null
  mode: AccountMode
  currency: string
  balance: Amount
  updatedAt: string | null
  /** day of month, credit cards only */
  repaymentDay: number | null
  /** owner only */
  toVerify?: boolean
  /** date of the first real balance. null: none yet, so `balance` only adds up imported rows. Always null for investments.
   * Earlier balances follow from it and the imported rows, except for manual and foreign currency accounts. */
  balanceSince: string | null
  /** only for a loan, from its first typed principal on */
  loan?: LoanNote
  /** funds still held at the end of the month, only for 支付宝基金 in GET /api/accounts */
  fundCount?: number
}
/** GET /api/accounts?month=&person= . With a person everything rests on that person's accounts, without money on its way, which is nobody's. */
export interface AccountsOverview {
  /** missing while every account belongs to one person */
  people?: Person[]
  /** null: no loan is known at the end of the month */
  loan: LoanNote | null
  assets: Kpi
  liabilities: Kpi
  /** value is accountsCents, the sum of the group totals, plus onTheWayCents plus unfilledCents,
   * the imported rows of accounts without a real balance. */
  netWorth: Kpi & { change: Amount; accountsCents: number | null; onTheWayCents: number; unfilledCents: number }
  /** owner only */
  toVerify?: { count: number; names: string[]; dueDate: string }
  groups: { group: AccountGroupKey; name: string; total: Amount; accounts: AccountSummary[] }[]
}
export interface AccountDetail {
  account: AccountSummary
  month: string
  inflow: Amount
  outflow: Amount
  change: Amount
  series: MonthPoint[]
  entries: TransactionView[]
  entryCount: number
}
export interface AccountInput {
  name: string
  group: AccountGroupKey
  institution?: string | null
  last4?: string | null
  mode: AccountMode
  currency?: string
  repaymentDay?: number | null
  personId?: PersonId
}
/** date is YYYY-MM-DD, meaning the end of that day, or YYYY-MM-DDTHH:mm in Asia/Shanghai */
/** date: YYYY-MM-DD is the end of that day. YYYY-MM-DDTHH:mm is that minute and replaces other balances of the day. */
export interface SnapshotInput { date: string; balanceCents: number }
export interface SnapshotResult { computedCents: number | null; differenceCents: number | null }

/** GET /api/loans/new . What the books know before a loan is set up. */
export interface LoanProposal {
  /** false while the figures come from the old sums, which know no loan */
  available: boolean
  /** kept by hand, so one of them can be this loan already */
  accounts: { id: string; name: string; cents: number | null; date: string | null }[]
  payments: LoanPayee[]
}
/** Payments to one payee, all of one amount or with one that falls by about fallCents every month. cents: the last one. day: the usual day of the month. */
export interface LoanPayee { payee: string; name: string; cents: number; count: number; last: string; day: number; fallCents: number | null }
/** POST /api/loans/preview and POST /api/loans */
export interface LoanInput {
  name: string
  /** an account that becomes the loan. Its typed balances stay. */
  accountId?: string | null
  /** what is left, at the end of the day. null: the last balance of accountId says it. */
  principalCents: number | null
  date: string | null
  /** percent a year, up to three places */
  rate: number | null
  /** falling: the payment falls a little every month. cents is one that the books know. */
  payments: { payee: string; cents: number; falling?: boolean }[]
}
/** Every figure that a loan changes. month is null for today. */
export interface LoanPreview { start: string; changes: { month: string | null; name: string; before: number | null; after: number | null }[] }
/** GET /api/loans/:id */
export interface LoanView extends LoanNote {
  id: string
  name: string
  converted: boolean
  rate: number | null
  /** falling: cents is the last payment */
  payees: { payee: string; cents: number; falling: boolean }[]
  /** since the first typed principal. null: only the next one can tell. */
  repaidCents: number | null
  interestCents: number | null
  /** what no payment explains yet */
  openCents: number
  /** newest first */
  principals: { id: string; date: string; cents: number; interestCents: number | null; correctionCents: number; state: 'first' | 'clear' | 'waiting' | 'question' }[]
  payments: LoanPaymentView[]
}
export interface LoanPaymentView {
  id: string; date: string; name: string; cents: number; repaidCents: number | null; interestCents: number | null
  kind: 'instalment' | 'principal' | 'outside' | 'refund'
}
/** POST /api/loans/:id/rate . from: the first day of the new rate. */
export interface LoanRateInput { rate: number; from: string }
/** POST /api/loans/:id/principals/:principal/preview , and PUT without the last part. What is left at the end of the day. */
export interface LoanPrincipalInput { date: string; cents: number }
/** POST /api/loans/:id/payments . Paid from outside the books. */
export interface LoanPaymentInput { date: string; cents: number }

export type CategoryKind = 'expense' | 'income' | 'transfer'
export interface CategoryNode { id: string; name: string; kind: CategoryKind; fixed: boolean; children: CategoryNode[] }
export interface CategorySummary {
  month: string
  kind: CategoryKind
  total: Kpi
  count: number
  dailyAverageCents: number | null
  largest: { id: string; name: string; cents: number; share: number; detail: string | null } | null
  fastestGrowing: { id: string; name: string; cents: number; increaseCents: number; changeRate: number } | null
  fixed: { cents: number; share: number | null; names: string[] }
  categories: { id: string; name: string; cents: number; share: number | null; changeRate: number | null }[]
  uncategorized: { count: number; cents: number }
}
export interface CategoryDetail {
  id: string
  name: string
  month: string
  cents: number
  share: number | null
  changeCents: number
  sixMonthAverageCents: number | null
  /** sixMonthAverageCents x 12 */
  yearProjectionCents: number | null
  months: { month: string; cents: number }[]
  children: { id: string; name: string; cents: number; previousCents: number; count: number }[]
  /** owner only */
  rules?: Rule[]
}
export interface RuleInput {
  field: 'counterparty' | 'description' | 'channel' | 'currency'
  op: 'contains' | 'equals' | 'regex'
  /** contains accepts several words separated by 、 */
  value: string
  categoryId: string
  priority?: number
}
export interface Rule extends Required<RuleInput> {
  id: string
  categoryName: string
  createdFrom: 'manual' | 'learned'
  monthHits: number
}

export type SecurityType = 'broad_index' | 'bond' | 'qdii' | 'mixed' | 'money' | 'stock'
export interface Investments {
  month: string
  fundInTransit: {
    /** purchases at cost whose fund is not in the public list */
    funds: number
    purchases: number
    /** purchases that get their shares when the fund's value is known */
    waiting: number
    /** funds the owner keeps by hand, for which nothing is created */
    kept: string[]
  }
  marketValue: Kpi & { fundCents: number | null; stockCents: number | null }
  monthReturn: { value: Amount; rate: number | null; fundCents: number | null; stockCents: number | null }
  /** value = holding + realized, and each of the two is the sum over all holdings */
  totalReturn: { value: Amount; rate: number | null; investedCents: number | null; holding: Amount; realized: Amount }
  priceDate: string | null
  nextUpdate: string
  allocation: { type: SecurityType; name: string; cents: number; share: number }[]
  equityShare: number | null
  bondShare: number | null
  funds: HoldingView[]
  stocks: HoldingView[]
}
export interface HoldingView {
  id: string
  code: string
  name: string
  type: SecurityType
  accountId: string
  accountName: string
  /** whose account it is, once the accounts belong to two people */
  accountPerson?: string
  /** decimal text, up to four places */
  shares: string
  price: string | null
  priceDate: string | null
  /** why the provider's price is not used, null or absent when there is no problem */
  priceIssue?: { date: string; reason: 'unclear_currency' } | null
  marketValue: Amount
  monthReturn: Amount
  /** the day from which monthReturn counts when nothing was held before the month, otherwise null */
  monthReturnFrom: string | null
  /** no price has arrived after that day, so there is no return to show yet */
  monthReturnWaiting: boolean
  /** what the shares still held cost, by moving average */
  cost: Amount
  /** market value minus cost */
  holdingReturn: Amount
  holdingReturnRate: number | null
  /** from sales and cash dividends since the holding was opened */
  realizedReturn: Amount
  /** some shares were computed from the statement and not confirmed by the owner */
  estimated: boolean
  /** shares from before the statement may be missing */
  mayMissShares: boolean
}
type OwnerOnly<T, K extends keyof T> = Omit<T, K> & Partial<Pick<T, K>>
/** A holding as the page gets it. The family view has no cost and no return since the purchase. */
export type VisibleHolding = OwnerOnly<HoldingView, 'cost' | 'holdingReturn' | 'holdingReturnRate' | 'realizedReturn'>
export type VisibleInvestments = Omit<OwnerOnly<Investments, 'totalReturn'>, 'funds' | 'stocks'> & { funds: VisibleHolding[]; stocks: VisibleHolding[] }
export interface HoldingInput {
  accountId: string
  code: string
  name: string
  type: SecurityType
  openingDate: string
  openingShares: string
  openingCostCents: number
}
export type TradeType = 'opening' | 'buy' | 'sell' | 'dividend' | 'reinvest' | 'adjustment'
export interface TradeInput {
  type: Exclude<TradeType, 'opening'>
  date: string
  /** signed only for adjustment, "0" for a cash dividend */
  shares: string
  amountCents: number
  feeCents: number
  /** the event's cash legs must equal the trade's net cash exactly, otherwise 400 */
  cashTransactionId?: string | null
}
export interface Trade extends Omit<TradeInput, 'type'> { id: string; type: TradeType; /** derived from a statement, cannot be deleted */ automatic: boolean }

export type InboxType =
  | 'password' | 'match' | 'unresolved' | 'uncategorized' | 'balance_gap' | 'foreign_liability'
  | 'mail_manual' | 'trade_link' | 'top_up' | 'login' | 'card' | 'open_entry' | 'loan_payment' | 'loan_check'
export interface InboxItem {
  /** always `${type}:${key}` */
  id: string
  type: InboxType
  title: string
  detail: string
  month: string | null
  createdAt: string
  transactions: TransactionView[]
  batchId: string | null
  accountId: string | null
  /** password items are resolved through POST /api/imports/:id/password instead */
  actions: InboxAction[]
}
export interface InboxAction {
  id: string
  label: string
  /** what the page must collect before sending the action */
  input: 'none' | 'category' | 'transaction' | 'account' | 'cny_amount' | 'text'
  /** prefilled value, for example the suggested category */
  suggestion: string | null
}
export interface InboxActionInput { action: string; value?: string }

export interface Recurring {
  id: string
  name: string
  accountId: string | null
  categoryId: string | null
  amountCents: number
  currency: string
  cycle: 'monthly' | 'yearly'
  nextDate: string
}
export type RecurringInput = Omit<Recurring, 'id'>

export type MeteredKind = 'electricity' | 'water' | 'gas' | 'phone'
export type UtilityKind = MeteredKind | 'fuel'
/** Prices in yuan per unit. upTo is the last unit of the tier in a calendar year, null for the last tier. */
export interface UtilityTier { upTo: number | null; price: number; peak: number | null; valley: number | null }
export interface UtilityTariffInput {
  kind: MeteredKind
  validFrom: string
  tiers: UtilityTier[]
  /** 峰谷 prices apply */
  timeOfUse: boolean
  /** the part of the use at night. null: learned from the bills, or half as long as there are none */
  valleyShare: number | null
  source: string | null
  sourceDate: string | null
}
export interface UtilityTariff extends UtilityTariffInput { id: string }
/** What the provider shows. balance: cents left at the end of date. meter: units on the meter. bill: cents and units from fromDate to date. */
export interface UtilityReadingInput {
  kind: MeteredKind
  type: 'balance' | 'meter' | 'bill'
  date: string
  fromDate: string | null
  cents: number | null
  units: number | null
}
/** Bills of whole calendar months. A month that is already there is replaced. */
export interface UtilityBillsInput { kind: MeteredKind; bills: { month: string; units: number | null; cents: number }[] }
export interface UtilityReading extends UtilityReadingInput { id: string }
export type UtilityCertainty = 'good' | 'fair' | 'rough'
/** Everything but last is worked out and already rounded to what can be known. */
export interface UtilityEstimate {
  kind: UtilityKind
  name: string
  unit: '度' | '立方米' | null
  prepaid: boolean
  /** the last payment the page may show, with the date of the earliest row of a split one */
  last: { date: string; cents: number } | null
  /** months: the complete months behind the average. Empty when it only rests on the days known so far. bills: how many of them are bills. */
  monthly: { cents: number; lowCents: number; highCents: number; months: string[]; bills: number; certainty: UtilityCertainty } | null
  /** oldest first. bill: the exact figures of the provider. open: days after the last known one are part of it. */
  months: { month: string; cents: number; units: number | null; open: boolean; bill: boolean }[]
  /** used up between the two days. due: by now, as far as one can tell. */
  runsOut: { from: string; to: string; due: boolean } | null
  /** when the next top-up or bill is likely, and how much it usually is */
  next: { date: string; cents: number } | null
  tier: {
    year: string; used: number; number: number; count: number
    /** where used comes from: bills of all closed months, the bill in which the tier changed, or payments */
    basis: 'bills' | 'derived' | 'estimated'
    /** yuan per unit, with 峰谷 the mean by the part of the use at night */
    price: number; peak: number | null; valley: number | null
    /** null in the last tier */
    left: number | null; nextPrice: number | null; nextMonth: string | null
    /** price again on January 1 */
    resetPrice: number
    /** use since January 1 that no payment shows and that was assumed */
    assumedDays: number
  } | null
  coming: { month: string; cents: number; lowCents: number; highCents: number; tier: number | null }[]
  /** the part of the use at night with 峰谷 prices, and whether bills show it */
  valley: { share: number; source: 'entered' | 'bills' | 'guess' } | null
  /** months whose bill does not fit the price table */
  misfits: string[]
  /** a price that follows from the bills, because none was entered */
  derivedPrice: number | null
  /** the newest figure of the provider that the estimate goes through. estimated: what stood there without it. */
  anchor: { type: UtilityReading['type']; date: string; estimated: number | null; actual: number; unit: 'cents' | 'units' } | null
  /** a month far above the same season of the year before */
  unusual: { month: string; cents: number; usualCents: number } | null
  /** petrol only: the fills of the last 12 months that the page may show */
  fills: { times: number; usualCents: number } | null
  /** From some days before the balance may run out, until the next top-up: when it was likely to, and the usual amount. over: that time has passed. */
  topUp: { from: string; to: string; cents: number; over: boolean } | null
  notes: string[]
  /** the one of the notes that changes how to read the figures */
  note: string | null
}
/** Of the whole province, in yuan per litre. change: to the price before. */
export interface PetrolPrice {
  province: string
  validFrom: string
  price92: number; price95: number
  change92: number | null; change95: number | null
  source: string
  fetchedOn: string
  /** The last fetch that worked is more than three days ago. */
  stale: boolean
}
export interface Utilities {
  utilities: UtilityEstimate[]
  /** per month, the sum of all cards. null while a card has no figure. */
  total: { cents: number; lowCents: number; highCents: number } | null
  /** names of the cards without a figure */
  missing: string[]
  tariffs: UtilityTariff[]
  readings: UtilityReading[]
  petrol: PetrolPrice | null
  /** no petrol price, because no province was chosen */
  needsProvince: boolean
}

/** journal: from double entry. sums: as in 1.0, until it is removed. */
export type FigureSource = 'journal' | 'sums'
/** Where the figures come from, and the last comparison of the two ways to calculate them. It holds counts, no amounts. */
export interface BooksCheck {
  source: FigureSource
  /** null: not compared yet */
  last: {
    checkedAt: string
    version: string
    /** the comparison itself broke off */
    failed: boolean
    figures: number
    /** how many figures of which kind differ, empty when all agree */
    differences: { name: string; count: number }[]
  } | null
}

export interface Settings {
  savingsTarget: number
  aiEnabled: boolean
  /** the owner read what a question sends to DeepSeek and agreed */
  chatEnabled: boolean
  aiConfigured: boolean
  aiKeySource: 'saved' | 'env' | null
  people: [Person, Person]
  /** where the household is, one of provinces */
  province: string | null
  /** LEDGER_PETROL_PROVINCE, which wins for the price of petrol. none: no price is fetched */
  petrolProvince: string | null
}
/** As the source of the petrol prices writes them. The API has the same list in modules/settings/province.ts. */
export const provinces = ['北京', '天津', '河北', '山西', '内蒙古', '辽宁', '吉林', '黑龙江', '上海', '江苏', '浙江', '安徽', '福建', '江西', '山东', '河南',
  '湖北', '湖南', '广东', '广西', '海南', '重庆', '四川', '贵州', '云南', '西藏', '陕西', '甘肃', '青海', '宁夏', '新疆']
export interface AiProgress {
  state: 'no_key' | 'off' | 'on'
  waitingMerchants: number
  /** merchants the AI has no idea about */
  reviewMerchants: number
  automaticRows: number
  /** automatic rows with an unsure answer */
  guessedRows: number
}
/** Access for the owner's AI tools through /mcp. */
export interface McpAccess {
  /** scope is missing when the tool may only look */
  tokens: { id: string; name: string; createdAt: string; lastUsedAt: string | null; scope?: 'write' }[]
  maxTokens: number
}
/** The only answer that contains the token. */
export interface McpToken { token: string }
/** One change an AI tool made. fields holds what a person would notice, before and after. */
export interface AiChange {
  id: string; createdAt: string; tokenName: string; run: string; reason: string; title: string
  fields: { name: string; before: string | null; after: string | null }[]
  transactionId: string | null; accountId: string | null
  /** one line about month ends in the past that moved, for a change that still holds */
  past: string | null
  undoneAt: string | null; undoneBy: string | null
  /** changes of the same round of work that are not undone */
  openInRun: number
}
export interface AiChanges { total: number; page: number; pageSize: number; changes: AiChange[] }
/** left: changes that stay, with the reason. */
export interface AiUndoResult { undone: string[]; left: { id: string; title: string; reason: string }[] }

/** Starts the id of a payment that an AI tool added because no file had it. The API has the same constant in matching/added.ts. */
export const addedPrefix = 'manual:'
export const isAdded = (id: string) => id.startsWith(addedPrefix)
/** Outlook is missing because Microsoft only accepts OAuth. */
export type MailboxProvider = 'qq' | '163' | '126' | 'icloud' | 'gmail' | 'other'
/** By the key of senderNames. null: mails of this sender are not collected */
export type MailboxSenders = Record<string, string | null>
export type MailboxFailure = 'code' | 'imap_off' | 'unsafe' | 'folder' | 'certificate' | 'network' | 'settings' | 'internal'
/** The mailbox that statements are collected from. The code is never part of an answer. */
export interface MailboxSettings {
  source: 'saved' | 'env' | null
  /** masked, null without a mailbox */
  address: string | null
  folder: string
  /** saved on the page only, null otherwise */
  saved: { provider: MailboxProvider; host: string; port: number; senders: MailboxSenders; forwarder: string | null } | null
  defaultSenders: MailboxSenders
  /** whose bills can be collected, in the order of the page */
  senderNames: { key: string; name: string }[]
  /** a look was asked for and has not ended yet. late: the worker should have answered by now */
  collecting: 'no' | 'yes' | 'late'
  /** null before the first look */
  last: { checkedAt: string; error: string | null; bills: number; waiting: number; failed: number; lastBillAt: string | null } | null
}
export interface MailboxInput {
  provider: MailboxProvider
  /** address and code may be left empty to keep the saved ones */
  address: string
  code: string
  folder: string
  /** for the provider other */
  host?: string
  port?: number
  senders: MailboxSenders
  forwarder: string | null
}
export type SettingsPatch = Partial<Pick<Settings, 'savingsTarget' | 'aiEnabled' | 'chatEnabled'>> & {
  /** the names of the first and the second person */
  people?: [string, string]
  province?: string | null
}

export interface ChatMessage { role: 'user' | 'assistant'; content: string }
export type ChatFailure = 'off' | 'no_key' | 'wrong_key' | 'no_balance' | 'busy' | 'too_many_requests' | 'timeout' | 'down' | 'broken' | 'refused' | 'too_many_rounds'
/** The answer, one JSON object per line. The last line is done or error. */
export type ChatEvent =
  | { type: 'text'; text: string }
  /** the text so far is no part of the answer: it announced a look into the ledger, or is written again */
  | { type: 'restart' }
  /** what was looked up. href is null for the calculator and for calls that failed. */
  | { type: 'call'; name: string; label: string; href: string | null }
  /** unverified: amounts and percentages in the answer that no function returned. cut: the answer reached its longest length. */
  | { type: 'done'; unverified: string[]; cut: boolean }
  | { type: 'error'; code: ChatFailure }

/** text stands in place of a value that would only look precise */
export interface AdviceFigure { label: string; value: number; unit: 'cents' | 'rate' | 'months' | 'count'; text?: string }
export interface AdviceLink { label: string; href: string }
export interface AdvicePoint {
  /** the findings it rests on */
  ids: string[]
  source: 'ai' | 'local'
  title: string
  reason: string
  step: string
  priority: 'high' | 'medium' | 'low'
  /** computed from the ledger, never by the AI */
  figures: AdviceFigure[]
  links: AdviceLink[]
  notes: string[]
}
export type AdvicePartKey = 'ready' | 'broker' | 'deposit' | SecurityType | 'transit' | 'unfilled' | 'debt' | 'loan'
/** share is the part of all assets. The shares of the assets add up to 1, the amounts with the debt to totalCents. */
export interface AdvicePart { key: AdvicePartKey; name: string; cents: number; share: number | null }
/** totalCents is the net worth shown on the accounts page, null when nothing is known */
export interface AdviceDistribution { month: string; totalCents: number | null; assetsCents: number; parts: AdvicePart[] }
export interface Advice {
  points: AdvicePoint[]
  /** what could not be judged, and why */
  skipped: { title: string; reason: string }[]
  gaps: { text: string; href: string }[]
  /** oldest first, the last one is today */
  distribution: AdviceDistribution[]
  /** complete months the spending figures rest on */
  months: string[]
  ai: {
    state: 'no_key' | 'off' | 'on'
    analyzedAt: string | null
    /** the last call failed and will be repeated */
    failed: boolean
    /** the exact request body, null when there is nothing to send */
    request: string | null
  }
}

/**
 * Responses. Errors are { message } with a 4xx status.
 * GET  /api/session                               { role: Role }
 * GET  /api/setup                                 Setup (no session)
 * POST /api/setup { password, province? }         { ok: true } and a session, 404 once there is a password
 * POST /api/login { password }, /logout            { ok: true }
 * GET  /api/settings/password                     OwnerLogin
 * PUT  /api/settings/password { oldPassword, password }  { ok: true } and a new session, the owner's others end
 * GET  /api/settings/family, PUT { password }, DELETE   FamilyLogin
 * GET  /api/overview                              Overview
 * GET  /api/transactions                          TransactionsPage
 * PATCH /api/transactions/:id                     TransactionView
 * GET  /api/transactions/:id/merge-candidates     TransactionView[]
 * POST /api/transactions/:id/merge|unmerge        TransactionView (the visible event)
 * GET  /api/hidden-transactions                   TransactionsPage (only hidden rows, same filters)
 * GET|POST /api/hidden-transactions/:id           TransactionHiding, { ok: true }
 * GET  /api/accounts                              AccountsOverview
 * POST /api/accounts, PATCH /api/accounts/:id     AccountSummary (body AccountInput or part of it)
 * GET  /api/accounts/:id?month=                   AccountDetail
 * POST /api/accounts/:id/snapshots                SnapshotResult
 * GET  /api/categories                            CategoryNode[]
 * GET  /api/categories/summary?month=&kind=       CategorySummary
 * GET  /api/categories/:id?month=                 CategoryDetail
 * GET  /api/rules, POST, PATCH /:id               Rule[], Rule, Rule
 * GET  /api/investments?month=                    Investments
 * POST /api/holdings, PUT /api/holdings/:id       HoldingView
 * GET|POST /api/holdings/:id/trades               Trade[], Trade
 * GET  /api/inbox                                 InboxItem[]
 * POST /api/inbox/:id                             { ok: true }
 * GET  /api/recurring, POST, PATCH /:id           Recurring[], Recurring, Recurring
 * GET  /api/utilities                             Utilities
 * POST /api/utilities/tariffs, PATCH /:id, DELETE /:id     Utilities
 * PUT  /api/utilities/bills UtilityBillsInput     Utilities
 * POST /api/utilities/readings, DELETE /:id       Utilities. The same kind, type and date replaces the earlier entry
 * GET|PATCH /api/settings                         Settings
 * GET /api/settings/ai-progress                   AiProgress
 * GET /api/settings/books, PUT { source }         BooksCheck
 * GET /api/export                                 all entries as a text for Beancount, as a download
 * PUT|DELETE /api/settings/deepseek-key            Settings (key metadata only)
 * GET|DELETE /api/settings/mailbox, PUT MailboxInput   MailboxSettings
 * POST /api/settings/mailbox/test MailboxInput    { ok: true }
 * POST /api/settings/mailbox/collect              MailboxSettings
 * GET|POST /api/settings/mcp {name, scope?}       McpAccess, McpToken
 * DELETE /api/settings/mcp/:id                   { ok: true }
 * GET  /api/settings/mcp/changes?page=           AiChanges
 * POST /api/settings/mcp/changes/:id/undo {run?: true}  AiUndoResult
 * POST /api/chat { messages }                    ChatEvent, one per line. Oldest message first, the question last
 * GET  /api/advice, PATCH { enabled }             Advice
 * POST /api/advice/analyze, /dismiss { ids }      Advice
 * DELETE /api/rules/:id, /api/trades/:id, /api/recurring/:id   { ok: true }
 */
