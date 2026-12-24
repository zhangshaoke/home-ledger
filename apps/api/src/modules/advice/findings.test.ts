import type { SecurityType } from '@ledger/shared'
import { adviceRequest, meanings, readSuggestions } from './ai'
import { sharesOf, type Facts, type Line, type MonthFact, type RecordedCharge } from './facts'
import { fixedCharges, judge, moved, repeatedCharges, usualSpending, yuan } from './findings'

let serial = 0
const line = (cents: number, category = 'food', name = '', more: Partial<Line> = {}): Line =>
  ({ id: 'row-' + ++serial, parentId: null, date: '2025-01-10', cents, category, name, ...more })
/** Usual spending of ¥10,000 in each month, income of ¥30,000. */
const month = (i: number, lines: Line[] = [line(400_000), line(400_000, 'shopping'), line(200_000, 'transport')], income = 3_000_000): MonthFact =>
  ({ month: `2025-0${i}`, income, lines })
const months = (lines?: (i: number) => Line[], income?: (i: number) => number) =>
  [1, 2, 3, 4, 5, 6].map(i => month(i, lines?.(i), income?.(i)))
const account = (cents: number | null, more: Partial<Facts['accounts'][number]> = {}) =>
  ({ id: 'a-' + ++serial, name: '合成账户', part: 'ready' as const, group: 'platform' as const, cents, filled: true, ...more })
const holding = (cents: number | null, type: SecurityType = 'broad_index', name = '合成基金', code = String(++serial)) =>
  ({ id: code, code, name, type, marketValue: { cents, partial: cents === null, reasons: [] } })
function facts(more: Partial<Facts> = {}): Facts {
  const accounts = more.accounts ?? [account(5_000_000)]
  const holdings = more.holdings ?? []
  const parts = new Map<string, number>()
  for (const item of accounts) if (item.filled) parts.set(item.part, (parts.get(item.part) ?? 0) + (item.cents ?? 0))
  for (const item of holdings) parts.set(item.type, (parts.get(item.type) ?? 0) + (item.marketValue.cents ?? 0))
  const list = [...parts].map(([key, cents]) => ({ key, name: key, cents, share: null })) as Facts['distribution']['parts']
  return {
    today: '2025-07-15', accounts, holdings, months: months(), sources: [], deposits: [], charges: [], foreignRows: 0, unresolvedRows: 0, savingsTarget: 0.5,
    distribution: { month: '2025-07', totalCents: list.reduce((sum, part) => sum + part.cents, 0),
      assetsCents: list.filter(part => part.key !== 'debt').reduce((sum, part) => sum + part.cents, 0), parts: list }, ...more,
  }
}
const recorded = (cents: number, more: Partial<RecordedCharge> = {}): RecordedCharge => ({ id: 'r-' + ++serial, name: '合成会员', category: '', cents, currency: 'CNY', yearly: false, ...more })
const ids = (more: Partial<Facts>) => judge(facts(more)).findings.map(finding => finding.id)
const find = (id: string, more: Partial<Facts>) => judge(facts(more)).findings.find(finding => finding.id === id)
const skipped = (more: Partial<Facts>) => judge(facts(more)).skipped.map(item => item.title)
/** [facts that give no finding, facts that give it] */
const pairs: Record<string, [Partial<Facts>, Partial<Facts>]> = {
  reserve_low: [{ accounts: [account(3_000_000)] }, { accounts: [account(2_999_999)] }],
  reserve_high: [{ accounts: [account(12_000_000)] }, { accounts: [account(12_000_100)] }],
  idle_cash: [{ accounts: [account(6_000_000, { group: 'bank' })] }, { accounts: [account(6_000_100, { group: 'bank' })] }],
  broker_cash: [{ accounts: [account(4_750_000), account(250_000, { part: 'broker', group: 'bank' })] }, { accounts: [account(4_749_900), account(250_100, { part: 'broker', group: 'bank' })] }],
  card_debt: [{ accounts: [account(5_000_000), account(-2_500_000, { part: 'debt' })] }, { accounts: [account(5_000_000), account(-2_500_100, { part: 'debt' })] }],
  single_holding: [{ holdings: [holding(400_000), holding(400_000, 'bond'), holding(200_000, 'mixed')] }, { holdings: [holding(400_100), holding(400_000, 'bond'), holding(199_900, 'mixed')] }],
  single_type: [{ holdings: [holding(350_000), holding(350_000), holding(300_000, 'bond')] }, { holdings: [holding(350_100), holding(350_000), holding(299_900, 'bond')] }],
  same_index: [{ holdings: [holding(1_000, 'broad_index', '合成沪深300A'), holding(48_000, 'broad_index', '合成沪深300增强'), holding(951_000, 'bond')] },
    { holdings: [holding(1_000, 'broad_index', '合成沪深300A'), holding(49_000, 'broad_index', '合成沪深300增强'), holding(950_000, 'bond')] }],
  housing: [{ months: months(() => [line(1_500_000, 'housing')]) }, { months: months(() => [line(1_500_100, 'housing')]) }],
  savings_rate: [{ months: months(() => [line(1_500_000)]) }, { months: months(() => [line(1_500_100)]) }],
  savings_drop: [{ months: months(i => [line(i < 4 ? 600_000 : 900_000)]) }, { months: months(i => [line(i < 4 ? 600_000 : 910_000)]) }],
  category_up: [{ months: months(i => [line(i < 6 ? 400_000 : 520_000), line(600_000, 'transport')]) }, { months: months(i => [line(i < 6 ? 400_000 : 521_000), line(600_000, 'transport')]) }],
  recurring: [{ charges: [recorded(100_000)] }, { charges: [recorded(100_100)] }],
  charge_up: [{ months: months(i => [line(1_000_000), line(i < 6 ? 10_000 : 10_400, 'subscriptions', '合成影音')]) }, { months: months(i => [line(1_000_000), line(i < 6 ? 10_000 : 10_500, 'subscriptions', '合成影音')]) }],
  deposit_ended: [{ deposits: [{ date: '2025-07-01', cents: -999_900 }] }, { accounts: [account(5_000_000), account(100, { part: 'deposit' })], deposits: [{ date: '2025-07-01', cents: -1_000_000 }] }],
}

