import type { CategoryKind, CategoryNode, UtilityKind } from '@ledger/shared'

function category(id: string, name: string, kind: CategoryKind, children: string[], fixed = false): CategoryNode {
  return { id, name, kind, fixed, children: children.map((name, i) => ({
    id: `${id}-${i + 1}`, name, kind, fixed, children: [],
  })) }
}

export const categories = [
  category('housing', '居住缴费', 'expense', ['房租房贷', '暖气费', '物业费', '电费', '燃气费', '水费', '话费'], true),
  category('food', '餐饮', 'expense', ['正餐', '咖啡茶饮', '外卖', '食材']),
  category('shopping', '购物消费', 'expense', ['日用百货', '服饰装扮', '数码电器', '家居家装']),
  category('leisure', '娱乐休闲', 'expense', ['文化休闲', '运动户外', '酒店旅游']),
  category('transport', '交通出行', 'expense', ['公共交通', '打车', '用车', '加油']),
  category('subscriptions', '软件订阅', 'expense', ['软件服务', '影音会员', '云服务'], true),
  category('services', '生活服务', 'expense', ['美容美发', '教育培训', '公共服务', '手续费']),
  category('social', '人情社交', 'expense', ['红包礼金', '请客聚会', '公益捐赠']),
  category('health', '医疗健康', 'expense', ['医院诊所', '药品', '保险']),
  category('work', '工作收入', 'income', ['工资', '报销', '奖金']),
  category('other-income', '其他收入', 'income', ['利息', '礼金', '其他', '公积金']),
  category('transfer', '账户互转', 'transfer', ['转入转出', '信用还款', '还贷款本金']),
]

/** Only the owner chooses it, for a single expense row. The row then counts as a transfer. */
export const loanPrincipal = 'transfer-3'

export const utilityCategories: Record<UtilityKind, string> = { electricity: 'housing-4', gas: 'housing-5', water: 'housing-6', phone: 'housing-7', fuel: 'transport-4' }

export const nodes = new Map(categories.flatMap(root =>
  [root, ...root.children].map(node => [node.id, { ...node, root }] as const)))

const provider = new Map([
  ...[...nodes.values()].filter(node => node.kind === 'expense').map(node => [node.name, node.id] as const),
  ['餐饮美食', 'food'], ['住房物业', 'housing'], ['充值缴费', 'housing'],
  ['转账红包', 'social-1'], ['微信红包', 'social-1'], ['爱车养车', 'transport-3'],
])
const providerIncome = new Map([['理财收益', 'other-income-1'], ['收入', 'other-income-3']])
export const providerCategory = (kind: CategoryKind, value: string | null) => {
  if (kind === 'transfer') return 'transfer'
  if (!value) return null
  if (kind === 'expense') return provider.get(value) ?? null
  return providerIncome.get(value) ?? [...nodes.values()].find(node => node.kind === kind && node.name === value)?.id ?? null
}

export const categoryKind = (kind: string): CategoryKind =>
  kind === 'income' ? 'income' : kind === 'transfer' ? 'transfer' : 'expense'
