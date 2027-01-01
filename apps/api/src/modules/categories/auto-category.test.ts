import Database from 'better-sqlite3'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { InboxItem, TransactionView } from '@ledger/shared'
import { checkSchema, connect } from '../../database'
import { unpack } from '../../ingest/archive'
import { csv, row } from '../../ingest/fixtures.test-helper'
import { Imports } from '../../ingest/imports'
import { createIntake } from '../../ingest/intake'
import { cardRow, mail, section } from '../../ingest/parsers/cmb-credit.test-helper'
import { prepareLedger } from '../../ingest/startup'
import { migrate } from '../../migrate'
import { MatchingContributor } from '../inbox/matching-contributor'
import { MetricsService } from '../metrics/metrics.service'
import { bestAnswer, deepSeekJob } from '../settings/ai'
import { dashboardInbox } from './inbox'
import { keywordCategory } from './keywords'
import { merchantKey } from './merchants'
import { allCases, nameStatements } from './names.test-helper'
import { organizationName, personName } from './person-name'
import { nodes } from './taxonomy'

jest.setTimeout(60_000)

type File = [string, Buffer]
/** One answer for each request about a name. The last one repeats. null is unsure. */
type Answers = Record<string, (string | null)[]>
let root: string
let template: string
const open: Awaited<ReturnType<typeof connect>>[] = []

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-auto-category-'))
  template = join(root, 'migrated.db')
  migrate(template)
  const db = new Database(template)
  db.exec('DELETE FROM startup_tasks')
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function ledger(files: File[] = [], source = template) {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(source, join(data, 'ledger.db'))
  const db = await connect(`file:${join(data, 'ledger.db')}`)
  open.push(db)
  const intake = createIntake(db, data)
  const importer = new Imports(db, data, async (name, bytes) => ({ files: await unpack(name, bytes) }), intake.pipeline)
  const inbox = dashboardInbox(db, intake.categories, new MetricsService(db), async () => true)
  const requests: { best: boolean; names: string[] }[] = []
  let body = ''
  const result = {
    db, data, intake, inbox, requests, categories: intake.categories,
    bodies: () => body,
    names: () => [...new Set(requests.flatMap(request => request.names))].sort(),
    upload: async (...list: File[]) => {
      for (const [name, bytes] of list) expect(await importer.upload(name, bytes)).toMatchObject({ status: 'completed' })
    },
    ai: async (answers: Answers = {}) => {
      await db.dashboardSettings.upsert({ where: { id: 1 }, create: { id: 1, aiEnabled: true }, update: { aiEnabled: true } })
      const asked = new Map<string, number>()
      await deepSeekJob(db, { baseUrl: 'https://deepseek.invalid', apiKey: 'fixture-key' }, async (_, init) => {
        body += String(init!.body) + '\n'
        const { messages } = JSON.parse(String(init!.body))
        const names = JSON.parse(messages[1].content) as string[]
        const best = messages[0].content.includes('single best category')
        requests.push({ best, names })
        return Response.json({ choices: [{ message: { content: JSON.stringify({ results: names.map((name, index) => {
          const time = asked.get(name) ?? 0
          asked.set(name, time + 1)
          const list = answers[name] ?? ['food-2']
          const categoryId = list[Math.min(time, list.length - 1)]
          return best ? { index, categoryId } : { index, categoryId, unsure: categoryId === null }
        }) }) } }] })
      }).run()
    },
    rows: async (name: string, kind?: string) => (await intake.categories.byIds((await db.transaction.findMany({
      where: { counterparty: name, kind }, orderBy: { id: 'asc' } })).map(item => item.id))),
    category: async (name: string, kind?: string) => {
      const rows = await result.rows(name, kind)
      expect(rows).not.toHaveLength(0)
      return [...new Set(rows.map(view => view.categoryId))].join()
    },
    items: () => inbox.list(),
    titles: async () => (await inbox.list()).map(item => item.title).sort(),
  }
  await result.upload(...files)
  return result
}