it.each(Object.entries(pairs))('%s starts at its threshold', (id, [below, above]) => {
  expect(ids(below)).not.toContain(id)
  const finding = find(id, above)!
  expect(finding).toBeDefined()
  expect(finding.figures.length).toBeGreaterThan(1)
  expect(finding.links.length + Number(id === 'recurring')).toBeGreaterThan(0)
})

it('has limits of its own for a stock, and none for money funds and small investments', () => {
  const rest = [holding(300_000, 'bond'), holding(300_000), holding(190_000, 'mixed')]
  expect(ids({ holdings: [holding(210_000, 'stock'), ...rest] })).toContain('single_holding')
  expect(ids({ holdings: [holding(190_000, 'stock'), ...rest] })).not.toContain('single_holding')
  expect(ids({ holdings: [holding(900_000, 'money')] })).toEqual([])
  expect(ids({ accounts: [account(5_000_000)], holdings: [holding(500_000)] })).toEqual([])
})

it('counts a grown category only when the extra amount matters beside the usual income, and makes one point of all', () => {
  // 2% of a usual income of ¥100,000 are ¥2,000. One month with a bonus does not change what is usual.
  const grown = (cents: number) => ({ months: months(i => [line(i < 6 ? 400_000 : cents), line(600_000, 'transport')], i => i === 3 ? 90_000_000 : 10_000_000) })
  expect(ids(grown(599_900))).not.toContain('category_up')
  expect(ids(grown(600_000))).toContain('category_up')
  const several = (list: string[]) => find('category_up', { months: months(i => list.map(category => line(i < 6 ? 200_000 : 300_000, category))) })!
  expect(several(['food', 'shopping'])).toMatchObject({ title: '餐饮和购物消费比平时多', about: ['餐饮', '购物消费'], ratios: { count: 2, change: 0.5 },
    reason: '6月餐饮支出 ¥3,000，之前平均每月 ¥2,000；购物消费支出 ¥3,000，之前平均每月 ¥2,000。2 类合计多了 ¥2,000。' })
  const four = several(['food', 'shopping', 'transport', 'housing'])
  expect(four).toMatchObject({ title: '几类支出比平时多', ratios: { count: 4 } })
  expect([four.about.length, four.links.length]).toEqual([4, 3])
})

