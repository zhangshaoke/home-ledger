import type { AdviceFigure, AdviceLink, AdvicePoint } from '@ledger/shared'
import { merchantKey } from '../categories/merchants'
import { nodes } from '../categories/taxonomy'
import { shiftDay } from '../investments/dates'
import { monthOffset } from '../metrics/metrics.service'
import { partNames, type Facts, type Line, type MonthFact, type RecordedCharge } from './facts'
import { limits } from './limits'

export type Ratio = 'months' | 'share' | 'rate' | 'target' | 'change' | 'count'
/** about and ratios are all the AI ever learns about a finding. Everything else stays in the app. */
export interface Finding extends Omit<AdvicePoint, 'ids' | 'source'> {
  id: string
  about: string[]
  ratios: Partial<Record<Ratio, number>>
}
export interface Judgement {
  findings: Finding[]
  skipped: { title: string; reason: string }[]
  gaps: { text: string; href: string }[]
}

export const yuan = (cents: number) => `${cents < 0 ? '−' : ''}¥${Math.round(Math.abs(cents) / 100).toLocaleString('zh-CN')}`
const percent = (rate: number) => `${Number((rate * 100).toFixed(1))}%`
const number = (value: number) => String(Number(value.toFixed(1)))
const monthName = (month: string) => `${Number(month.slice(5, 7))}月`
const dayName = (date: string) => `${monthName(date)}${Number(date.slice(8, 10))}日`
const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
const mean = (values: number[]) => sum(values) / values.length
function median(values: number[]) {
  const sorted = [...values].sort((a, b) => a - b)
  const middle = sorted.length >> 1
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}
const amount = (label: string, value: number): AdviceFigure => ({ label, value: Math.round(value), unit: 'cents' })
const figure = (label: string, value: number, unit: AdviceFigure['unit']): AdviceFigure => ({ label, value, unit })
const accountLink = (id: string, name: string): AdviceLink => ({ label: name, href: '/accounts/' + encodeURIComponent(id) })
const investments: AdviceLink = { label: '查看投资', href: '/investments' }
const rows = (category: string, month: string): AdviceLink =>
  ({ label: `${monthName(month)}${nodes.get(category)!.name}流水`, href: `/transactions?category=${category}&month=${month}` })

/** Large payments that come in one month only, with their refunds. They are no part of a usual month. */
export function oneOffs(months: MonthFact[]) {
  const usual = median(months.map(({ lines }) => sum(lines.map(line => line.cents))))
  const { share, similar } = limits.oneOff
  const found = months.flatMap(({ month, lines }) => lines.filter(line => usual > 0 && line.cents >= usual * share &&
    !months.some(other => other.month !== month && other.lines.some(item => item.category === line.category
      && Math.abs(item.cents - line.cents) <= line.cents * similar))))
  const ids = new Set(found.map(line => line.id))
  return { found, ids, isOneOff: (line: Line) => ids.has(line.id) || line.parentId !== null && ids.has(line.parentId) }
}

/** The average of complete months without their one-offs. Null when there are too few months to know what is usual. */
export function usualSpending(months: MonthFact[]) {
  if (months.length < limits.minMonths) return null
  const { found, isOneOff } = oneOffs(months)
  const cents = mean(months.map(({ lines }) => sum(lines.filter(line => !isOneOff(line)).map(line => line.cents))))
  return { cents, oneOffCents: sum(found.map(line => line.cents)) }
}

const indexes: [string, RegExp][] = [
  ['沪深300', /沪深300/], ['中证A500', /A500/i], ['中证500', /中证500/], ['中证1000', /中证1000/], ['上证50', /上证50/], ['创业板', /创业板/],
  ['科创50', /科创(?:板)?50/], ['纳斯达克100', /纳斯达克|纳指/], ['标普500', /标普500/], ['恒生科技', /恒生科技/], ['恒生指数', /恒生指数/],
  ['中证红利', /中证红利/], ['中证白酒', /中证白酒/],
]

/** Charges only show in a row of complete months. */
export function canSeeCharges(months: MonthFact[]) {
  const recent = months.slice(-limits.charge.months)
  return recent.length === limits.charge.months && recent[0].month === monthOffset(recent[recent.length - 1].month, 1 - recent.length)
}

