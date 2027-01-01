import type {
  Advice, AiChange, AccountSummary, AccountsOverview, Amount, BooksCheck, CategoryDetail, CategoryNode, CategorySummary,
  HoldingView, DailyImports, ImportBatch, InboxItem, Investments, Kpi, MailboxSettings, McpAccess, Overview, Replacement, Rule, Settings, TransactionView,
} from '@ledger/shared'

export const marker = 'LEDGER_DEV_FIXTURES_ONLY'
const amount = (cents: number | null): Amount => ({ cents, partial: false, reasons: [] })
const ym = (month: number) => new Date(Date.UTC(2026, month - 1, 1)).toISOString().slice(0, 7)
const series = (values: number[], first = 12 - values.length) => values.map((value, i) => ({ month: ym(first + i), value: amount(Math.round(value * 100)) }))
const kpi = (value: number, changeRate = 0.072, values = [.89, 1.12, .91, .94, .84, .96, .91, 1].map(rate => value * rate)): Kpi => ({
  value: amount(value * 100), changeRate, series: series(values),
})
const names = ['居住缴费', '餐饮', '购物消费', '娱乐休闲', '交通出行', '软件订阅', '生活服务', '人情社交', '医疗健康']
const values = [4200, 3820, 2960, 1120, 980, 420, 340, 236, 210]
const changes = [.001, -.042, .186, .08, -.02, 0, -.125, .311, -.403]
const children = ['房租房贷', '暖气费', '物业费', '电费', '燃气费', '水费']
const account = (id: string, name: string, group: AccountSummary['group'], value: number, extra: Partial<AccountSummary> = {}): AccountSummary => ({
  id, name, personId: 1, person: '我', group, balance: amount(Math.round(value * 100)), currency: 'CNY', mode: 'manual',
  institution: null, last4: null, updatedAt: '2026-11-30', repaymentDay: null, toVerify: false,
  balanceSince: group === 'invest' ? null : '2026-01-31', ...extra,
})
const second = { personId: 2 as const, person: '小林' }
export const accounts = [
  account('cmb', '招商银行储蓄卡', 'bank', 412380.15, { last4: '2201', toVerify: true }),
  account('icbc', '工商银行', 'bank', 236540, { last4: '0918', toVerify: true }),
  account('ccb', '建设银行', 'bank', 118200, { last4: '5530', toVerify: true }),
  account('citic', '中信银行', 'bank', 52000, { last4: '7761', ...second }),
  account('alipay-balance', '余额宝', 'platform', 43026.17, { mode: 'auto' }),
  account('alipay-balance:2', '余额宝', 'platform', 0, { mode: 'auto', balanceSince: null, ...second }),
  account('wechat', '微信 · 零钱通', 'platform', 5900, { mode: 'auto' }),
  account('huabei:2', '花呗/信用购', 'credit', -1286, { mode: 'auto', ...second }),
  account('card', '招行信用卡', 'credit', -9000, { last4: '8848', repaymentDay: 23, mode: 'auto' }),
  account('alipay-invest', '支付宝基金', 'invest', 352200, { mode: 'semi', fundCount: 3 }),
  account('broker-fund', '中信 App · 基金', 'invest', 34600, { mode: 'semi', ...second }),
  account('broker-stock', '中信 App · 股票', 'invest', 40000, { mode: 'semi' }),
]
const groupsOf = (list: AccountSummary[]): AccountsOverview['groups'] => ([
  ['bank', '银行卡'], ['platform', '支付平台'], ['credit', '信用卡'], ['invest', '投资'],
] as const).map(([group, name]) => {
  const matching = list.filter(account => account.group === group)
  return { group, name, accounts: matching, total: amount(matching.reduce((sum, account) => sum + account.balance.cents!, 0)) }
})
export const groups = groupsOf(accounts)
const worth = [810000, 845000, 903000, 937000, 978000, 1015000, 1050000, 1097000, 1115000, 1166400, 1257032, 1284560]
/** The page of the household, or of one person. What is on its way is nobody's. */
export function overviewOf(person?: string): AccountsOverview {
  const list = accounts.filter(account => !person || String(account.personId) === person)
  const groups = groupsOf(list)
  const onTheWayCents = person ? 0 : 120000
  const sum = (sign: number) => list.reduce((total, { balance }) => total + (balance.cents! * sign > 0 ? balance.cents! : 0), 0)
  const [assets, liabilities] = [sum(1) + onTheWayCents, sum(-1)]
  const past = (cents: number) => worth.map(value => value / worth.at(-1)! * cents / 100)
  return {
    people: [{ id: 1, name: '我' }, { id: 2, name: '小林' }],
    assets: kpi(assets / 100, .021, past(assets)), liabilities: kpi(liabilities / 100, -.045),
    netWorth: { ...kpi((assets + liabilities) / 100, .0219, past(assets + liabilities)), change: amount(person === '2' ? 252800 : 2752800), accountsCents: assets + liabilities - onTheWayCents, onTheWayCents, unfilledCents: 0 },
    toVerify: { count: 3, names: accounts.slice(0, 3).map(a => a.name), dueDate: '12月31日' }, loan: null, groups,
  }
}
export const accountOverview = overviewOf()
export const categoryNodes: CategoryNode[] = [
  ...names.map((name, i): CategoryNode => ({ id: `c${i}`, name, kind: 'expense', fixed: i === 0 || i === 5,
    children: i === 0 ? children.map((name, j) => ({ id: `home-${j}`, name, kind: 'expense', fixed: true, children: [] })) : [] })),
  { id: 'work', name: '工作收入', kind: 'income', fixed: false, children: [] },
  { id: 'transfer', name: '资金划转', kind: 'transfer', fixed: false, children: [] },
]
export const rules: Rule[] = ['房租', '热力、供热', '物业', '电网、供电', '燃气', '自来水、水务'].map((value, i) => ({
  id: `rule${i}`, categoryId: `home-${i}`, categoryName: children[i]!, value, field: 'counterparty', op: 'contains',
  priority: i, createdFrom: 'manual', monthHits: 1,
}))
export const categorySummary: CategorySummary = {
  month: '2026-11', kind: 'expense', total: kpi(14286, .091), count: 126, dailyAverageCents: 47600,
  largest: { id: 'c0', name: names[0]!, cents: 420000, share: .294, detail: '房租、水电与物业' },
  fastestGrowing: { id: 'c2', name: names[2]!, cents: 296000, increaseCents: 46500, changeRate: .186 },
  fixed: { cents: 462000, share: .323, names: [names[0]!, names[5]!] },
  categories: names.map((name, i) => ({ id: `c${i}`, name, cents: values[i]! * 100, share: values[i]! / 14286, changeRate: changes[i]! })),
  uncategorized: { count: 2, cents: 9200 },
}
export const categoryDetail: CategoryDetail = {
  id: 'c0', name: names[0]!, month: '2026-11', cents: 420000, share: .294, changeCents: 500,
  sixMonthAverageCents: 392000, yearProjectionCents: 4704000,
  months: [3720, 3810, 3805, 3890, 4195, 4200].map((value, i) => ({ month: ym(i + 6), cents: value * 100 })),
  children: children.map((name, i) => ({ id: `home-${i}`, name, cents: [320000, 46500, 22000, 18630, 8000, 4870][i]!,
    previousCents: [320000, 46500, 22000, 15280, 10000, 5720][i]!, count: 1 })), rules,
}
export const rows: TransactionView[] = [
  ['生鲜超市', '微信支付 · 食材', -26840, 'expense', 'c1', '餐饮', '30'],
  ['咖啡外卖', '午餐 · 微信支付', -4600, 'expense', 'c1', '餐饮', '29'],
  ['工资', '本月工资 · 招商银行储蓄卡', 3600000, 'income', 'work', '工作收入', '28'],
  ['加油站', '交通出行', -3850, 'expense', 'c4', '交通出行', '28'],
  ['电费', '居住缴费 · 支付宝', -18630, 'expense', 'c0', '居住缴费', '27'],
  ['转入微信零钱通', '内部资金划转', -1000000, 'transfer', 'transfer', '不计收支', '24'],
  ['报销到账', '工作收入 · 报销', 260000, 'income', 'work', '工作收入', '15'],
  ['房租', '居住缴费 · 房租房贷', -320000, 'expense', 'c0', '居住缴费', '10'],
  ['中信 App 基金申购', '投资申购', -500000, 'transfer', 'transfer', '不计收支', '05'],
].map(([counterparty, description, signed, kind, categoryId, categoryName, day], i): TransactionView => ({
  id: `txn-${i}`, counterparty: String(counterparty), description: String(description), effectiveAt: `2026-11-${day}`,
  kind: String(kind), state: 'posted', reason: null, amountCents: Math.abs(Number(signed)), currency: 'CNY',
  category: String(categoryName), categoryId: String(categoryId), categoryName: String(categoryName), parentCategoryName: null,
  categorySource: 'provider', note: null, categoryConfirmed: true, categoryGuessed: false, channel: 'wechat', originalAmountCents: null, originalCurrency: null,
  card: null, method: null, mergedCopies: [], flow: Number(signed) > 0 ? { from: [String(categoryName)], to: ['招商银行储蓄卡（我）'] } : { from: ['招商银行储蓄卡（我）'], to: [kind === 'transfer' ? '账本以外' : String(categoryName)] },
  postings: [{ accountId: 'cmb', account: { id: 'cmb', name: '招商银行储蓄卡', person: '我', kind: 'bank', mode: 'manual' },
    amountCents: Number(signed), currency: 'CNY', effectiveAt: `2026-11-${day}` }],
}))
// A payment abroad with a second card, before the statement brings its amount in yuan.
rows.splice(1, 0, { ...rows[1]!, id: 'txn-abroad', counterparty: 'EXAMPLE GROCER', description: 'EXAMPLE GROCER', currency: 'MYR', amountCents: 1200, reason: 'foreign_unbilled', card: '9999', method: 'Apple Pay', channel: 'cmb_credit',
  flow: { from: ['招商银行信用卡 8848（我）'], to: [rows[1]!.categoryName!] }, postings: [{ accountId: 'cmb-credit', account: { id: 'cmb-credit', name: '招商银行信用卡 8848', person: '我', kind: 'liability', mode: 'auto' }, amountCents: -1200, currency: 'MYR', effectiveAt: rows[1]!.effectiveAt }] })
