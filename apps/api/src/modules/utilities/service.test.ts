import type { Utilities, UtilityKind } from '@ledger/shared'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import type { PrismaClient } from '../../generated/client'
import { migrate } from '../../migrate'
import { shiftDay } from '../investments/dates'
import { CategoriesService } from '../categories/categories.service'
import { MetricsService } from '../metrics/metrics.service'
import { RecurringCharges } from '../recurring/recurring'
import { TopUpInbox } from './inbox'
import { forFamily } from '../../family'
import { SettingsService } from '../settings/settings.module'
import { UtilitiesService } from './service'

let root: string
let db: PrismaClient
let categories: CategoriesService
let utilities: UtilitiesService
let count = 0
const today = '2026-06-20'

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-utilities-'))
  migrate(join(root, 'ledger.db'))
  db = await connect('file:' + join(root, 'ledger.db'))
  categories = new CategoriesService(db)
  utilities = new UtilitiesService(db, () => today)
  await db.account.create({ data: { id: 'pocket', name: '合成钱包', kind: 'wallet' } })
})
afterEach(async () => {
  await db.$disconnect()
  await rm(root, { recursive: true, force: true })
})

async function add(date: string, yuan: number, counterparty: string, description: string, values: { kind?: string; category?: string | null; parentId?: string } = {}) {
  const id = `t${++count}`
  const cents = Math.round(yuan * 100)
  const { kind = 'expense', category = '充值缴费', parentId } = values
  await db.sourceRecord.create({ data: { id, source: 'alipay', sourceAccount: 'alipay', providerId: id, contentHash: id, occurrence: 1 } })
  await db.transaction.create({ data: { id, sourceRecordId: id, effectiveAt: date + ' 10:00:00', kind, state: 'posted', amountCents: BigInt(cents), currency: 'CNY', counterparty, description, category, parentId,
    postings: { create: { accountId: 'pocket', amountCents: BigInt(kind === 'refund' ? cents : -cents), currency: 'CNY', effectiveAt: date } } } })
  return id
}
const power = '国网合成电力有限公司'
const category = async (id: string) => (await categories.byIds([id]))[0].categoryName
const of = (view: Utilities, kind: UtilityKind) => view.utilities.find(item => item.kind === kind)!

it('files payments under the finer category, keeps the owner\'s choice and every total', async () => {
  const ids = {
    power: await add('2026-04-01', 200, power, '电费-合成'), water: await add('2026-04-02', 31.5, '合成水务有限公司', '水费'), gas: await add('2026-04-03', 100, '合成燃气有限公司', '燃气缴费'),
    phone: await add('2026-04-04', 100, '中国移动', '话费充值', { category: '生活服务' }), rent: await add('2026-04-05', 3000, '合成房东公司', '房租', { category: '住房物业' }),
    person: await add('2026-04-06', 88, '李小明', '电费', { category: '转账红包' }), kept: await add('2026-04-07', 300, power, '电费-合成老家'), ruled: await add('2026-04-08', 50, '合成水务分公司', '水费'),
  }
  await db.categoryRule.create({ data: { id: 'rule', field: 'counterparty', op: 'equals', value: '合成水务分公司', categoryId: 'food', priority: 0, createdFrom: 'manual' } })
  await db.transactionAnnotation.create({ data: { transactionId: ids.kept, userCategory: true, categoryId: 'social-1', categoryEditedAt: new Date() } })
  const total = async () => (await new MetricsService(db).read()).totals({ from: '2026-04-01', to: '2026-04-30' })
  const before = await total()
  await categories.initialize()
  expect(await total()).toEqual(before)
  expect(before.expense.cents).toBe(386_950)
  expect(await Promise.all(Object.values(ids).map(category))).toEqual(['电费', '水费', '燃气费', '话费', '居住缴费', '红包礼金', '红包礼金', '餐饮'])
  const view = await utilities.view()
  // What the owner filed elsewhere, or paid to a person, is no utility of this home.
  expect(view.utilities.map(item => item.last?.cents)).toEqual([20_000, 3150, 10_000, 10_000])
  await categories.patch(ids.kept, { categoryId: 'housing' })
  expect(of(await utilities.view(), 'electricity').last).toEqual({ date: '2026-04-07', cents: 30_000 })
  await categories.patch(ids.rent, { categoryId: 'housing-6' })
  // Within three days of the water bill, so both are one payment.
  expect(of(await utilities.view(), 'water').last!.cents).toBe(303_150)
})