/** Charges of the same size, once in each of the last months. The price may have changed once. */
export function repeatedCharges(months: MonthFact[]) {
  if (!canSeeCharges(months)) return []
  const recent = months.slice(-limits.charge.months)
  const merchants = new Map<string, Line[][]>()
  recent.forEach(({ lines }, index) => {
    for (const line of lines) {
      const key = merchantKey(line.name)
      if (!key) continue
      const list = merchants.get(key) ?? recent.map(() => [])
      list[index].push(line)
      merchants.set(key, list)
    }
  })
  const same = (a: number, b: number) => Math.abs(a - b) <= Math.abs(b) * limits.charge.same
  return [...merchants.values()].flatMap(list => {
    if (list.some(lines => lines.length !== 1 || lines[0].cents <= 0)) return []
    const lines = list.map(([line]) => line)
    const before = lines[0].cents
    const now = lines[lines.length - 1].cents
    const change = lines.findIndex(line => !same(line.cents, before))
    // Two equal charges are needed to know the old price.
    if (change === 1 || change > 0 && lines.slice(change).some(line => !same(line.cents, now))) return []
    // A charge has its name from a row that is shown, if there is one.
    const { id, name, hidden } = [...lines].reverse().find(line => !line.hidden) ?? lines[lines.length - 1]
    return [{ id, name, hidden, category: lines[lines.length - 1].category, before, now }]
  })
}

/** Charges the statements show and charges the owner entered. One that is both counts once, as the statements show it. */
export function fixedCharges(months: MonthFact[], recorded: RecordedCharge[]) {
  const seen = repeatedCharges(months)
  const matches = new Map<string, (typeof seen)[number]>()
  // By name first, so that an equal amount does not take the charge of another one.
  for (const fits of [
    (charge: RecordedCharge, item: (typeof seen)[number]) => merchantKey(charge.name) === merchantKey(item.name),
    (charge: RecordedCharge, item: (typeof seen)[number]) => charge.currency === 'CNY' && charge.cents === item.now,
  ]) for (const charge of recorded) {
    const taken = [...matches.values()]
    const match = charge.yearly || matches.has(charge.id) ? undefined : seen.find(item => !taken.includes(item) && fits(charge, item))
    if (match) matches.set(charge.id, match)
  }
  const all = [
    ...seen.map(item => ({ category: item.category, cents: item.now,
      hidden: item.hidden && !recorded.some(charge => !charge.hidden && matches.get(charge.id) === item) })),
    ...recorded.filter(charge => !matches.has(charge.id) && charge.currency === 'CNY').map(({ category, cents, yearly, hidden }) => ({ category, cents: yearly ? cents / 12 : cents, hidden })),
  ]
  const total = (items: typeof all) => ({ count: items.length, shown: items.filter(item => !item.hidden).length, cents: sum(items.map(item => item.cents)) })
  return { seen, matches, total: total(all), withoutHousing: total(all.filter(item => item.category !== 'housing')) }
}