// One lunch from the Alipay of each person, and a payment that somebody else made.
rows.splice(3, 0, ...([['alipay-balance', '我'], ['alipay-balance:2', '小林']] as const).map(([accountId, person], i) => ({ ...rows[2]!, id: 'txn-alipay-' + i, counterparty: '合成面馆', description: '合成午餐', amountCents: 1800 + i * 200, channel: 'alipay' as const,
  flow: { from: [`余额宝（${person}）`], to: [rows[2]!.categoryName!] }, postings: [{ accountId, account: { id: accountId, name: '余额宝', person, kind: 'wallet', mode: 'auto' }, amountCents: -1800 - i * 200, currency: 'CNY', effectiveAt: rows[2]!.effectiveAt }] })),
{ ...rows[2]!, id: 'txn-paid-by-other', counterparty: '合成超市', description: '合成日用品', amountCents: 880, state: 'unresolved', reason: 'paid_by_other', method: '亲情卡', channel: 'alipay', postings: [], flow: undefined },
{ ...rows[2]!, id: 'txn-between', kind: 'transfer', counterparty: '合成转账', description: '转账', amountCents: 6600, channel: 'alipay', flow: { from: ['余额宝（我）'], to: ['余额宝（小林）'] }, postings: ([['alipay-balance', '我', -6600], ['alipay-balance:2', '小林', 6600]] as const).map(([accountId, person, amountCents]) =>
  ({ accountId, account: { id: accountId, name: '余额宝', person, kind: 'wallet', mode: 'auto' }, amountCents, currency: 'CNY', effectiveAt: rows[2]!.effectiveAt })) })