it('puts where the money lies before what is spent at the same priority', () => {
  const list = ids({ accounts: [account(4_000_000), account(2_000_000, { part: 'broker', group: 'bank' })], months: months(i => [line(i < 6 ? 1_600_000 : 2_600_000)]) , deposits: [{ date: '2025-07-01', cents: -9_000_000 }] })
  expect(list).toEqual(['broker_cash', 'deposit_ended', 'savings_rate', 'category_up'])
})

it('says two years or more instead of an exact number of months', () => {
  const at = find('reserve_high', { accounts: [account(24_000_000)] })!
  expect(at).toMatchObject({ reason: expect.stringContaining('够用 24 个月'), ratios: { months: 24 } })
  expect(at.figures.find(item => item.label === '够用')).not.toHaveProperty('text')
  const above = find('reserve_high', { accounts: [account(420_000_000)] })!
  expect(above).toMatchObject({ reason: expect.stringContaining('够用两年以上'), ratios: { months: 24 } })
  expect(above.figures.find(item => item.label === '够用')).toMatchObject({ text: '两年以上' })
  expect(find('deposit_ended', { deposits: [{ date: '2025-07-01', cents: -420_000_000 }] })!.ratios).toEqual({ months: 24 })
})

it('makes one point of too much ready money and says where it lies', () => {
  const card = account(9_000_000, { group: 'bank', id: 'card' })
  const broker = account(2_000_000, { part: 'broker', group: 'bank', id: 'broker' })
  expect(ids({ accounts: [card, account(3_000_000), account(2_000_000)] })).toEqual(['reserve_high'])
  expect(find('reserve_high', { accounts: [card, account(3_000_000, { id: 'wallet' }), broker] })).toMatchObject({
    about: ['银行卡', '支付平台', '证券账户现金'], links: [{ href: '/accounts/card' }, { href: '/accounts/wallet' }, { href: '/accounts/broker' }, { href: '/accounts' }],
    reason: '随时能用的钱有 ¥140,000，其中银行卡 ¥90,000、支付平台 ¥30,000、证券账户现金 ¥20,000。按平时支出够用 14 个月，常见建议是 3 到 6 个月。' })
  expect(find('reserve_high', { accounts: [account(13_000_000, { group: 'bank' })] })!.reason).toContain('都在银行卡。')
  // Cash for investments counts as a reserve, but not as money on a bank card.
  expect(ids({ accounts: [account(6_000_000, { group: 'bank' }), broker] })).toEqual(['broker_cash'])
  expect(ids({ accounts: [account(1_500_000), broker] })).not.toContain('reserve_low')
  expect(find('reserve_low', { accounts: [account(500_000), broker] })).toMatchObject({ about: ['活钱', '证券账户现金'], reason: expect.stringContaining('随时能用的钱有 ¥25,000') })
})

it('gives no hint to buy more of one of two similar funds', () => {
  expect(find('same_index', pairs.same_index[1])!.step).toBe('比较它们的费率，看有没有必要都留着。')
})

it('ignores deposits that were put away again or ended long ago', () => {
  const back = { date: '2025-07-01', cents: -5_000_000 }
  expect(ids({ deposits: [back, { date: '2025-07-02', cents: 5_000_000 }] })).toEqual([])
  expect(ids({ deposits: [{ ...back, date: '2025-05-15' }] })).toEqual([])
  expect(ids({ deposits: [{ ...back, date: '2025-05-16' }] })).toEqual(['deposit_ended'])
})

