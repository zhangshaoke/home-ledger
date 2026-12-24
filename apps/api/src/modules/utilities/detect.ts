import type { MeteredKind, UtilityKind } from '@ledger/shared'
import { providerCategory, utilityCategories } from '../categories/taxonomy'

export const meteredKinds: MeteredKind[] = ['electricity', 'water', 'gas', 'phone']
export const utilityKinds: UtilityKind[] = [...meteredKinds, 'fuel']
export const utilityNames: Record<UtilityKind, string> = { electricity: '电费', water: '水费', gas: '燃气费', phone: '话费', fuel: '加油费' }

/** What a payment is for, then who gets it. Fuel, charging a car, buying a stove and broadband are something else. */
const other = /石油|石化|中油|加油|加气|油站|汽油|柴油|充电|电动|宽带|燃气(?:灶|具|热水器|报警|设备|配件)|热水器|购机|合约机/
const purposes: [UtilityKind, RegExp][] = [
  ['electricity', /(?<!充)电费/], ['water', /(?<![酒汽泉热薪])水费/], ['gas', /燃气费|天然气费|煤气费/], ['phone', /话费|手机充值|手机缴费/],
]
const payees: [UtilityKind, RegExp][] = [
  ['electricity', /供电|国家电网|国网|电力(?!工程|设备|器材|科技)/], ['water', /水务|自来水/], ['gas', /燃气|天然气|煤气/],
  ['phone', /中国(?:移动|联通|电信)|(?:移动|联通|电信)(?:通信|公司|营业厅)/],
]
/** A petrol station or a fuel card. What such a station sells beside fuel counts too, services for the car do not. */
const fuel = /(?<!能量|学习|知识|阅读)加油站|加油(?:卡|费|机|款|金|充值|消费|付款|支付|服务)|油站|油卡|团油|汽油|柴油|石油|石化|中海油|中国海油|(?<!集)中油(?!画)|壳牌|道达尔/
const notFuel = /停车|车位|洗车|过路|过桥|通行费|高速费|保险|车险|充电|电动|打赏|赞赏|主播|直播|加油包|润滑|燃气|煤气|液化气|天然气费|物业|(?<!加油)加气|(?:石油|石化|油田)(?:大学|学院|学校|医院|宾馆|酒店|工程|机械|新村|小区)/
const plain = (text: string) => text.normalize('NFKC').toLowerCase().replace(/\s/g, '')

interface Named { counterparty: string; description: string }

/**
 * What a payment on this page is for. Its text comes first. The name of the payee alone only makes 居住缴费 finer
 * or fills an unclear category: another clear one of the provider stays. Petrol stations count whatever the provider says.
 */
export function utilityOf(row: Named & { category?: string | null }, copies: Named[] = []): UtilityKind | null {
  const text = plain(row.description)
  const names = [row, ...copies].map(item => plain(item.counterparty))
  const all = [text, ...names, ...copies.map(item => plain(item.description))]
  const says = (words: RegExp, texts = all) => texts.some(value => words.test(value))
  const provider = providerCategory('expense', row.category ?? null)
  if ((says(fuel) || provider === 'transport-3' && says(/加油/)) && !says(notFuel)) return 'fuel'
  const metered = !says(other)
  const purpose = metered && purposes.find(([, words]) => says(words, [text, ...names]))?.[0]
  if (purpose) return purpose
  if (provider && provider !== 'housing') {
    const kind = utilityKinds.find(kind => utilityCategories[kind] === provider)
    return kind && (kind === 'fuel' ? !says(notFuel) : metered) ? kind : null
  }
  return metered ? payees.find(([, words]) => says(words, names))?.[0] ?? null : null
}