let serial = 0
const wechat = (name: string, kind = '商户消费', more: Parameters<typeof row>[0] = {}) => row({
  id: 'wx-' + ++serial, label: name, kind, method: '零钱',
  status: kind === '商户消费' ? '支付成功' : more.direction === '收入' ? '已存入零钱' : '对方已收钱', ...more,
})
const alipay = (name: string, type = '其他', more: { amount?: string; income?: boolean } = {}) => [
  '2026-01-20 12:00:00', type, name, '', '合成商品', type === '退款' ? '不计收支' : more.income ? '收入' : '支出', more.amount ?? '20.00',
  '账户余额', type === '退款' ? '退款成功' : '交易成功', 'ali-' + ++serial, '', '']
const wallet = (...rows: string[][]): File => [`wechat-${++serial}.csv`, csv(rows)]
const ali = (...rows: string[][]): File => [`alipay-${++serial}.csv`, csv(rows, { alipay: true })]
const cards = (...names: string[]): File => [`card-${++serial}.eml`,
  mail(section(names.map(name => cardRow({ name, amount: `¥${900 + ++serial}.00` }))))]
const orders = <T>(list: T[]): T[][] => list.length < 2 ? [list]
  : list.flatMap((item, i) => orders([...list.slice(0, i), ...list.slice(i + 1)]).map(rest => [item, ...rest]))
const persons = (items: InboxItem[], title = '付给个人的转账和扫码') => items.filter(item => item.title === title)

it('compares names without payment prefix, case, spaces and repeated brackets', () => {
  for (const name of ['京东支付-合成 Shop', '财付通-支付宝-合成shop', '合成ＳＨＯＰ（合成shop）', '合成shop(shop)']) expect(merchantKey(name)).toBe('合成shop')
  expect(merchantKey('合成shop(西湖店)')).toBe('合成shop(西湖店)')
  expect(merchantKey('支付宝中国')).toBe('支付宝中国')
  expect([merchantKey('支付宝-合*'), merchantKey(' ')]).toEqual([null, null])
})

it('reads names that say what they are', () => {
  const name = (text: string) => nodes.get(keywordCategory(text) ?? '')?.name ?? null
  for (const [text, category] of Object.entries({
    '合成蜜蜂软件-setapp': '软件服务', 合成社区超市: '日用百货', 合成便利店: '日用百货', 合成私房餐: '正餐', 合成牛肉面馆: '正餐', 合成火锅: '正餐', 合成烧烤: '正餐',
    合成小吃: '正餐', 合成咖啡餐饮店: '咖啡茶饮', 合成奶茶: '咖啡茶饮', 合成大药房: '药品', 合成人民医院: '医院诊所', 合成牙科诊所: '医院诊所', 合成医院停车场: '用车',
    合成加油站: '用车', 合成充电桩: '用车', 合成理发店: '美容美发', 合成大酒店: '酒店旅游', 合成民宿: '酒店旅游', 合成北高峰索道: '文化休闲', 合成文化旅游发展有限公司: '文化休闲',
  })) expect([text, name(text)]).toEqual([text, category])
  for (const text of ['合成软件有限公司', '合成宠物医院', '合成充电宝', '合成餐具', '赵合成']) expect([text, name(text)]).toEqual([text, null])
})

it('takes the majority, then the shared parent, then the last answer', () => {
  expect(bestAnswer(['food', 'shopping-1', 'food'])).toBe('food')
  expect(bestAnswer(['shopping-1', 'shopping-1', 'food'])).toBe('shopping-1')
  expect(bestAnswer(['shopping-1', 'food', 'shopping-3'])).toBe('shopping')
  expect(bestAnswer(['leisure', 'food', 'shopping-3'])).toBe('shopping-3')
  expect(bestAnswer([null, null, 'food'])).toBe('food')
  expect(bestAnswer(['food', 'food', null])).toBeNull()
})