const allocation = ['居住缴费', '餐饮', '购物消费', '其他支出', '存下'].map((name, i) => {
  const cents = [420000, 382000, 296000, 330600, 2431400][i]!
  return { key: i === 4 ? 'saved' : `c${i}`, name, cents, rate: cents / 3860000, changeRate: [0.001, -.042, .186, -.035, .062][i]! }
})
export const overview: Overview = {
  period: 'month', month: '2026-11', from: '2026-11-01', to: '2026-11-30', lastImportAt: '2026-12-21T00:00:00Z', inboxCount: 3,
  netWorth: { loan: null, total: amount(128456000), change: amount(2752800), changeRate: .0219, yearChange: amount(27238000),
    assets: amount(129484600), liabilities: amount(-1028600), cash: amount(85776000), investments: amount(42680000), series: series(worth),
    bridge: { opening: amount(125703200), income: amount(3860000), expense: amount(-1428600), investmentReturn: amount(321400),
      adjustments: amount(0), unrecorded: amount(0), named: [{ key: 'timing', value: amount(-35600) }, { key: 'by_hand', value: amount(35600) }], unexplained: amount(0), closing: amount(128456000) } },
  income: { ...kpi(38600), reimbursementCents: 260000 },
  expense: { ...kpi(14286, .091), dailyAverageCents: 47600, count: 126, repaid: null },
  surplus: { ...kpi(24314, .062), yearToDate: amount(25130000) },
  investmentReturn: { ...kpi(3214, .0076), marketValue: amount(42680000) },
  allocation, savings: { rate: .63, target: .5, aboveTargetCents: 501400, averageRate: .60, monthsMet: 11,
    series: [.58, .60, .63, .65, .60, .57, .66, .475, .655, .59, .56, .63].map((rate, i) => ({ month: ym(i), rate })) },
  pace: { current: Array.from({ length: 30 }, (_, i) => ({ day: i + 1, cents: Math.round(i * 36000 + (i >= 9 ? 320000 : 0) + i * i * 64600 / 841) })),
    previous: Array.from({ length: 30 }, (_, i) => ({ day: i + 1, cents: Math.round(i * 1010000 / 29 + (i >= 10 ? 300000 : 0)) })),
    highlight: { day: 10, name: '房租', cents: 320000 } },
  upcoming: [
    { id: 'pay', date: '2026-12-23', title: '招行信用卡还款', detail: '招行信用卡 · 8848', kind: 'repayment', cnyCents: -1028600, approximate: false, originalCurrency: null, originalCents: null },
    { id: 'usd', date: '2026-12-25', title: 'AI 模型订阅', detail: '每月 · USD 20', kind: 'recurring', cnyCents: -14500, approximate: true, originalCurrency: 'USD', originalCents: -2000 },
    { id: 'music', date: '2026-12-28', title: '电子书会员', detail: '每月', kind: 'recurring', cnyCents: -4500, approximate: false, originalCurrency: null, originalCents: null },
    { id: 'statement', date: '2027-01-01', title: '导出 12 月账单', detail: '微信、支付宝核对', kind: 'reminder', cnyCents: null, approximate: false, originalCurrency: null, originalCents: null },
  ],
  accountGroups: groups.map(group => ({ group: group.group, name: group.name, detail: group.accounts.map(a => `${a.name}（${a.person}）`).slice(0, 3).join('、'), total: group.total, share: group.total.cents! / 128456000,
    accountCount: group.accounts.length, missingBalances: [] })),
  accountCount: accounts.length, recent: rows.slice(0, 5), transactionCount: 126,
}
const holding = (id: string, name: string, type: HoldingView['type'], shares: string, value: number, gain: number, code: string, cost: number, extra?: Partial<HoldingView>): HoldingView => ({
  id, name, type, code, shares, accountId: type === 'stock' ? 'broker-stock' : id === 'mixed' ? 'broker-fund' : 'alipay-invest',
  accountName: type === 'stock' || id === 'mixed' ? '中信 App' : '支付宝基金', accountPerson: id === 'mixed' ? '小林' : '我', price: (value / Number(shares)).toFixed(4), priceDate: '2026-11-28',
  marketValue: amount(value * 100), monthReturn: amount(gain * 100), monthReturnFrom: null, monthReturnWaiting: false,
  cost: amount(cost * 100), holdingReturn: amount((value - cost) * 100), holdingReturnRate: cost ? (value - cost) / cost : null, realizedReturn: amount(0), estimated: false, mayMissShares: false, ...extra,
})
export const investments: Investments = {
  fundInTransit: { funds: 0, purchases: 0, waiting: 0, kept: [] },
  month: '2026-11', marketValue: { ...kpi(426800, .0076, [357000, 366900, 388000, 401000, 423586, 426800]), fundCents: 38680000, stockCents: 4000000 },
  monthReturn: { value: amount(321400), rate: .0076, fundCents: 347400, stockCents: -26000 },
  totalReturn: { value: amount(3845000), rate: .099, investedCents: 38835000, holding: amount(3764500), realized: amount(80500) },
  priceDate: '2026-11-28', nextUpdate: '今晚收盘后', equityShare: .70, bondShare: .30,
  allocation: [
    { type: 'broad_index', name: '宽基指数基金', cents: 16240000, share: .381 },
    { type: 'bond', name: '债券基金', cents: 12800000, share: .300 },
    { type: 'qdii', name: 'QDII 基金', cents: 6180000, share: .145 },
    { type: 'mixed', name: '混合基金', cents: 3460000, share: .081 },
    { type: 'stock', name: '股票', cents: 4000000, share: .094 },
  ],
  funds: [
    holding('index', '沪深300 指数增强 A', 'broad_index', '98420', 162400, 1820, '000311', 141200, { realizedReturn: amount(32000) }),
    holding('bond', '中短债债券 C', 'bond', '112860', 128000, 312, '004814', 121300),
    holding('qdii', '全球科技 QDII', 'qdii', '33950', 61800, 1568, '006327', 55100),
    holding('mixed', '均衡成长混合', 'mixed', '18650', 34600, -226, '001938', 36200),
    holding('sold', '医药主题混合', 'mixed', '0', 0, 0, '003095', 0, { realizedReturn: amount(48500) }),
  ],
  stocks: [
    holding('cmb-stock', '招商银行', 'stock', '600', 24000, -260, '600036', 20655),
    holding('power', '长江电力', 'stock', '550', 16000, 0, '600900', 14700, { monthReturnFrom: '2026-11-27', monthReturnWaiting: true }),
  ],
}
export const replacement: Replacement = {
  plan: 'synthetic', kept: 5, added: 1, hidden: 1, onceHidden: 1,
  once: [
    { date: '2026-12-05', name: '示例面馆', cents: 3_000, currency: 'CNY', card: '5432', lost: [] },
    { date: '2026-12-08', name: '示例超市', cents: 12_850, currency: 'CNY', card: '5432', lost: ['备注'] },
  ],
  removed: [
    { date: '2026-12-09', name: '示例书店', cents: 700, currency: 'CNY', lost: ['分类', '备注'] },
    { date: '2026-12-11', name: '示例药店', cents: 1_200, currency: 'CNY', lost: [] },
  ],
}
export const batches: ImportBatch[] = [
  { id: 'batch-new-bank', filename: '账单明细.xls', status: 'completed', createdAt: '2026-12-20T00:00:00Z', completedAt: '2026-12-20T00:00:00Z', error: null, day: null,
    coverage: [{ hash: 'new-bank', source: 'citic_credit', parsed: 31, rejected: 0, skipped: 0, headerTotal: null, coverageNote: null,
      name: '中信银行信用卡', unconfirmed: true, unproven: true, overlap: { rows: 6, unmatched: 1, unclear: 2 } }] },
  { id: 'batch-locked', filename: '微信支付账单_2026-11.zip', status: 'waiting_password', createdAt: '2026-12-21T00:00:00Z', completedAt: null, coverage: [], error: null, day: null },
  { id: 'batch-ok', filename: '支付宝账单_2026-11.csv', status: 'completed', createdAt: '2026-12-21T00:00:00Z', completedAt: '2026-12-21T00:00:00Z',
    coverage: [{ hash: 'synthetic', source: 'alipay', name: '支付宝', parsed: 52, rejected: 1, skipped: 3, headerTotal: 58, coverageNote: '差两条' }], error: null, day: null },
  { id: 'batch-card', filename: '交易流水.csv', status: 'waiting_card', createdAt: '2026-12-22T00:00:00Z', completedAt: null, error: null, day: null,
    coverage: [{ hash: 'card', source: 'boc_debit', parsed: 18, rejected: 0, skipped: 0, headerTotal: null, coverageNote: null, name: '中国银行储蓄卡', unconfirmed: true, unproven: false }] },
  ...(['我', '小林', null] as const).map((person, i): ImportBatch => ({ id: 'batch-login-' + i, filename: `支付宝账单_2026-1${i}.csv`, status: person ? 'completed' : 'waiting_login', createdAt: '2026-12-22T00:00:00Z', completedAt: person && '2026-12-22T00:00:00Z',
    coverage: [{ hash: 'login-' + i, source: 'alipay', name: '支付宝', parsed: 20 + i, rejected: 0, skipped: 0, headerTotal: 20 + i, coverageNote: null, person }], error: null, day: null })),
]
export const dailyImports: DailyImports = { name: '招行每日邮件', total: 28, failed: 1, batches: Array.from({ length: 28 }, (_, i) => {
  const day = `2026-12-${String(21 - i % 20).padStart(2, '0')}`
  return { id: `daily-${i}`, filename: 'cmb-daily.eml', status: i === 3 ? 'rejected' as const : 'completed' as const, createdAt: `${day}T01:00:00Z`, completedAt: i === 3 ? null : `${day}T01:00:00Z`,
    day: i === 3 ? null : day, error: i === 3 ? 'Unrecognized CMB daily mail' : null,
    coverage: i === 3 ? [] : [{ hash: `daily-${i}`, source: 'cmb_credit' as const, parsed: 1 + i % 4, skipped: 0, rejected: 0, headerTotal: null, coverageNote: null }] }
}).slice(0, 20) }
const inboxExamples: { type: InboxItem['type']; title: string; input?: InboxItem['actions'][number]['input']; label?: string; suggestion?: string }[] = [
  { type: 'password', title: '微信账单需要解压密码' },
  { type: 'match', title: '两条可能重复的餐饮流水', input: 'transaction', label: '确认重复流水' },
  { type: 'unresolved', title: '这笔款项的付款账户未知', input: 'account', label: '指定付款账户' },
  { type: 'uncategorized', title: '有一笔流水待分类', input: 'category', label: '保存分类' },
  { type: 'balance_gap', title: '招商银行卡的账面余额有差额', input: 'none', label: '已核对' },
  { type: 'foreign_liability', title: '招行信用卡有美元账单', input: 'cny_amount', label: '填写人民币金额' },
  { type: 'mail_manual', title: '邮件仅提供下载链接', input: 'none', label: '已手动导入' },
  { type: 'trade_link', title: '基金申购需关联流水', input: 'transaction', label: '关联流水' },
  { type: 'login', title: '这份支付宝账单是谁的？', input: 'none', label: '我' },
  { type: 'card', title: '这是哪张卡的账单？', input: 'text', label: '确定' },
  { type: 'top_up', title: '话费该充值了', input: 'none', label: '知道了' },
]
export const inbox: InboxItem[] = inboxExamples.map((item, i) => ({
  id: `${item.type}:fixture-${i}`, type: item.type, title: item.title, detail: '示例账单 · 2026 年 11 月', month: '2026-11',
  createdAt: '2026-12-21T00:00:00Z', transactions: rows.slice(0, 2),
  batchId: item.type === 'password' ? 'batch-locked' : null, accountId: null,
  actions: item.input ? [{ id: item.type, input: item.input, label: item.label!, suggestion: item.suggestion ?? null }, ...(item.type === 'login' ? ['小林'].map((label, n) => ({ id: 'login:' + n, input: 'none' as const, label, suggestion: null })) : [])] : [],
}))
export const booksCheck: BooksCheck = { source: 'journal', last: { checkedAt: '2026-11-23T19:30:00Z', version: '1.0.1', failed: false, figures: 4210, differences: [] } }
export const settings: Settings = { savingsTarget: .5, aiConfigured: true, aiKeySource: 'env', aiEnabled: false, chatEnabled: false, people: [{ id: 1, name: '我' }, { id: 2, name: '小林' }], province: '浙江', petrolProvince: null }