it('keeps one-off payments and their refunds out of usual spending, but not quarterly bills', () => {
  const usual = [line(1_000_000)]
  const car = line(20_000_000, 'shopping')
  const accounts = [account(3_500_000)]
  const refund = line(-2_000_000, 'shopping', '', { parentId: car.id })
  const bought = { accounts, months: months(i => i === 3 ? [...usual, car] : i === 4 ? [...usual, refund] : usual) }
  expect(ids(bought)).toEqual([])
  expect(find('reserve_low', { ...bought, accounts: [account(2_000_000)] })).toMatchObject({ ratios: { months: 2 }, notes: ['每月支出不含一次性付款 ¥200,000。'] })
  const quarterly = { accounts, months: months(i => i % 3 ? usual : [...usual, line(900_000, 'housing')]) }
  expect(find('reserve_low', quarterly)!.ratios.months).toBeCloseTo(3_500_000 / 1_300_000)
})

it('leaves out what depends on missing data and says so', () => {
  const empty = account(null, { name: '合成银行卡', filled: false, group: 'bank' })
  expect(judge(facts({ accounts: [account(100_000), empty] }))).toMatchObject({
    findings: [], skipped: [{ title: '活钱够用多久', reason: '合成银行卡没有余额' }], gaps: [{ text: '合成银行卡没填余额', href: '/accounts' }, {}] })
  // What is known already is far too much.
  expect(find('reserve_high', { accounts: [account(20_000_000), empty] })!.notes).toEqual(['没有算入合成银行卡。'])
  const card = account(-4_000_000, { part: 'debt' })
  expect(skipped({ accounts: [account(5_000_000), empty, card] })).toContain('信用卡欠款')
  expect(find('card_debt', { accounts: [account(5_000_000), card, account(null, { part: 'debt', filled: false, name: '合成信用卡' })],
    sources: [{ name: '合成银行信用卡', to: '2025-05-03', card: true, behind: true, missing: ['2025-04'] }] }))
    .toMatchObject({ notes: ['没有算入合成信用卡。', '合成银行信用卡账单只到5月3日。'] })
  expect(judge(facts({ sources: [{ name: '合成银行信用卡', to: '2025-05-03', card: true, behind: true, missing: ['2025-04'] }] })).gaps.map(gap => gap.text))
    .toEqual(['合成银行信用卡账单只到5月3日', '合成银行信用卡账单缺4月', '账本里没有登记股票，如有请补上'])
  expect(skipped({ holdings: [holding(900_000), holding(null)] })).toEqual(['投资是否过于集中'])
  expect(skipped({ months: months().slice(0, 2), deposits: [{ date: '2025-07-01', cents: -5_000_000 }] })).toEqual(['活钱够用多久', '到期的定期', '居住支出、储蓄率和支出变化'])
  expect(skipped({ months: months(undefined, () => 0) })).toEqual(['居住支出和储蓄率'])
  expect(judge(facts({ accounts: [account(5_000_000), account(null, { name: '合成美元账户' })], foreignRows: 2, unresolvedRows: 1 })).gaps.map(gap => gap.text))
    .toEqual(['合成美元账户没有人民币金额', '账本里没有登记股票，如有请补上', '2 笔外币收支没有计入', '1 笔流水待核对，没有计入'])
  expect(judge(facts({ accounts: [], months: [] })).findings).toEqual([])
})

it('finds charges of the same size, with at most one new price', () => {
  const charges = (amounts: number[], name = '合成云盘') => repeatedCharges(amounts.map((cents, i) => month(i + 1, [line(cents, 'subscriptions', name)])))
  expect(charges([1000, 1000, 1000, 1000])).toMatchObject([{ before: 1000, now: 1000 }])
  expect(charges([1000, 1000, 1200, 1200])).toMatchObject([{ before: 1000, now: 1200 }])
  for (const list of [[1000, 1200, 1200, 1200], [1000, 1000, 1200, 1500], [1000, 1000, 1000], [1000, 1000, 1000, 0]]) expect(charges(list)).toEqual([])
  expect(charges([1000, 1000, 1000, 1000], '合*')).toEqual([])
  // Entered by hand and found in the statements is one charge.
  const known = { months: months(() => [line(1_000_000), line(120_000, 'subscriptions', '合成云盘')]) }
  expect(find('recurring', { ...known, charges: [recorded(120_000), recorded(120_000, { yearly: true })] })!.figures.slice(0, 2).map(item => item.value)).toEqual([2, 130_000])
})