it('asks once more for doubtful merchants and leaves only names without any idea to the owner', async () => {
  const names = ['合成一致', '合成多数', '合成同类', '合成末次', '合成犹豫', '合成无解'].map(name => name + '商行')
  const it = await ledger([wallet(...names.map(name => wechat(name)))])
  await it.ai({
    合成多数商行: ['food', 'shopping-1', 'food'], 合成同类商行: ['shopping-1', 'food', 'shopping-3'], 合成末次商行: ['leisure', 'food', 'shopping-3'],
    合成犹豫商行: [null, null, 'transport'], 合成无解商行: ['food', null, null],
  })
  const best = it.requests.filter(request => request.best)
  expect(best.flatMap(request => request.names).sort()).toEqual(names.slice(1).sort())
  expect(it.bodies()).toContain('A wrong guess is cheap')
  expect(it.bodies()).toContain('A marketplace without a visible product is 购物消费')
  // Merchants that were asked together before are not asked together again.
  for (const { names } of best) for (const other of it.requests.filter(request => !request.best)) {
    expect(names.filter(name => other.names.includes(name)).length).toBeLessThanOrEqual(1)
  }
  const views = await Promise.all(names.map(name => it.rows(name)))
  expect(views.flat().map(view => [view.categoryId, view.categorySource, view.categoryGuessed])).toEqual([
    ['food-2', 'ai', false], ['food', 'ai', true], ['shopping', 'ai', true], ['shopping-3', 'ai', true], ['transport', 'ai', true], [null, null, false],
  ])
  expect(await it.titles()).toEqual(['合成无解商行'])
  const guessed = await it.categories.transactions({ category: 'guessed' })
  expect(guessed.entries.map(entry => entry.counterparty).sort()).toEqual(names.slice(1, 5).sort())
  // Nothing is asked twice, and the owner's correction is certain.
  const count = it.requests.length
  await it.ai()
  expect(it.requests).toHaveLength(count)
  await it.categories.patch(views[1][0].id, { categoryId: 'health' })
  await it.upload(wallet(wechat('合成多数商行')))
  expect(await it.rows('合成多数商行')).toMatchObject([{ categoryId: 'health', categoryGuessed: false }, { categoryId: 'health', categoryGuessed: false }])
  const [open] = await it.items()
  await it.inbox.act(open.id, { action: 'category:expense', value: 'work-1' }).then(() => { throw new Error('accepted') }, () => {})
  await it.inbox.act(open.id, { action: 'category:expense', value: 'services' })
  expect(await it.items()).toEqual([])
})

it('gives a refund without its purchase the category of the merchant in every import order', async () => {
  const files = [
    ali(alipay('合成商城平台商户', '日用百货'), alipay('合成商城平台商户', '日用百货'), alipay('合成商城平台商户', '餐饮美食')),
    ali(alipay('合成商城平台商户', '退款'), alipay('合成陌生卖家', '退款'), alipay('合成规则店', '退款'), alipay('赵合成', '退款'), alipay('合*', '退款')),
    wallet(wechat('财付通-合成规则店')),
  ]
  for (const order of orders(files)) {
    const it = await ledger()
    await it.db.$transaction(tx => it.categories.learnMerchant(tx, '支付宝-合成规则店', 'services'))
    await it.upload(...order)
    expect(await it.titles()).toEqual([])
    expect(await it.category('合成商城平台商户', 'refund')).toBe('shopping-1')
    expect(await it.category('合成规则店', 'refund')).toBe('services')
    expect(await it.category('合成陌生卖家', 'refund')).toBe('')
    await it.ai({ 合成陌生卖家: ['leisure'] })
    expect(it.names()).toEqual(['合成陌生卖家'])
    expect(await it.category('合成陌生卖家', 'refund')).toBe('leisure')
    expect(await it.category('赵合成', 'refund')).toBe('')
    expect(await it.titles()).toEqual([])
  }
})