const distributionAt = (month: string, ready: number): Advice['distribution'][number] => {
  const parts = [['ready', '活钱', ready], ['bond', '债券型基金', 12800000], ['broad_index', '指数型基金', 16240000], ['mixed', '混合型基金', 3460000],
    ['qdii', '海外基金', 6180000], ['stock', '股票', 4000000], ['debt', '负债', -1028600]] as const
  const assetsCents = parts.reduce((sum, [, , cents]) => cents > 0 ? sum + cents : sum, 0)
  return { month, assetsCents, totalCents: assetsCents - 1028600, parts: parts.map(([key, name, cents]) => ({ key, name, cents, share: cents / assetsCents })) }
}
export const advice: Advice = {
  points: [
    { ids: ['idle_cash'], source: 'local', title: '银行卡里闲钱较多', priority: 'medium', reason: '银行卡里有 ¥819,120，活期几乎没有利息。留足 6 个月支出后，还多 ¥733,404。',
      step: '算好近期要用的钱，多出的部分比较一下定期等低风险的存法。', notes: [], links: [{ label: '招商银行储蓄卡', href: '/accounts/cmb' }],
      figures: [{ label: '银行卡活期', value: 81912015, unit: 'cents' }, { label: '平时每月支出', value: 1428600, unit: 'cents' }] },
    { ids: ['category_up'], source: 'local', title: '购物消费比平时多', priority: 'medium', reason: '11月购物消费支出 ¥2,960，之前平均每月 ¥2,100，多了 41%。',
      step: '看一下这个月的流水，分清是临时花费还是新习惯。', notes: [], links: [{ label: '11月购物消费流水', href: '/transactions?category=c2&month=2026-11' }],
      figures: [{ label: '11月', value: 296000, unit: 'cents' }, { label: '多出', value: .41, unit: 'rate' }] },
  ],
  skipped: [], gaps: [{ text: '招商银行信用卡账单只到11月3日', href: '/import' }], months: ['2026-08', '2026-09', '2026-10'],
  distribution: ['2026-07', '2026-08', '2026-09', '2026-10', '2026-11', '2026-12'].map((month, i) => distributionAt(month, 80000000 + i * 1160923)),
  ai: { state: 'off', analyzedAt: null, failed: false, request: JSON.stringify({ model: 'fixture', messages: [{ role: 'system', content: 'fixture' },
    { role: 'user', content: '{"findings":[{"id":"idle_cash","meaning":"合成说明","about":["银行卡"],"ratios":{"months":57.3}}]}' }] }) },
}