it('takes no fuel for a utility, and lets a payee alone not replace a clear category', async () => {
  const card = async (into: string, name: string) => db.transaction.update({ where: { id: await add('2026-04-01', 210, name, name, { category: null }) }, data: { mergedIntoId: into } })
  const car = { category: '爱车养车' }
  const cases: [string, Promise<string>, string | null][] = [
    ['fuel with the long name in the card copy only', add('2026-04-01', 210, '合成加能站', '站内付款', car), '加油'],
    ['the same without a category', add('2026-04-02', 220, '合成能源小站', '站内付款', { category: null }), '加油'],
    ['fuel at the payee', add('2026-04-03', 230, '合成石油天然气股份有限公司', '付款', { category: '充值缴费' }), '加油'],
    ['fuel in the text', add('2026-04-04', 240, '合成天然气有限公司', '加油站付款', { category: null }), '加油'],
    ['gas for cars', add('2026-04-05', 250, '合成燃气加气站', '付款', car), '用车'],
    ['a clear category and only the payee', add('2026-04-06', 260, '合成燃气有限公司', '付款', { category: '交通出行' }), '交通出行'],
    ['the same payee in the card copy only', add('2026-04-07', 270, '合成小店', '付款', car), '用车'],
    ['a clear category and the purpose', add('2026-04-08', 10, '合成燃气有限公司', '燃气费', { category: '交通出行' }), '燃气费'],
    ['居住缴费 and only the payee', add('2026-04-20', 20, '合成燃气有限公司', '付款'), '燃气费'],
    ['no category and only the payee', add('2026-05-10', 30, '合成燃气有限公司', '付款', { category: null }), '燃气费'],
  ]
  const ids = []
  for (const [, id] of cases) ids.push(await id)
  await card(ids[0], '合成石油天然气股份有限公司合成分公司')
  await card(ids[1], '合成石油天然气股份有限公司合成分公司')
  await card(ids[6], '合成天然气有限公司')
  await categories.initialize()
  const filed = await Promise.all(ids.map(category))
  expect(cases.map(([name], i) => [name, filed[i]])).toEqual(cases.map(([name, , expected]) => [name, expected]))
  // The estimate of gas counts the last three only: 10 for 12 days and 20 for 20 days.
  const gas = of(await utilities.view(), 'gas')
  expect(gas.last).toEqual({ date: '2026-05-10', cents: 3000 })
  expect(Math.max(...gas.months.map(month => month.cents))).toBeLessThan(5000)
})

it('files petrol stations under 加油 and leaves everything beside them alone', async () => {
  const car = { category: '爱车养车' }
  const cases: [string, string, { category: string | null }, string | null][] = [
    ['中国石化合成站', '92号汽油', car, '加油'], ['中国石油合成分公司', '付款', { category: '充值缴费' }, '加油'], ['合成壳牌加油站', '付款', { category: null }, '加油'], ['中海油合成站', '付款', { category: '日用百货' }, '加油'],
    ['团油', '合成订单', { category: '生活服务' }, '加油'], ['合成石化', '加油卡充值', car, '加油'], ['合成加油加气站', '付款', car, '加油'],
    // What a petrol station sells beside fuel counts too.
    ['中国石化合成站易捷便利店', '矿泉水和饼干', { category: '餐饮美食' }, '加油'],
    ['合成物业服务有限公司', '停车费', car, '用车'], ['中国石化合成站', '洗车', car, '用车'], ['合成高速公路公司', '通行费', { category: '交通出行' }, '交通出行'], ['合成保险', '车险', { category: '保险' }, '保险'],
    ['合成充电宝', '充电', { category: '生活服务' }, '生活服务'], ['合成新能源', '汽车充电', car, '用车'], ['中国石化合成充电站', '充电', car, '用车'],
    ['合成视频平台', '为主播充电', { category: '文化休闲' }, '文化休闲'], ['合成直播平台', '给主播加油打赏', { category: '文化休闲' }, '文化休闲'], ['合成石油大学食堂', '午饭', { category: '餐饮美食' }, '餐饮'],
    ['合成油品燃气有限公司', '燃气费', { category: '充值缴费' }, '燃气费'], ['中国石油昆仑燃气有限公司', '燃气费', { category: '充值缴费' }, '居住缴费'],
  ]
  const ids: string[] = []
  for (const [name, detail, values] of cases) ids.push(await add('2026-04-10', 100, name, detail, values))
  const metrics = async () => (await new MetricsService(db).read()).totals({ from: '2026-04-01', to: '2026-04-30' })
  const before = await metrics()
  await categories.initialize()
  expect(await metrics()).toEqual(before)
  const filed = await Promise.all(ids.map(category))
  expect(cases.map(([name, detail], i) => [name, detail, filed[i]])).toEqual(cases.map(([name, detail, , expected]) => [name, detail, expected]))
  expect(of(await utilities.view(), 'fuel').fills).toEqual({ times: 8, usualCents: 10_000 })
})