it('does not ask for the purchase of a wallet refund, and links it when the purchase comes', async () => {
  const [bought, refund] = [alipay('合成商城平台商户', '日用百货'), alipay('合成商城平台商户', '退款', { amount: '5.00' })]
  bought[9] = '12345'
  refund[9] = '12345_R1'
  const it = await ledger([
    ali(alipay('合成商城平台商户', '日用百货'), refund),
    wallet(wechat('合成微信商户', '商户消费-退款', { direction: '收入', status: '已退回零钱', amount: '3.00' })),
  ])
  const pending = new MatchingContributor(it.db, it.intake.matching, it.intake.pipeline, it.categories)
  const [open] = await it.rows('合成商城平台商户', 'refund')
  expect(open).toMatchObject({ state: 'posted', reason: 'unlinked_refund', categoryId: 'shopping-1' })
  expect(await it.rows('合成微信商户', 'refund')).toMatchObject([{ state: 'posted', reason: 'unlinked_refund' }])
  expect(await pending.list()).toEqual([])
  const spent = async () => (await new MetricsService(it.db).read()).totals({ from: '2026-01-01', to: '2026-01-31' }).expense.cents
  const before = await spent()
  await it.upload(ali(bought))
  const linked = await it.db.transaction.findUniqueOrThrow({ where: { id: open.id }, include: { parent: { include: { sourceRecord: true } } } })
  expect(linked).toMatchObject({ reason: null, parent: { sourceRecord: { providerId: '12345' } } })
  expect(await spent()).toBe(before! + 2000)
  // A link that exists stays when unrelated rows arrive.
  await it.upload(wallet(wechat('合成其他商户')))
  expect((await it.db.transaction.findUniqueOrThrow({ where: { id: open.id } })).parentId).toBe(linked.parentId)
  expect(await pending.list()).toEqual([])
})

it('lets a refund follow an edit of the purchase without changing the purchase itself', async () => {
  const it = await ledger([ali(alipay('合成商城', '日用百货'), alipay('合成商城', '退款'))])
  const [purchase] = await it.rows('合成商城', 'expense')
  const [refund] = await it.rows('合成商城', 'refund')
  await it.categories.patch(purchase.id, { categoryId: 'leisure' })
  expect(await it.category('合成商城', 'refund')).toBe('leisure')
  await it.categories.patch(refund.id, { categoryId: 'health' })
  expect(await it.category('合成商城', 'expense')).toBe('leisure')
  expect(await it.db.categoryRule.count()).toBe(0)
})

it('knows a merchant under its other names in every import order', async () => {
  const files = [
    cards('支付宝-合成江城文化发展有限公', '京东支付-合成会员商店', '财付通-合成餐桌小馆（小馆）', '支付宝-合成双胞胎有限公司'),
    wallet(wechat('合成江城文化发展有限公司'), wechat('合成会员商店'), wechat('合成双胞胎有限公司甲店'), wechat('合成双胞胎有限公司乙店')),
    ali(alipay('合成餐桌小馆', '餐饮美食')),
  ]
  const results = []
  for (const order of orders(files)) {
    const it = await ledger(order)
    expect(await it.rows('财付通-合成餐桌小馆（小馆）')).toMatchObject([{ categoryId: 'food', categorySource: 'merchant' }])
    await it.ai({ 合成江城文化发展有限公司: ['leisure-1'], 合成会员商店: ['shopping-1', 'shopping', 'shopping-1'], '支付宝-合成双胞胎有限公司': [null] })
    // One request for each merchant. A cut name with two possible owners stays on its own.
    expect(it.names()).toEqual(['合成会员商店', '合成双胞胎有限公司乙店', '合成双胞胎有限公司甲店', '合成江城文化发展有限公司', '支付宝-合成双胞胎有限公司'])
    expect(await it.category('支付宝-合成江城文化发展有限公')).toBe('leisure-1')
    expect(await it.rows('京东支付-合成会员商店')).toMatchObject([{ categoryId: 'shopping-1', categoryGuessed: true }])
    expect(await it.titles()).toEqual(['支付宝-合成双胞胎有限公司'])
    results.push((await it.db.classification.findMany({ orderBy: [{ merchant: 'asc' }, { transactionId: 'asc' }] })))
  }
  for (const result of results) expect(result).toEqual(results[0])
})