export const mailbox: MailboxSettings = {
  source: null, address: null, folder: 'INBOX', saved: null, collecting: 'no', last: null,
  defaultSenders: { wechat: 'wechat@example.invalid', alipay: 'alipay@example.invalid', cmb: 'cmb@example.invalid', cmbDaily: 'daily@example.invalid' },
  senderNames: [{ key: 'wechat', name: '微信支付' }, { key: 'alipay', name: '支付宝' }, { key: 'cmb', name: '招行信用卡月账单' }, { key: 'cmbDaily', name: '招行「每日信用管家」' }],
}

export const mcpTokens: McpAccess['tokens'] = [
  { id: 'claude', name: '我的 Claude', createdAt: '2026-12-20T02:00:00Z', lastUsedAt: '2026-12-22T07:04:00Z', scope: 'write' },
  { id: 'codex', name: 'Codex', createdAt: '2026-12-20T02:00:00Z', lastUsedAt: null },
]

const aiChange = { tokenName: '我的 Claude', run: 'check-2026-12', transactionId: null, accountId: null, undoneAt: null, undoneBy: null, openInRun: 2, past: null }
export const aiChanges: AiChange[] = [
  { ...aiChange, id: 'change-2', createdAt: '2026-12-22T07:04:00Z', title: '补记信用卡还款 ¥1,268.40', past: '影响：2026年1月至2026年10月的月末净资产各少 ¥1,268.40', reason: '11 月账单欠 1268.40，下一期账单没有欠款，储蓄卡余额也正好少了这个数。',
    fields: [{ name: '日期', before: null, after: '2026-11-25' }, { name: '类型', before: null, after: '转账' }, { name: '金额', before: null, after: '¥1268.40' }, { name: '账户', before: null, after: '招商银行储蓄卡 → 招商银行信用卡' }] },
  { ...aiChange, id: 'change-1', createdAt: '2026-12-22T07:03:00Z', title: '修改 咖啡外卖 的分类', reason: '这是工作日的外卖，不是超市。', fields: [{ name: '分类', before: '待分类', after: '外卖' }], transactionId: rows[2]!.id },
  { ...aiChange, id: 'change-0', createdAt: '2026-12-21T05:30:00Z', run: 'accounts', title: '修改账户 现金', reason: '你说这个账户只看手工填写的余额。', fields: [{ name: '更新方式', before: '自动', after: '手动' }], accountId: accounts[0]!.id, undoneAt: '2026-12-21T06:00:00Z', undoneBy: '本人', openInRun: 0 },
]