it('counts petrol that the owner left in 用车, but nothing they filed elsewhere, and expects no next fill', async () => {
  const ids = []
  for (const date of ['2026-02-01', '2026-03-03', '2026-04-02', '2026-05-02']) ids.push(await add(date, 300, '合成加油站', '付款', { category: '爱车养车' }))
  await categories.initialize()
  await categories.patch(ids[0], { categoryId: 'transport-3' })
  const fuel = of(await utilities.view(), 'fuel')
  expect(fuel).toMatchObject({ fills: { times: 4, usualCents: 30_000 }, last: { date: '2026-05-02', cents: 30_000 }, next: null, runsOut: null, coming: [], notes: [expect.stringContaining('流水只到')] })
  expect((await utilities.next(today, 400)).map(item => item.id)).toEqual([])
  await categories.patch(ids[3], { categoryId: 'leisure' })
  await db.hiddenTransaction.create({ data: { transactionId: ids[2], hiddenAt: new Date() } })
  const less = of(await utilities.view(), 'fuel')
  expect(less).toMatchObject({ fills: { times: 2 }, last: { date: '2026-03-03' }, notes: ['只找到 2 笔，可能不全。', expect.stringContaining('流水只到')] })
})

it('adds up all cards only when each has a figure', async () => {
  const pay = async (name: string, detail: string) => { for (const date of ['2026-02-01', '2026-03-03', '2026-04-02', '2026-05-02', '2026-06-01']) await add(date, 100, name, detail) }
  await pay(power, '电费')
  await pay('合成水务有限公司', '水费')
  await pay('合成燃气有限公司', '燃气费')
  await pay('中国移动', '话费充值')
  await categories.initialize()
  expect(await utilities.view()).toMatchObject({ total: null, missing: ['加油费'] })
  await pay('合成加油站', '付款')
  await categories.initialize()
  const view = await utilities.view()
  const sum = (key: 'cents' | 'lowCents' | 'highCents') => view.utilities.reduce((total, item) => total + item.monthly![key], 0)
  expect(view).toMatchObject({ missing: [], total: { cents: sum('cents'), lowCents: sum('lowCents'), highCents: sum('highCents') } })
  expect(view.utilities).toHaveLength(5)
})

it('takes refunds off the payment they return', async () => {
  await add('2026-01-01', 200, power, '电费')
  const wrong = await add('2026-03-02', 500, power, '电费')
  await add('2026-03-20', 300, power, '电费退款', { kind: 'refund', parentId: wrong })
  await add('2026-05-01', 200, power, '电费')
  await add('2026-05-05', 200, power, '电费')
  await add('2026-05-06', 200, power, '电费退费', { kind: 'refund' })
  await categories.initialize()
  const { last, months } = of(await utilities.view(), 'electricity')
  expect(last).toEqual({ date: '2026-05-01', cents: 20_000 })
  expect(months.filter(month => !month.open).map(month => month.cents)).toEqual([10_000, 9500, 10_000, 10_000])
})