it('uses an owner rule for one form for all others', async () => {
  const it = await ledger([cards('支付宝-合成长名称贸易有限公', '财付通-合成贸易'), wallet(wechat('合成长名称贸易有限公司'), wechat('合成贸易'))])
  await it.db.$transaction(tx => it.categories.learnMerchant(tx, '合成长名称贸易有限公司', 'services'))
  await it.categories.rule({ field: 'counterparty', op: 'equals', value: '财付通-合成贸易', categoryId: 'work' }, '2026-01')
  expect(await it.category('支付宝-合成长名称贸易有限公')).toBe('services')
  expect(await it.category('合成贸易')).toBe('')
  // A later choice under the other name replaces the first one instead of adding a second rule.
  await it.db.$transaction(tx => it.categories.learnMerchant(tx, '支付宝-合成长名称贸易有限公', 'leisure'))
  expect(await it.category('合成长名称贸易有限公司')).toBe('leisure')
  expect(await it.db.categoryRule.count({ where: { createdFrom: 'learned' } })).toBe(1)
})

it('follows the order edit, rule, provider, same merchant, keyword, AI', async () => {
  const it = await ledger([wallet(wechat('合成超市'), wechat('合成别家超市'), wechat('合成普通商行')), ali(alipay('支付宝-合成超市', '餐饮美食'), alipay('合成普通商行', '服饰装扮'))])
  expect(await it.rows('合成超市')).toMatchObject([{ categoryId: 'food', categorySource: 'merchant' }])
  expect(await it.rows('合成别家超市')).toMatchObject([{ categoryId: 'shopping-1', categorySource: 'keyword' }])
  await it.ai()
  expect(it.requests).toEqual([])
  await it.db.$transaction(tx => it.categories.learnMerchant(tx, '合成超市', 'housing'))
  expect(await it.rows('支付宝-合成超市')).toMatchObject([{ categoryId: 'housing', categorySource: 'rule' }])
  const [row] = await it.rows('合成超市')
  await it.categories.patch(row.id, { categoryId: 'leisure' })
  expect(await it.rows('合成超市')).toMatchObject([{ categoryId: 'leisure', categorySource: 'user' }])
})

it('makes one item of all payments to persons and one of all income from them', async () => {
  const it = await ledger([
    wallet(wechat('赵合成', '转账', { amount: '10.00' }), wechat('钱合成', '扫二维码付款', { amount: '20.00', status: '已转账' }), wechat('孙合成', '微信红包（单发）', { amount: '30.00', status: '支付成功' }),
      wechat('合成蜜蜂软件-setapp', '扫二维码付款', { status: '已转账' }), wechat('合成巷口烧烤', '转账'),
      wechat('李合成', '转账', { amount: '5.00', direction: '收入' }), wechat('周合成', '二维码收款', { amount: '6.00', direction: '收入', status: '已收钱' })),
    ali(alipay('吴*', '其他', { amount: '40.00' })), cards('财付通-郑合成'),
  ])
  expect(await it.category('合成蜜蜂软件-setapp')).toBe('subscriptions-1')
  expect(await it.category('合成巷口烧烤')).toBe('food-1')
  const items = await it.items()
  expect(items.map(item => [item.title, item.transactions.length]).sort()).toEqual([['个人转来的转账和收款', 2], ['付给个人的转账和扫码', 5]])
  const [paid] = persons(items)
  expect(paid.detail).toMatch(/^5 笔 · 合计 ¥/)
  expect(persons(items, '个人转来的转账和收款')[0].detail).toBe('2 笔 · 合计 ¥11.00')
  // A single row can be changed on its own, and an item that no longer fits is refused.
  const [first] = await it.rows('赵合成')
  await it.categories.patch(first.id, { categoryId: 'social-2' })
  await expect(it.inbox.act(paid.id, { action: 'category:expense', value: 'social' })).rejects.toThrow('changed')
  const [current] = persons(await it.items())
  expect(current.transactions).toHaveLength(4)
  await it.inbox.act(current.id, { action: 'category:expense', value: 'social' })
  expect(persons(await it.items())).toEqual([])
  expect(await it.category('赵合成')).toBe('social-2')
  expect([await it.category('钱合成'), await it.category('孙合成'), await it.category('吴*'), await it.category('财付通-郑合成')]).toEqual(Array(4).fill('social'))
  expect(await it.db.categoryRule.count()).toBe(0)
  await it.categories.patch((await it.rows('钱合成'))[0].id, { categoryId: 'services' })
  expect(await it.category('孙合成')).toBe('social')
  await it.upload(wallet(wechat('钱合成', '转账', { amount: '7.00' })))
  const later = persons(await it.items())
  expect(later.map(item => item.detail)).toEqual(['1 笔 · 合计 ¥7.00'])
  expect(later[0].id).not.toBe(current.id)
  await it.ai()
  expect(it.requests).toEqual([])
})

