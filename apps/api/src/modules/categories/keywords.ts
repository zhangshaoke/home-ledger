import { categories } from './taxonomy'

/**
 * Names that say what they are. The first matching line wins, so specific words stand above general ones.
 * A line without a category keeps a name away from the lines below.
 * A legal name such as 某某软件有限公司 says nothing about the shop behind it and is left to the AI.
 */
const table: [words: RegExp, category: string][] = [
  [/宠物|动物|充电宝|怪兽充电|街电/, ''],
  [/停车|加油|充电|洗车|汽修|汽车(?:美容|维修|保养)/, '用车'],
  [/咖啡|奶茶|茶饮/, '咖啡茶饮'],
  [/便利店|超市/, '日用百货'],
  [/餐(?![具桌椅巾盒])|食堂|饭店|饭馆|面馆|面庄|火锅|烧烤|烤肉|小吃|麻辣烫|饺子|包子|米线/, '正餐'],
  [/水果|生鲜|菜市场|农贸市场|粮油/, '食材'],
  [/药房|药店/, '药品'],
  [/医院|诊所|卫生院|卫生服务中心|口腔|门诊/, '医院诊所'],
  [/理发|美发|美容|美甲/, '美容美发'],
  [/酒店|民宿|宾馆|客栈/, '酒店旅游'],
  [/索道|景区|文旅|文化旅游|博物馆|影城|影院|书店/, '文化休闲'],
  [/健身|瑜伽|游泳|体育馆|羽毛球/, '运动户外'],
  [/地铁|轨道交通|公交|铁路/, '公共交通'],
  [/出租车|网约车|打车/, '打车'],
  [/幼儿园|培训|驾校/, '教育培训'],
  [/物业/, '物业费'],
  [/燃气/, '燃气费'],
  [/自来水|水务/, '水费'],
  [/供电|电力公司|国家电网/, '电费'],
  [/基金会|慈善/, '公益捐赠'],
  [/服饰|服装/, '服饰装扮'],
  [/家具|家居/, '家居家装'],
  [/setapp|软件(?!.*公司)/, '软件服务'],
]

const ids = new Map(categories.filter(root => root.kind === 'expense')
  .flatMap(root => root.children.map(child => [child.name, child.id] as const)))
for (const [, name] of table) if (name && !ids.has(name)) throw new Error('Unknown category in the keyword table')

/** Expense category for a name, decided on this machine. */
export function keywordCategory(name: string) {
  const text = name.normalize('NFKC').toLowerCase().replace(/\s/g, '')
  return ids.get(table.find(([words]) => words.test(text))?.[1] ?? '') ?? null
}