it('changes no payment and no total with bills, balances and prices, and replaces what is entered again', async () => {
  for (const date of ['2026-01-01', '2026-03-01', '2026-05-01']) await add(date, 200, power, '电费')
  await categories.initialize()
  const metrics = new MetricsService(db)
  const state = async () => JSON.stringify([await db.transaction.findMany(), await db.posting.findMany(), await db.balanceSnapshot.findMany(), await metrics.overview('month', '2026-05'), await metrics.accounts('2026-05')], (_, value) => typeof value === 'bigint' ? String(value) : value)
  const before = await state()
  await utilities.saveBills({ kind: 'electricity', bills: [{ month: '2026-04', units: 200, cents: 9000 }, { month: '2025-04', units: 210, cents: 9500 }] })
  let view = await utilities.saveBills({ kind: 'electricity', bills: [{ month: '2026-04', units: 220, cents: 9900 }] })
  expect(view.readings).toMatchObject([{ date: '2026-04-30', fromDate: '2026-04-01', units: 220, cents: 9900 }, { date: '2025-04-30', units: 210 }])
  expect(of(view, 'electricity').months.find(month => month.month === '2026-04')).toMatchObject({ cents: 9900, units: 220, bill: true })
  view = await utilities.addReading({ kind: 'electricity', type: 'balance', date: '2026-06-01', cents: 8000 })
  expect(of(view, 'electricity').anchor).toMatchObject({ type: 'balance', date: '2026-06-01', actual: 8000 })
  view = await utilities.saveTariff({ kind: 'gas', validFrom: '2026-01-01', tiers: [{ upTo: null, price: 3.33 }] })
  const gas = view.tariffs.find(tariff => tariff.kind === 'gas')!
  await utilities.saveTariff({ kind: 'gas', validFrom: '2026-02-01', tiers: [{ upTo: 300, price: 3 }, { upTo: null, price: 4 }], source: '合成来源', sourceDate: '2026-02-01' }, gas.id)
  expect(await state()).toBe(before)
  view = await utilities.deleteTariff(gas.id)
  for (const { id } of view.readings) view = await utilities.deleteReading(id)
  expect(view.readings).toEqual([])
  expect(view.tariffs).toEqual([])
  await new SettingsService(db, {}).patch({ province: '浙江' })
  view = await utilities.view()
  expect(view.tariffs).toMatchObject([{ kind: 'electricity', timeOfUse: true, valleyShare: null, sourceDate: '2024-05-30' }])
  expect(view.tariffs[0].tiers.map(tier => [tier.upTo, tier.price, tier.peak, tier.valley])).toEqual([[2760, .538, .568, .288], [4800, .588, .618, .338], [null, .838, .868, .588]])
})

it('fills in the electricity prices of a province only where none are entered, and takes back only its own', async () => {
  const settings = new SettingsService(db, {})
  const prices = async () => (await utilities.view()).tariffs.map(tariff => tariff.validFrom)
  await settings.patch({ province: '海南' })
  expect(await prices()).toEqual([])
  await settings.patch({ province: '浙江' })
  expect(await prices()).toEqual(['2024-05-30'])
  // Other settings and the same province bring nothing back.
  await utilities.deleteTariff('electricity-zhejiang')
  await settings.patch({ province: '浙江', savingsTarget: .4 })
  expect(await prices()).toEqual([])
  await settings.patch({ province: null })
  await settings.patch({ province: '浙江' })
  await settings.patch({ province: '海南' })
  expect(await prices()).toEqual([])
  // Prices that the owner changed or entered stay.
  await settings.patch({ province: '浙江' })
  const [own] = (await utilities.view()).tariffs
  const { id, ...values } = own
  await utilities.saveTariff({ ...values, valleyShare: .3 }, id)
  await settings.patch({ province: '江苏' })
  expect((await utilities.view()).tariffs).toMatchObject([{ id, valleyShare: .3 }])
  await expect(settings.patch({ province: '火星' })).rejects.toMatchObject({ status: 400 })
  expect((await settings.get()).province).toBe('江苏')
})

it('estimates money without electricity prices, and use with them', async () => {
  for (const date of ['2026-01-01', '2026-02-01', '2026-03-01', '2026-04-01', '2026-05-01', '2026-06-01']) await add(date, 200, power, '电费')
  await categories.initialize()
  const without = of(await utilities.view(), 'electricity')
  expect(without.monthly!.cents).toBeGreaterThan(0)
  expect([without.tier, without.valley, ...new Set(without.months.map(month => month.units))]).toEqual([null, null, null])
  await new SettingsService(db, {}).patch({ province: '浙江' })
  const priced = of(await utilities.view(), 'electricity')
  expect(priced.tier).toMatchObject({ number: 1, count: 3 })
  expect(priced.months[0].units).toBeGreaterThan(0)
})