export function judge(facts: Facts): Judgement {
  const { accounts, holdings, months, distribution, sources, today } = facts
  const findings: Finding[] = []
  const skipped: Judgement['skipped'] = []
  const gaps: Judgement['gaps'] = []
  const skip = (title: string, reason: string) => { skipped.push({ title, reason }) }
  const names = (items: { name: string }[]) => items.map(item => item.name).join('、')

  const unfilled = accounts.filter(account => !account.filled)
  if (unfilled.length) gaps.push({ text: `${names(unfilled)}没填余额`, href: '/accounts' })
  const unpriced = accounts.filter(account => account.filled && account.cents === null)
  if (unpriced.length) gaps.push({ text: `${names(unpriced)}没有人民币金额`, href: '/import' })
  for (const source of sources) {
    if (source.behind) gaps.push({ text: `${source.name}账单只到${dayName(source.to)}`, href: '/import' })
    if (source.missing.length) gaps.push({ text: `${source.name}账单缺${source.missing.map(monthName).join('、')}`, href: '/import' })
  }
  const noPrice = holdings.filter(holding => holding.marketValue.cents === null)
  if (noPrice.length) gaps.push({ text: `${noPrice.length} 个持仓没有价格`, href: '/investments' })
  if (!holdings.some(holding => holding.type === 'stock')) gaps.push({ text: '账本里没有登记股票，如有请补上', href: '/investments' })
  if (facts.foreignRows) gaps.push({ text: `${facts.foreignRows} 笔外币收支没有计入`, href: '/import' })
  if (facts.unresolvedRows) gaps.push({ text: `${facts.unresolvedRows} 笔流水待核对，没有计入`, href: '/import' })

  const enough = months.length >= limits.minMonths
  const tooFew = `完整的月份只有 ${months.length} 个，至少要 ${limits.minMonths} 个`
  const special = oneOffs(months)
  const regular = months.map(({ month, income, lines }) => ({ month, income, lines: lines.filter(line => !special.isOneOff(line)) }))
  const spending = regular.map(({ lines }) => sum(lines.map(line => line.cents)))
  const usual = usualSpending(months)?.cents ?? 0
  const monthly = amount('平时每月支出', usual)
  const oneOffNote = special.found.length ? [`每月支出不含一次性付款 ${yuan(sum(special.found.map(line => line.cents)))}。`] : []

  const filledCents = (part: string) => sum(accounts.filter(account => account.part === part && account.filled).map(account => account.cents ?? 0))
  const partCents = (key: string) => distribution.parts.find(part => part.key === key)?.cents ?? 0
  const unknown = (part: string) => accounts.filter(account => account.part === part && (!account.filled || account.cents === null))
  const unknownNote = (items: { name: string }[]) => items.length ? [`没有算入${names(items)}。`] : []
  // Cash in a securities account can be used at any time too.
  const isReady = ({ part }: { part: string }) => part === 'ready' || part === 'broker'
  const ready = filledCents('ready') + filledCents('broker')
  // The distribution shows 活钱 without that cash, so the sum has another name.
  const everything = '随时能用的钱'
  const readyName = partCents('broker') ? everything : partNames.ready
  const missingReady = [...unknown('ready'), ...unknown('broker')]

  // Reserve
  if (!enough) skip('活钱够用多久', tooFew)
  else if (usual <= 0) skip('活钱够用多久', '还没有支出记录')
  else {
    const reserve = ready + partCents('money')
    const covered = reserve / usual
    const name = partCents('money') ? everything : readyName
    const about = [partNames.ready, ...(['broker', 'money'] as const).filter(partCents).map(key => partNames[key])]
    const lasts = covered > limits.manyMonths ? '两年以上' : `${number(covered)} 个月`
    const enoughFor: AdviceFigure = { ...figure('够用', covered, 'months'), ...(covered > limits.manyMonths && { text: lasts }) }
    const held = accounts.filter(account => isReady(account) && account.filled && (account.cents ?? 0) > 0).sort((a, b) => b.cents! - a.cents!)
    const cards = held.filter(account => account.group === 'bank' && account.part === 'ready')
    const bank = sum(cards.map(account => account.cents!))
    const extra = (cents: number) => amount(`超过 ${limits.bankMonths} 个月支出的部分`, cents - usual * limits.bankMonths)
    if (covered < limits.reserveLowMonths) {
      // An account without a balance could hold the rest.
      if (missingReady.length) skip('活钱够用多久', `${names(missingReady)}没有余额`)
      else findings.push({ id: 'reserve_low', priority: 'high', title: '应急的活钱偏少', about, ratios: { months: covered }, notes: oneOffNote,
        reason: `${name}有 ${yuan(reserve)}，按平时支出够用 ${lasts}，常见建议是 3 到 6 个月。`,
        step: '先把每月结余留作活钱，存够三个月支出再安排别的用途。', figures: [amount(name, reserve), monthly, enoughFor], links: [{ label: '查看账户', href: '/accounts' }] })
    } else if (covered > limits.reserveHighMonths) {
      const inGroup = (group: string) => sum(held.filter(account => account.part === 'ready' && account.group === group).map(account => account.cents!))
      const places = [amount('银行卡', bank), amount('支付平台', inGroup('platform')), amount('信用卡溢缴款', inGroup('credit')),
        amount(partNames.broker, partCents('broker')), amount(partNames.money, partCents('money'))].filter(place => place.value > 0)
      const several = places.length > 1
      findings.push({ id: 'reserve_high', priority: 'medium', title: '活钱远多于备用需要', about: places.map(place => place.label),
        ratios: { months: Math.min(covered, limits.manyMonths), share: reserve / distribution.assetsCents },
        reason: `${name}有 ${yuan(reserve)}，${several ? `其中${places.map(place => `${place.label} ${yuan(place.value)}`).join('、')}` : `都在${places[0].label}`}。按平时支出够用${covered > limits.manyMonths ? '' : ' '}${lasts}，常见建议是 3 到 6 个月。`,
        step: '留出半年支出和近期要用的钱，多出的部分比较一下定期等低风险的存法。',
        figures: [amount(name, reserve), ...(several ? places : []), monthly, enoughFor, extra(reserve)],
        links: [...held.slice(0, 3).map(account => accountLink(account.id, account.name)), { label: '查看账户', href: '/accounts' }], notes: [...oneOffNote, ...unknownNote(missingReady)] })
    } else if (bank / usual > limits.bankMonths) findings.push({ id: 'idle_cash', priority: 'medium', title: '银行卡里闲钱较多', about: ['银行卡'],
      ratios: { months: bank / usual, share: bank / distribution.assetsCents },
      reason: `银行卡里有 ${yuan(bank)}，活期几乎没有利息。留足 ${limits.bankMonths} 个月支出后，还多 ${yuan(bank - usual * limits.bankMonths)}。`,
      step: '算好近期要用的钱，多出的部分比较一下定期等低风险的存法。', figures: [amount('银行卡活期', bank), monthly, extra(bank)],
      links: cards.slice(0, 3).map(account => accountLink(account.id, account.name)), notes: [...oneOffNote, ...unknownNote(missingReady.filter(account => account.group === 'bank'))] })
  }

  // Cash that waits for an investment
  const waiting = partCents('broker')
  if (waiting / distribution.assetsCents > limits.brokerShare) findings.push({ id: 'broker_cash', priority: 'medium', title: '证券账户里的现金在等投资', about: [partNames.broker],
    ratios: { share: waiting / distribution.assetsCents }, reason: `证券账户里有 ${yuan(waiting)} 现金，占全部资产的 ${percent(waiting / distribution.assetsCents)}，没有投资的时候几乎没有收益。`,
    step: '想好近期要投资多少，其余的转到有利息的地方。', figures: [amount(partNames.broker, waiting), figure('占全部资产', waiting / distribution.assetsCents, 'rate')],
    links: accounts.filter(account => account.part === 'broker').map(account => accountLink(account.id, account.name)), notes: unknownNote([...unfilled, ...unpriced]) })

  // Card debt
  const debt = -filledCents('debt')
  const missingDebt = unknown('debt')
  if (debt > 0 && missingReady.length) skip('信用卡欠款', `${names(missingReady)}没有余额`)
  else if (debt > 0 && (ready <= 0 || debt / ready > limits.cardDebtShare)) {
    const share = ready > 0 ? debt / ready : 1
    findings.push({ id: 'card_debt', priority: 'high', title: '欠款占活钱的比例高', about: ['信用卡欠款', partNames.ready], ratios: { share },
      reason: `信用卡等欠款 ${yuan(debt)}，${readyName} ${yuan(ready)}${ready > 0 ? `，欠款相当于后者的 ${percent(share)}` : ''}。`,
      step: '先备好还款日要付的钱，还清前少用信用卡。', figures: [amount('欠款', debt), amount(readyName, ready), ...(ready > 0 ? [figure(`欠款相当于${readyName}`, share, 'rate')] : [])],
      links: accounts.filter(account => account.part === 'debt' && account.filled && (account.cents ?? 0) < 0).map(account => accountLink(account.id, account.name)),
      notes: [...unknownNote(missingDebt), ...sources.filter(source => source.card && source.behind).map(source => `${source.name}账单只到${dayName(source.to)}。`)] })
  } else if (!debt && missingDebt.length) skip('信用卡欠款', `${names(missingDebt)}没有余额`)

  // Investments
  const held = holdings.filter(holding => (holding.marketValue.cents ?? 0) > 0).map(holding => ({ ...holding, cents: holding.marketValue.cents! }))
  const invested = sum(held.map(holding => holding.cents))
  if (noPrice.length) skip('投资是否过于集中', `${noPrice.length} 个持仓没有价格`)
  else if (invested > 0 && invested / distribution.assetsCents >= limits.investedShare) {
    const total = amount('全部持仓', invested)
    const securities = new Map<string, { name: string; type: string; cents: number }>()
    for (const { code, name, type, cents } of held) {
      const key = (type === 'stock' ? 'stock:' : 'fund:') + code
      securities.set(key, { name, type, cents: (securities.get(key)?.cents ?? 0) + cents })
    }
    const single = [...securities.values()].filter(item => item.type !== 'money'
      && item.cents / invested > (item.type === 'stock' ? limits.singleStockShare : limits.singleFundShare)).sort((a, b) => b.cents - a.cents)[0]
    if (single) {
      const share = single.cents / invested
      findings.push({ id: 'single_holding', priority: 'medium', title: '一个持仓占比很高', about: [partNames[single.type as 'stock']], ratios: { share },
        reason: `「${single.name}」有 ${yuan(single.cents)}，占全部持仓的 ${percent(share)}，它的涨跌基本决定整体结果。`,
        step: '想好单个持仓最多占多少，以后新投入的钱优先放到别的类型。', figures: [amount(single.name, single.cents), total, figure(`${single.name}占比`, share, 'rate')], links: [investments], notes: [] })
    }
    const types = new Map<string, number>()
    for (const { type, cents } of held) types.set(type, (types.get(type) ?? 0) + cents)
    const [type, value] = [...types].filter(([type]) => type !== 'money').sort((a, b) => b[1] - a[1])[0] ?? []
    if (type && value! / invested > limits.typeShare) {
      const name = partNames[type as 'stock']
      const share = value! / invested
      findings.push({ id: 'single_type', priority: 'low', title: '投资集中在一种类型', about: [name], ratios: { share },
        reason: `${name}有 ${yuan(value!)}，占全部持仓的 ${percent(share)}。`,
        step: '确认这个比例是自己想要的，不是的话在以后的投入里慢慢调整。', figures: [amount(name, value!), total, figure(`${name}占比`, share, 'rate')], links: [investments], notes: [] })
    }
    const same = indexes.map(([target, pattern]) => {
      const funds = held.filter(holding => holding.type !== 'stock' && pattern.test(holding.name))
      return { target, funds, count: new Set(funds.map(fund => fund.code)).size, cents: sum(funds.map(fund => fund.cents)) }
    }).filter(group => group.count > 1 && group.cents / invested >= limits.sameIndexShare).sort((a, b) => b.cents - a.cents)[0]
    if (same) findings.push({ id: 'same_index', priority: 'low', title: '几只基金跟踪同一个指数', about: ['指数型基金'], ratios: { count: same.count, share: same.cents / invested },
      reason: `${names(same.funds.map(fund => ({ name: `「${fund.name}」` })))}都跟踪${same.target}，合计 ${yuan(same.cents)}，分开持有并没有更分散。`,
      step: '比较它们的费率，看有没有必要都留着。', figures: [figure('同一指数的基金', same.count, 'count'), amount('同一指数合计', same.cents), figure('同一指数占比', same.cents / invested, 'rate')], links: [investments], notes: [] })
  }

  // Deposits that ended
  const from = shiftDay(today, -limits.deposit.days)
  const back = -sum(facts.deposits.filter(leg => leg.date >= from && leg.date <= today).map(leg => leg.cents))
  if (back > 0 && !enough) skip('到期的定期', tooFew)
  else if (back > 0 && usual > 0 && back / usual >= limits.deposit.months) findings.push({ id: 'deposit_ended', priority: 'medium', title: '定期到期后还没安排', about: [partNames.deposit], ratios: { months: Math.min(back / usual, limits.manyMonths) },
    reason: `最近 ${limits.deposit.days} 天有 ${yuan(back)} 定期转回银行卡，没有再存入。`,
    step: '决定这笔钱近期用不用，不用的话重新选一个期限。', figures: [amount('转回的定期', back), monthly],
    links: accounts.filter(account => account.part === 'deposit').map(account => accountLink(account.id, account.name)), notes: [] })

  // Income and spending
  const income = sum(regular.map(month => month.income))
  if (!enough) skip('居住支出、储蓄率和支出变化', tooFew)
  else {
    if (income <= 0) skip('居住支出和储蓄率', '还没有收入记录')
    else {
      const monthlyIncome = amount('平均每月收入', income / months.length)
      const housing = sum(regular.flatMap(month => month.lines.filter(line => line.category === 'housing').map(line => line.cents)))
      const last = months[months.length - 1].month
      if (housing / income > limits.housingShare) findings.push({ id: 'housing', priority: 'high', title: '居住支出占收入过半', about: ['居住支出', '收入'], ratios: { share: housing / income },
        reason: `每月居住支出约 ${yuan(housing / months.length)}，占收入的 ${percent(housing / income)}。银行发放房贷时以 50% 为上限。`,
        step: '列出房租或房贷、物业和水电，看看哪一项能谈价或更换。', figures: [amount('平均每月居住支出', housing / months.length), monthlyIncome, figure('占收入', housing / income, 'rate')],
        links: [rows('housing', last)], notes: [] })
      const rate = (income - sum(spending)) / income
      const target = facts.savingsTarget
      if (rate < target) findings.push({ id: 'savings_rate', priority: rate < 0 ? 'high' : 'medium', title: rate < 0 ? '支出超过收入' : '储蓄率低于目标', about: ['储蓄率'], ratios: { rate, target },
        reason: `近 ${months.length} 个完整月份的储蓄率是 ${percent(rate)}，你的目标是 ${percent(target)}。`,
        step: '发工资后先把要存的部分转走，再用剩下的安排开支。', figures: [monthlyIncome, monthly, figure('储蓄率', rate, 'rate'), figure('目标', target, 'rate')],
        links: [{ label: '查看支出分类', href: `/transactions/categories?month=${last}` }], notes: oneOffNote })
      const rates = regular.map((month, i) => month.income > 0 ? (month.income - spending[i]) / month.income : null)
      if (months.length === limits.window && rates.every(value => value !== null)) {
        const half = limits.window / 2
        const [before, now] = [median(rates.slice(0, half) as number[]), median(rates.slice(half) as number[])]
        // Compared in thousandths, so a drop of exactly the limit does not depend on binary fractions.
        if (Math.round((before - now) * 1000) > limits.savingsDrop * 1000) findings.push({ id: 'savings_drop', priority: 'medium', title: '储蓄率在下降', about: ['储蓄率'], ratios: { rate: now, change: now - before },
          reason: `最近 ${half} 个月的储蓄率约 ${percent(now)}，之前 ${half} 个月约 ${percent(before)}。`,
          step: '对比两段时间的支出分类，找出多出来的是哪几类。', figures: [figure(`最近 ${half} 个月`, now, 'rate'), figure(`之前 ${half} 个月`, before, 'rate')],
          links: [{ label: '查看支出分类', href: `/transactions/categories?month=${last}` }], notes: oneOffNote })
      }
    }

    const last = regular[regular.length - 1]
    const earlier = regular.slice(0, -1)
    const inCategory = (month: MonthFact, category: string) => sum(month.lines.filter(line => line.category === category).map(line => line.cents))
    const usualIncome = median(regular.map(month => month.income))
    const grown = [...nodes.values()].filter(node => node.kind === 'expense' && node.root.id === node.id).map(node => {
      const now = inCategory(last, node.id)
      const average = mean(earlier.map(month => inCategory(month, node.id)))
      return { node, now, average, more: now - average }
    }).filter(({ average, more }) => average > 0 && more / average > limits.category.growth && more / usual >= limits.category.share
      && more >= usualIncome * limits.category.income).sort((a, b) => b.more - a.more)
    if (grown.length) {
      const [now, average, more] = (['now', 'average', 'more'] as const).map(key => sum(grown.map(item => item[key])))
      const shown = grown.slice(0, 3)
      findings.push({ id: 'category_up', priority: 'medium', title: `${grown.length > 2 ? '几类支出' : grown.map(item => item.node.name).join('和')}比平时多`,
        about: grown.map(item => item.node.name), ratios: { count: grown.length, change: more / average, share: now / usual },
        reason: `${monthName(last.month)}${shown.map(item => `${item.node.name}支出 ${yuan(item.now)}，之前平均每月 ${yuan(item.average)}`).join('；')}${grown.length > 1 ? `。${grown.length} 类合计多了` : '，多了'} ${yuan(more)}。`,
        step: '看一下这个月的流水，分清是临时花费还是新习惯。',
        figures: [...shown.flatMap(item => [amount(monthName(last.month) + item.node.name, item.now), amount(`${item.node.name}平时每月`, item.average)]), amount('多出', more), figure('多出比例', more / average, 'rate')],
        links: shown.map(item => rows(item.node.id, last.month)), notes: special.found.length ? ['一次性付款没有算入。'] : [] })
    }
  }

  const { seen: charges, withoutHousing: { count, cents: fixedCents } } = fixedCharges(months, facts.charges)
  const dearer = charges.filter(charge => charge.now / charge.before - 1 >= limits.charge.dearer).sort((a, b) => b.now - b.before - a.now + a.before)
  if (dearer.length) {
    const shown = dearer.filter(charge => !charge.hidden).slice(0, 3)
    const before = sum(dearer.map(charge => charge.before))
    const more = sum(dearer.map(charge => charge.now)) - before
    findings.push({ id: 'charge_up', priority: 'low', title: '固定扣款涨价了', about: ['固定扣款'], ratios: { count: dearer.length, change: more / before },
      reason: `${shown.map(({ name, before, now }) => `「${name}」从 ${yuan(before)} 涨到 ${yuan(now)}`).join('，') || `有 ${dearer.length} 项扣款涨价`}${shown.length && dearer.length > shown.length ? '等' : ''}，每年多付 ${yuan(more * 12)}。`,
      step: '看看涨价的服务是否还需要，能否换更便宜的方案。', figures: [figure('涨价的扣款', dearer.length, 'count'), amount('每月多付', more), amount('每年多付', more * 12)],
      links: shown.map(({ name }) => ({ label: name, href: `/transactions?q=${encodeURIComponent(name)}` })), notes: [] })
  }
  const fixed = charges.filter(charge => charge.category !== 'housing' && !charge.hidden)
  if (enough && usual > 0 && fixedCents / usual > limits.recurringShare) {
    findings.push({ id: 'recurring', priority: 'low', title: '固定扣款占比不小', about: ['固定扣款'], ratios: { count, share: fixedCents / usual },
      reason: `居住以外有 ${count} 项固定扣款，每月合计约 ${yuan(fixedCents)}，占平时支出的 ${percent(fixedCents / usual)}。`,
      step: '逐项过一遍，停掉最近没有用到的。', figures: [figure('固定扣款', count, 'count'), amount('每月合计', fixedCents), amount('每年合计', fixedCents * 12)],
      links: fixed.sort((a, b) => b.now - a.now).slice(0, 3).map(({ name }) => ({ label: name, href: `/transactions?q=${encodeURIComponent(name)}` })), notes: [] })
  }

  return { findings: findings.sort((a, b) => order(a.priority, [a.id]) - order(b.priority, [b.id])), skipped, gaps }
}

const spendingIds = new Set(['housing', 'savings_rate', 'savings_drop', 'category_up', 'charge_up', 'recurring'])
export const onlySpending = (ids: string[]) => ids.every(id => spendingIds.has(id))
/** By priority, and where the money lies before what is spent. */
export const order = (priority: Finding['priority'], ids: string[]) => ({ high: 0, medium: 2, low: 4 })[priority] + Number(onlySpending(ids))

/** Whether a ratio moved by more than the given part, or a different kind of ratio is there. */
export function moved(before: Finding['ratios'], now: Finding['ratios'], part: number) {
  const keys = new Set([...Object.keys(before), ...Object.keys(now)] as Ratio[])
  return [...keys].some(key => {
    const [a, b] = [before[key], now[key]]
    return a === undefined || b === undefined || Math.abs(b - a) > Math.abs(a) * part + 1e-9
  })
}