it('counts each fixed charge once', () => {
  const seen = months(() => [line(420_000, 'housing', '合成房东'), line(2_500, '', '合成影音'), line(2_500, '', '合成音乐')])
  const music = recorded(2_500, { name: '合成音乐' })
  const dearer = recorded(2_000, { name: '合成影音' })
  const foreign = recorded(2_500, { name: '合成软件', currency: 'USD' })
  const result = fixedCharges(seen, [foreign, recorded(2_500, { name: '合成云盘' }), dearer, music, recorded(12_000, { yearly: true })])
  expect([...result.matches].map(([id, item]) => [id, item.name])).toEqual([[dearer.id, '合成影音'], [music.id, '合成音乐']])
  // The cloud drive has the amount of the others and is still a charge of its own.
  expect(result.total).toEqual({ count: 5, shown: 5, cents: 428_500 })
  expect(result.withoutHousing).toEqual({ count: 4, shown: 4, cents: 8_500 })
  expect(fixedCharges(seen.slice(0, 3), [music])).toMatchObject({ seen: [], total: { count: 1, cents: 2_500 } })
})

it('leaves one-offs out of the usual spending and does not judge too few months', () => {
  const list = months(i => [line(1_000_000), ...(i === 2 ? [line(700_000, '')] : [])])
  expect(usualSpending(list)).toEqual({ cents: 1_000_000, oneOffCents: 700_000 })
  expect(usualSpending(list.slice(0, 2))).toBeNull()
})

it('rounds shares so that they add up to 100%', () => {
  for (const values of [[1, 1, 1], [1, 2, 3, 5, 7, 11, 13], [999_999, 1], [500, -100, 77]]) {
    expect(Math.round(sharesOf(values).reduce<number>((sum, share) => sum + share! * 1000, 0))).toBe(1000)
  }
  expect(sharesOf([0, -5])).toEqual([null, null])
  expect(yuan(-123_456)).toBe('−¥1,235')
})

it('notices when a ratio moved', () => {
  expect(moved({ months: 4 }, { months: 5 }, 0.25)).toBe(false)
  expect(moved({ months: 4 }, { months: 5.1 }, 0.25)).toBe(true)
  expect(moved({ months: 4 }, { months: 2.9 }, 0.25)).toBe(true)
  expect(moved({ months: 4 }, { share: 4 }, 0.25)).toBe(true)
})

it('sends ids, neutral types and ratios only', () => {
  const secret = { name: '赵合成的银行卡 6222', id: 'bank:合成银行:6222' }
  const more = {
    accounts: [account(88_123_456, { ...secret, group: 'bank' }), account(12_345_678, { ...secret, group: 'bank', part: 'broker' as const }), account(-77_654_321, { ...secret, part: 'debt' as const })],
    holdings: [holding(40_000_000, 'broad_index', '合成沪深300A', '000311'), holding(30_000_000, 'broad_index', '合成沪深300C', '000312')],
    months: months(i => [line(1_876_543, 'housing', '合成房东'), line(i < 6 ? 98_765 : 198_765, 'subscriptions', '合成商户')], () => 2_345_678),
    deposits: [{ date: '2025-07-01', cents: -12_345_678 }],
  }
  const { findings } = judge(facts(more))
  expect(findings.length).toBeGreaterThan(9)
  const body = JSON.parse(adviceRequest('test-model', findings))
  expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model', 'response_format', 'thinking'])
  expect(body.messages.map((item: { role: string }) => item.role)).toEqual(['system', 'user'])
  // The instructions are the same for every ledger.
  expect(body.messages[0]).toEqual(JSON.parse(adviceRequest('test-model', [])).messages[0])
  const content = JSON.parse(body.messages[1].content)
  expect(Object.keys(content)).toEqual(['findings'])
  const known = Object.keys(pairs)
  expect(Object.keys(meanings).sort()).toEqual([...known].sort())
  for (const text of Object.values(meanings)) expect(text).not.toMatch(/\p{N}/u)
  const types = ['活钱', '货币基金', '定期', '银行卡', '支付平台', '证券账户现金', '信用卡欠款', '指数型基金', '居住支出', '收入', '储蓄率', '固定扣款', '软件订阅', '餐饮']
  for (const item of content.findings) {
    expect(Object.keys(item)).toEqual(['id', 'meaning', 'about', 'ratios'])
    expect(known).toContain(item.id)
    expect(item.meaning).toBe(meanings[item.id])
    for (const type of item.about) expect(types).toContain(type)
    for (const [key, value] of Object.entries(item.ratios)) {
      expect(['months', 'share', 'rate', 'target', 'change', 'count']).toContain(key)
      expect(String(value)).toMatch(key === 'months' ? /^\d+(\.\d)?$/ : key === 'count' ? /^\d$/ : /^-?\d+(\.\d{1,2})?$/)
    }
  }
})