it('refuses entries that make no sense', async () => {
  const bill = { month: '2026-04', units: 200, cents: 9000 }
  for (const body of [null, {}, { kind: 'electricity', bills: [] }, { kind: 'electricity', bills: [bill, { ...bill, month: '2026-06' }] }, { kind: 'electricity', bills: [{ ...bill, units: null }] },
    { kind: 'electricity', bills: [{ ...bill, month: '2026-13' }] }, { kind: 'electricity', bills: [{ ...bill, cents: 0 }] }, { kind: 'electricity', bills: [{ ...bill, address: 'x' }] }, { kind: 'heat', bills: [bill] }]) {
    await expect(utilities.saveBills(body)).rejects.toMatchObject({ status: 400 })
  }
  const reading = { kind: 'electricity', type: 'balance', date: '2026-06-01', cents: 100 }
  for (const body of [{ ...reading, date: '2026-06-21' }, { ...reading, cents: null }, { ...reading, cents: -1 }, { ...reading, type: 'meter' }, { ...reading, type: 'x' }, { ...reading, kind: 'phone', type: 'meter', units: 3 }, { ...reading, kind: 'fuel' }]) {
    await expect(utilities.addReading(body)).rejects.toMatchObject({ status: 400 })
  }
  await new SettingsService(db, {}).patch({ province: '浙江' })
  const tariff = { kind: 'water', validFrom: '2026-01-01', tiers: [{ upTo: null, price: 3 }] }
  for (const body of [{ ...tariff, kind: 'phone' }, { ...tariff, tiers: [] }, { ...tariff, tiers: [{ upTo: 100, price: 3 }] }, { ...tariff, tiers: [{ upTo: 200, price: 3 }, { upTo: 100, price: 3 }, { upTo: null, price: 4 }] },
    { ...tariff, timeOfUse: true }, { ...tariff, tiers: [{ upTo: null, price: '3' }] }, { ...tariff, validFrom: 'today' }, { ...tariff, kind: 'electricity', validFrom: '2024-05-30', timeOfUse: false }]) {
    await expect(utilities.saveTariff(body)).rejects.toMatchObject({ status: 400 })
  }
  expect([await db.utilityReading.count(), await db.utilityTariff.count()]).toEqual([0, 1])
  await expect(utilities.deleteReading('x')).rejects.toMatchObject({ status: 404 })
  await expect(utilities.saveTariff(tariff, 'x')).rejects.toMatchObject({ status: 404 })
})