it('never sends a blocked name, also not in another form or for a refund', async () => {
  const long = (name: string) => `合成${name}私人经营部`
  const files = [
    wallet(wechat(long('转账'), '转账'), wechat(long('红包'), '微信红包（单发）', { status: '支付成功' }), wechat(long('扫码'), '扫二维码付款', { status: '已转账' }),
      wechat(long('收款'), '二维码收款', { direction: '收入', status: '已收钱' }), wechat(long('退回'), '转账-退款', { direction: '收入', status: '已退回零钱' }),
      wechat('合成公开商行 20261234', '商户消费')),
    ali(alipay(long('代付'), '亲友代付'), alipay('合*私人经营部'), alipay(long('转账'), '退款'), alipay(long('扫码') + '（经营部）', '退款'),
      alipay('钱合成', '退款'), alipay('合成退款商行', '退款')),
    cards('支付宝-' + long('转账'), '财付通-' + long('红包').slice(0, 8), '京东支付-' + long('扫码'), '京东支付-赵合成', '李合成', '支付宝-' + long('代付'), '合成公开贸易'),
  ]
  for (const order of orders(files)) {
    const it = await ledger(order)
    await it.ai({ 合成公开商行: ['food', 'shopping', 'food'], 合成退款商行: [null] })
    expect(it.names()).toEqual(['合成公开商行', '合成公开贸易', '合成退款商行'].sort())
    expect(it.bodies()).not.toMatch(/私人|经营|赵合成|钱合成|李合成|20261234|\*/)
    expect(await it.items()).not.toContainEqual(expect.objectContaining({ title: '合成退款商行' }))
  }
})

it('knows a person by the name', () => {
  for (const name of ['李小红', '李红', '欧阳小合', '司马合', '李 小红', '李小红。', 'AA李小红', '支付宝-李小红', '合成维修(李小红)', '李小红(成都)', '李小红-合成公司', '合成维修-李小红', '小李', '老周', '张李小合', '*红', '李＊', '阿合成·买买合']) {
    expect([name, personName(name), organizationName(name)]).toEqual([name, true, false])
  }
  for (const name of ['康师傅', '金合健康', '京东', '气球', '余额宝', '花呗', '支付宝', '小米', '华夏银行', '安记面馆', '海底捞火锅', '合成超市(西湖店)', '合成 Shop', '成都', '安徽', '武侯区', '蚂蚁财富-合成（成都）基金销售有限公司', '支付宝-合成（沈阳）贸易有限公', '合成（方正）集团', '合成超市（常州）']) expect([name, personName(name)]).toEqual([name, false])
})

it('takes the bare name of a district for a person, and not with its suffix', () => {
  const districts = ('怀柔 武清 和平 宁河 蓟州 鹿泉 栾城 晋源 万柏林 沈河 于洪 苏家屯 甘井子 金州 沙河口 平房 松北 包河 晋安 马尾 海沧 晋江 章丘 黄岛 金水 管城 ' +
    '江岸 江汉 武昌 江夏 黄陂 岳麓 龙岗 江南 万州 沙坪坝 巴南 江津 武侯 金牛 成华 龙泉驿 温江 云岩 花溪 高新 白云').split(' ')
  for (const name of districts) expect([name, personName(name), personName(name + '区')]).toEqual([name, true, false])
})