describe('the answer', () => {
  const good = { ids: ['reserve_low'], title: '先补足备用金', reason: '活钱覆盖的时间偏短，遇到急事会比较被动。', step: '每月发工资后先留出一笔固定的钱。', priority: 'high' }
  const read = (...list: object[]) => readSuggestions(JSON.stringify({ suggestions: list }), new Set(['reserve_low', 'housing', 'charge_up', 'single_type', 'a', 'b', 'c', 'd']))
  it('is taken when it follows the rules', () => {
    // An unknown count is no number.
    const vague = { ...good, ids: ['housing'], reason: '几只基金很像，十分集中，留一个就够。' }
    expect(read(good, vague)).toEqual([good, vague])
  })
  it('loses only the suggestion that breaks a rule', () => {
    const other = { ...good, ids: ['housing'] }
    for (const bad of [{ ...other, reason: '多出几万元。' }, { ...other, ids: ['other'] }, { ...other, ids: ['reserve_low'] }, { ...other, ids: ['housing', 'housing'] }, { ...other, amount: 'x' }, 'text', null]) {
      expect(read(good, bad as object)).toEqual([good])
    }
    // What a dropped suggestion rests on is free for another one.
    expect(read({ ...good, title: '只够 2 个月' }, good)).toEqual([good])
  })
  it('may say that charges and spending went up, but not investments', () => {
    const up = { ...good, ids: ['charge_up'], title: '固定扣款上涨' }
    expect(read(up)).toEqual([up])
    for (const ids of [['single_type'], ['charge_up', 'single_type']]) expect(() => read({ ...up, ids })).toThrow()
  })
  it.each(Object.entries({
    'unknown id': [{ ...good, ids: ['other'] }], 'no id': [{ ...good, ids: [] }], 'an id twice': [{ ...good, ids: ['reserve_low', 'reserve_low'] }],
    'six points': ['reserve_low', 'housing', 'a', 'b', 'c', 'd'].map(id => ({ ...good, ids: [id] })), 'no point': [],
    digits: [{ ...good, reason: '只够 2 个月。' }], 'wide digits': [{ ...good, title: '只够２个月' }], 'Chinese numerals': [{ ...good, step: '先存够三个月支出。' }],
    parts: [{ ...good, reason: '占了两成。' }], percent: [{ ...good, reason: '占百分之五。' }], letters: [{ ...good, step: '看看 ETF。' }],
    trade: [{ ...good, step: '卖出这只基金。' }], promise: [{ ...good, reason: '预期收益更高。' }], product: [{ ...good, step: '放进余额宝。' }],
    'another key': [{ ...good, amount: 'x' }], 'another priority': [{ ...good, priority: 'urgent' }], 'long title': [{ ...good, title: '长'.repeat(25) }], 'empty step': [{ ...good, step: ' ' }],
  }))('is rejected with %s', (_, list) => { expect(() => read(...list)).toThrow() })
  it('is rejected when it is no JSON', () => { expect(() => readSuggestions('{"suggestions":[', new Set())).toThrow() })
})