describe('a balance that runs out', () => {
  // ¥100 for 60 days each, so the last one ends on June 30, at the earliest on June 18.
  const phone = async () => {
    const ids = []
    for (const date of ['2026-01-01', '2026-03-02', '2026-05-01']) ids.push(await add(date, 100, '中国移动', '话费充值'))
    await categories.initialize()
    return ids
  }
  const on = (date: string) => {
    const service = new UtilitiesService(db, () => date)
    const inbox = new TopUpInbox(service)
    return { service, inbox, list: () => inbox.list(), next: async () => (await new RecurringCharges(db, undefined, service).next(date, 14)).filter(item => item.kind === 'expected') }
  }
  const early = '2026-06-18'

  it('is a to-do from 10 days before the early end on, and stays with a word of doubt when the time has passed', async () => {
    await phone()
    expect([await on(shiftDay(early, -11)).list(), await on(shiftDay(early, -11)).next()]).toEqual([[], []])
    for (const date of [shiftDay(early, -10), early]) {
      const { list, next } = on(date)
      const detail = '推算余额大概在 2026-06-18 至 2026-07-20 用完。一般充 ¥100。'
      expect(await list()).toEqual([{ id: 'top_up:phone', type: 'top_up', title: '话费该充值了', detail, month: null, createdAt: '2026-06-07T16:00:00.000Z', transactions: [], batchId: null, accountId: null,
        actions: [{ id: 'known', label: '知道了', input: 'none', suggestion: null }] }])
      expect(forFamily(await next())).toEqual([{ id: 'top_up:phone', date: early, title: '话费该充值了', detail, kind: 'expected', cnyCents: -10_000, approximate: true, originalCurrency: null, originalCents: null }])
    }
    for (const date of ['2026-07-21', '2026-12-01']) {
      expect((await on(date).list())[0].detail).toBe('推算余额在 2026-06-18 至 2026-07-20 用完，还没有看到充值。这些数字只是推算，可能并不准。一般充 ¥100。')
      expect((await on(date).next())[0].date).toBe(date)
    }
  })

  it('goes away in both places with 知道了 until it runs low after the next top-up', async () => {
    await phone()
    const { inbox, list, next } = on(today)
    await expect(inbox.act('top_up:phone', { action: 'other' })).rejects.toMatchObject({ status: 400 })
    await expect(inbox.act('top_up:gas', { action: 'known' })).rejects.toMatchObject({ status: 404 })
    await inbox.act('top_up:phone', { action: 'known' })
    expect([await list(), await next(), await on('2026-08-01').list()]).toEqual([[], [], []])
    await add('2026-07-01', 100, '中国移动', '话费充值')
    await categories.initialize()
    expect(await on('2026-07-02').list()).toEqual([])
    expect(await on('2026-08-25').list()).toHaveLength(1)
  })

  it('goes away by itself with a top-up, also a late one', async () => {
    await phone()
    expect(await on('2026-08-01').list()).toHaveLength(1)
    await add('2026-07-30', 100, '中国移动', '话费充值')
    await categories.initialize()
    expect([await on('2026-08-01').list(), await on('2026-08-01').next()]).toEqual([[], []])
  })

  it('is not there for a bill after use, a charge the owner recorded or hidden payments', async () => {
    const ids = await phone()
    for (const date of ['2026-02-10', '2026-04-10', '2026-06-10']) await add(date, 63.4, '合成水务有限公司', '水费')
    await categories.initialize()
    const { service, list, next } = on(today)
    expect((await list()).map(item => item.id)).toEqual(['top_up:phone'])
    const recurring = new RecurringCharges(db, undefined, service)
    const charge = await recurring.create({ name: '手机话费', amountCents: 10_000, currency: 'CNY', cycle: 'monthly', nextDate: '2026-07-01' })
    expect([await list(), await next()]).toEqual([[], []])
    await recurring.delete(charge.id)
    await db.hiddenTransaction.createMany({ data: ids.map(transactionId => ({ transactionId, hiddenAt: new Date() })) })
    expect(of(await service.view(), 'phone')).toMatchObject({ last: null, monthly: null, months: [], topUp: null })
    expect([await list(), await next()]).toEqual([[], []])
  })

  it('changes no total', async () => {
    await phone()
    const figures = async () => {
      const ledger = await new MetricsService(db).read()
      return [ledger.totals({ from: '2026-01-01', to: '2026-06-30' }), await ledger.groups(today), ledger.rows.length]
    }
    const before = await figures()
    const { inbox, list } = on(today)
    expect(await list()).toHaveLength(1)
    await inbox.act('top_up:phone', { action: 'known' })
    expect(await figures()).toEqual(before)
  })
})

it('shows the petrol price of the province, and marks an old one', async () => {
  expect(await utilities.view()).toMatchObject({ petrol: null, needsProvince: true })
  await db.petrolPrice.create({ data: { province: '海南', validFrom: '2026-06-05', price92: 9, price95: 9.5, fetchedAt: new Date('2026-06-18T01:00:00Z') } })
  await new SettingsService(db, {}).patch({ province: '浙江' })
  expect(await utilities.view()).toMatchObject({ petrol: null, needsProvince: false })
  const price = { province: '浙江', validFrom: '2026-06-05', price92: 7.99, price95: 8.49, change92: -.35, change95: null }
  await db.petrolPrice.create({ data: { ...price, fetchedAt: new Date('2026-06-17T01:00:00Z') } })
  expect((await utilities.view()).petrol).toEqual({ ...price, source: '东方财富', fetchedOn: '2026-06-17', stale: false })
  expect((await new UtilitiesService(db, () => '2026-06-21').view()).petrol!.stale).toBe(true)
})