it('sends exactly the names of public merchants and asks the owner nothing new', async () => {
  const it = await ledger(nameStatements(['2026-01']))
  const personal = ['快乐的合成', '合成装修有限公司', '合成（常州）装修有限公司', '陈小明', '合成早点摊', '王大锤', '合成亲友', '合*', '合成亲戚', '合成路人甲', '财付通-郑合成']
  const questions = async () => (await it.items()).flatMap(item => item.transactions.map(view => view.counterparty))
  // Payments to persons that the ledger knew before are still one question for each direction.
  for (const name of await questions()) expect(personal).toContain(name)
  await it.ai()
  const sent = allCases.filter(item => item.sent).map(item => item.name).sort()
  expect(it.names()).toEqual(sent)
  const bodies = it.bodies().trim().split('\n').map(line => JSON.parse(line).messages as { content: string }[])
  expect([...new Set(bodies.flatMap(([, user]) => JSON.parse(user.content) as string[]))].sort()).toEqual(sent)
  for (const { name, sent } of allCases) if (!sent) expect(it.bodies()).not.toContain(`"${name}`)
  for (const name of await questions()) expect(personal).toContain(name)
  for (const [name, categoryId] of [['李小红', 'food'], ['合成饭搭子一号', 'food'], ['合成饭搭子二号', 'food'], ['合成饭搭子三号', 'food'], ['合成水果摊子', 'food-4'], ['张小合', 'food'], ['合成来客乙', 'other-income-3']]) {
    expect([name, ...await it.rows(name)]).toMatchObject([name, { categoryId, categorySource: 'keyword', categoryGuessed: name !== '合成水果摊子' }])
  }
  expect(await it.rows('孙小合')).toMatchObject([{ categoryId: 'shopping-1', categorySource: 'provider', categoryGuessed: false }])
})

it('keeps what was decided about a name before it was blocked', async () => {
  const it = await ledger()
  await it.db.merchantAiDecision.createMany({ data: [
    { label: '合成饭搭子一号', kind: 'expense', categoryId: 'leisure', agreed: true, settled: true }, { label: '张小合', kind: 'expense', categoryId: 'health', agreed: false, settled: true },
    { label: '李小红', kind: 'expense', categoryId: null, agreed: false, settled: true }] })
  await it.db.$transaction(tx => it.categories.learnMerchant(tx, '老周', 'services'))
  await it.upload(...nameStatements(['2026-01']))
  const decision = async (name: string) => (await it.rows(name)).map(view => [view.categoryId, view.categorySource, view.categoryGuessed])
  expect(await decision('合成饭搭子一号')).toEqual([['leisure', 'ai', false]])
  expect(await decision('张小合')).toEqual([['health', 'ai', true]])
  expect(await decision('老周')).toEqual([['services', 'rule', false]])
  // The AI had no idea about this one, so it was a question. Now it is a guess.
  expect(await decision('李小红')).toEqual([['food', 'keyword', true]])
  // A row the previous version stored with a name that may be sent. The update starts the same task.
  expect(await readFile(resolve('prisma/migrations/20261223130000_private_names/migration.sql'), 'utf8')).toContain("VALUES ('rematch')")
  await it.db.classification.updateMany({ where: { merchant: { in: ['张小合', '合成饭搭子三号'] } }, data: { label: '合成旧名称', categoryId: null, source: null, guessed: false } })
  await it.db.startupTask.create({ data: { name: 'rematch' } })
  await it.ai()
  expect(it.requests).toEqual([])
  await prepareLedger(it.db, it.intake)
  expect(await it.db.classification.count({ where: { label: '合成旧名称' } })).toBe(0)
  expect(await decision('张小合')).toEqual([['health', 'ai', true]])
  expect(await decision('合成饭搭子三号')).toEqual([['food', 'keyword', true]])
})

