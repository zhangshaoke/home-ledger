import { onlySpending, type Finding } from './findings'
import { limits } from './limits'

export interface Suggestion { ids: string[]; title: string; reason: string; step: string; priority: 'high' | 'medium' | 'low' }
export const maxSuggestions = 5
const lengths = { title: 24, reason: 160, step: 100 }

/** What each finding says, the same for every ledger. The page shows it before anything is sent. */
export const meanings: Record<string, string> = {
  reserve_low: '活钱只够应付较短时间的平时支出。months 是够用的月数。',
  reserve_high: '活钱远多于备用需要，about 是钱所在的地方。months 是按平时支出够用的月数，share 是活钱占全部资产的比例。',
  idle_cash: '银行卡活期里的钱超出备用需要，活期几乎没有利息。months 是够用的月数，share 是占全部资产的比例。',
  broker_cash: '证券账户里有还没有投资的现金，几乎没有收益。share 是占全部资产的比例。',
  card_debt: '信用卡等欠款和活钱相比偏高。share 是欠款除以活钱。',
  single_holding: '一个持仓的占比很高。share 是占全部持仓的比例。',
  single_type: '投资集中在一种类型。share 是占全部持仓的比例。',
  same_index: '多只基金跟踪同一个指数，分开持有没有更分散。count 是基金的数量，share 是占全部持仓的比例。',
  deposit_ended: '定期存款已经到期，钱已经回到银行卡活期，没有再存入，也不会自动续存。months 是这笔钱相当于平时支出的月数。',
  housing: '居住支出占收入的比例偏高。share 是居住支出占收入的比例。',
  savings_rate: '储蓄率低于自己定的目标。储蓄率是收入减去支出后剩下的比例。rate 是现在的储蓄率，target 是目标。',
  savings_drop: '最近几个月的储蓄率比之前低。rate 是最近的储蓄率，change 是变化。',
  category_up: 'about 里的支出分类在最近一个完整的月份比之前的月平均多。count 是分类的数量，change 是多出的比例，share 是这些分类占平时支出的比例。',
  charge_up: '每月固定扣款涨价了。count 是涨价的项数，change 是涨价的比例。',
  recurring: '居住以外的每月固定扣款占支出的比例偏高。count 是项数，share 是占平时支出的比例，不是占收入的比例。',
}

const system = [
  'You help the owner of a household ledger. The app has already calculated what stands out. You receive only finding ids, their fixed meaning, neutral types and ratios.',
  `meaning says what a finding is. Add no other facts. months is a number of months and stops at ${limits.manyMonths}, which stands for that many or more. share, rate, target and change are fractions, count is a number of items.`,
  'Rank the findings by how much they matter and write short advice in Simplified Chinese. Findings that belong together become one suggestion. When they matter equally, where the money lies comes before what is spent.',
  `Return at most ${maxSuggestions} suggestions as json: {"suggestions":[{"ids":["reserve_low"],"title":"…","reason":"…","step":"…","priority":"high"}]}`,
  `ids are the findings a suggestion rests on, each used once. title has at most ${lengths.title} characters, reason ${lengths.reason}, step ${lengths.step}. step is one concrete thing to do. priority is high, medium or low.`,
  'Write no numbers at all, neither digits nor Chinese numerals with a unit such as 三个月 or 两成. The app shows the exact figures beside your text.',
  'Write no Latin letters. Name no product, brand, bank, app or security. Predict no return or price. Never tell the owner to buy or sell.',
].join('\n')

/** The complete body of the request. The page shows it as it is. */
export function adviceRequest(model: string, findings: Finding[]) {
  const content = { findings: findings.map(({ id, about, ratios }) => ({ id, meaning: meanings[id], about,
    ratios: Object.fromEntries(Object.entries(ratios).map(([key, value]) => [key, Number(value.toFixed(key === 'months' ? 1 : 2))])) })) }
  return JSON.stringify({
    model,
    messages: [{ role: 'system', content: system }, { role: 'user', content: JSON.stringify(content) }],
    response_format: { type: 'json_object' }, thinking: { type: 'disabled' }, max_tokens: 2048,
  })
}

const forbidden = [
  // Digits of every script, and Chinese numerals that count something.
  /\p{N}/u, /百分之|一半|过半|翻倍/u,
  /[零〇两二三四五六七八九十百千万亿]+(?:多|来|几)?\s*(?:个|成|倍|元|块|年|月|天|周|笔|只|项|类|张|种|万|亿)/u, /一(?:成|倍|年|元)/u,
  // Codes, links and product names.
  /[A-Za-zＡ-Ｚａ-ｚ]/u, /余额宝|零钱通|理财通|朝朝宝|国债|逆回购|支付宝|微信|招商|招行|广发/u,
  // Orders to trade and promises.
  /买入|买进|购买|申购|认购|赎回|卖出|卖掉|加仓|减仓|清仓|建仓|抄底|定投|推荐/u, /年化|保本|稳赚|预期收益|预计收益|收益率|会涨|会跌|跑赢/u,
]
/** Fine for charges and spending. About an investment it would be a forecast. */
const movement = /上涨|下跌/u
const clean = (value: unknown, length: number): value is string => typeof value === 'string' && value.trim().length > 0 &&
  [...value].length <= length && !/\p{Cc}/u.test(value) && !forbidden.some(pattern => pattern.test(value.normalize('NFKC')))
const hasKeys = (value: unknown, keys: string[]): value is Record<string, unknown> => typeof value === 'object' && value !== null &&
  !Array.isArray(value) && Object.keys(value).sort().join() === [...keys].sort().join()

/** A suggestion that breaks a rule is left out. The answer fails when its structure is wrong or nothing is left. */
export function readSuggestions(text: string, known: Set<string>): Suggestion[] {
  const answer: unknown = JSON.parse(text)
  if (!hasKeys(answer, ['suggestions']) || !Array.isArray(answer.suggestions) || answer.suggestions.length > maxSuggestions) throw new Error('Invalid advice')
  const used = new Set<string>()
  const suggestions = answer.suggestions.flatMap((item: unknown): Suggestion[] => {
    if (!hasKeys(item, ['ids', 'title', 'reason', 'step', 'priority'])) return []
    const { ids, title, reason, step, priority } = item
    if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length || !ids.every((id): id is string => typeof id === 'string' && known.has(id) && !used.has(id)) ||
        !clean(title, lengths.title) || !clean(reason, lengths.reason) || !clean(step, lengths.step) ||
        !onlySpending(ids) && movement.test((title + reason + step).normalize('NFKC')) ||
        priority !== 'high' && priority !== 'medium' && priority !== 'low') return []
    for (const id of ids) used.add(id)
    return [{ ids, title, reason, step, priority }]
  })
  if (!suggestions.length) throw new Error('Invalid advice')
  return suggestions
}