it('decides doubtful merchants of the previous version once without a new upload', async () => {
  // The dump was written by commit ba41495 from invented statements. That version showed 23 items with 25 rows.
  const file = join(root, 'previous.db')
  const previous = new Database(file)
  previous.exec(await readFile(resolve('src/modules/categories/category-upgrade.test-helper.sql'), 'utf8'))
  const agreed = previous.prepare('SELECT label, categoryId FROM merchant_ai_decisions WHERE agreed ORDER BY label').all() as { label: string; categoryId: string }[]
  expect(agreed.map(item => item.label)).toEqual(['合成修改店', '合成确定商户', '支付宝-合成江城文化发展有限公'])
  previous.pragma('journal_mode = WAL')
  previous.close()
  expect(migrate(file)).toEqual(['20261223090000_auto_category', '20261223100000_net_worth', '20261223110000_one_alipay', '20261223120000_money_advice', '20261223130000_private_names', '20261223140000_chat', '20261223150000_delete_transactions', '20261223160000_family_login', '20261223170000_hide_transactions', '20261223180000_daily_card_mail', '20261223190000_card_payments', '20261223200000_utilities', '20261223210000_mcp_write', '20261223220000_two_logins', '20261224100000_yuebao_name', '20261224120000_open_source', '20270101000000_loans'])
  const it = await ledger([], file)
  await checkSchema(it.db)
  const rules = await it.db.categoryRule.findMany()
  const edits = await it.db.transactionAnnotation.findMany()
  await it.ai()
  expect(it.requests).toEqual([])
  await prepareLedger(it.db, it.intake)
  const answers: Answers = {
    合成会员商店旗舰店: ['shopping-1', 'shopping', 'shopping-1'], 合成平台商户: ['shopping', null, 'shopping'], 合成北高峰观光: ['leisure-3', 'leisure-1', 'leisure-3'],
    合成户外旗舰店: ['leisure-2', 'shopping-2', 'leisure-2'], 合成无名公司: [null], 合成陌生卖家: ['shopping'],
  }
  await it.ai(answers)
  expect(it.names()).toEqual(Object.keys(answers).sort())
  const items = await it.items()
  expect(items.map(item => [item.title, item.transactions.length]).sort()).toEqual([['个人转来的转账和收款', 2], ['付给个人的转账和扫码', 7], ['合成无名公司', 1]])
  const category = async (name: string) => (await it.rows(name)).map((view: TransactionView) => [view.categoryId, view.categorySource, view.categoryGuessed])
  expect(await category('合成平台商户')).toEqual([['shopping', 'ai', true], ['shopping', 'ai', true]])
  expect(await category('合成确定商户')).toEqual([['food-2', 'ai', false]])
  expect(await category('京东支付-合成确定商户')).toEqual([['food-2', 'ai', false]])
  expect(await category('合成江城文化发展有限公司')).toEqual([['leisure-1', 'ai', false]])
  expect(await category('财付通-合成规则店')).toEqual([['services', 'rule', false]])
  expect(await category('合成修改店')).toEqual([['transport', 'user', false]])
  expect(await it.db.merchantAiDecision.findMany({ where: { agreed: true }, orderBy: { label: 'asc' }, select: { label: true, categoryId: true } }))
    .toEqual([...agreed.slice(0, 2), { label: '合成陌生卖家', categoryId: 'shopping' }, agreed[2]])
  expect(await it.db.categoryRule.findMany()).toEqual(rules)
  expect(await it.db.transactionAnnotation.findMany()).toEqual(edits)
  // A restart and another run change nothing.
  const state = await it.db.classification.findMany({ orderBy: { transactionId: 'asc' } })
  const count = it.requests.length
  await prepareLedger(it.db, it.intake)
  await it.ai(answers)
  expect(it.requests).toHaveLength(count)
  expect(await it.db.classification.findMany({ orderBy: { transactionId: 'asc' } })).toEqual(state)
})
