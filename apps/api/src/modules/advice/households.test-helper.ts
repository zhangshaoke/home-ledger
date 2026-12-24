import type { Prisma, PrismaClient } from '../../generated/client'
import { CategoriesService } from '../categories/categories.service'

type Fund = { code: string; name: string; type: string; cents: number }
export interface Household {
  name: string; salary: number; card: number; wallet: number; debt: number; deposit: number; funds: Fund[]
  /** category as the wallet prints it, merchant, cents for each month from January to June */
  bills: [string, string, number[]][]
  /** what came back from a deposit on 2025-06-20 */
  ended?: number
  /** cash in a securities account */
  broker?: number
  expected: string[]
}
const every = (cents: number) => Array.from({ length: 6 }, () => cents)

/** Two invented households. */
export const households: Record<string, Household> = {
  idle: {
    name: '闲钱多的家庭', salary: 4_000_000, card: 62_000_000, wallet: 1_500_000, debt: 420_000, deposit: 10_000_000, ended: 5_000_000, broker: 8_000_000,
    funds: [{ code: '900001', name: '合成沪深300指数A', type: 'broad_index', cents: 9_000_000 }, { code: '900002', name: '合成沪深300增强C', type: 'broad_index', cents: 4_000_000 },
      { code: '900003', name: '合成短债', type: 'bond', cents: 3_000_000 }],
    bills: [['住房物业', '合成物业', every(480_000)], ['餐饮美食', '合成餐厅', [380_000, 400_000, 390_000, 410_000, 400_000, 620_000]],
      ['日用百货', '合成超市', [250_000, 260_000, 240_000, 270_000, 255_000, 265_000]], ['文化休闲', '合成影音', [2_500, 2_500, 2_500, 2_500, 3_000, 3_000]],
      ['数码电器', '合成电器', [0, 0, 1_880_000, 0, 0, 0]]],
    expected: ['reserve_high', 'broker_cash', 'single_holding', 'deposit_ended', 'category_up', 'single_type', 'same_index', 'charge_up'],
  },
  little: {
    name: '备用金少的家庭', salary: 1_200_000, card: 650_000, wallet: 120_000, debt: 980_000, deposit: 0, funds: [],
    bills: [['住房物业', '合成房东', every(620_000)], ['餐饮美食', '合成餐厅', [230_000, 240_000, 250_000, 300_000, 310_000, 320_000]],
      ['日用百货', '合成超市', [80_000, 90_000, 85_000, 170_000, 160_000, 165_000]], ['生活服务', '合成健身', every(29_900)],
      ['文化休闲', '合成影音', every(4_500)], ['生活服务', '合成课程', every(99_000)]],
    expected: ['reserve_low', 'card_debt', 'housing', 'savings_rate', 'savings_drop', 'recurring'],
  },
}

export async function seedHousehold(db: PrismaClient, { salary, card, wallet, debt, deposit, funds, bills, ended, broker }: Household) {
  await db.account.createMany({ data: [
    { id: 'card', name: '合成银行卡', kind: 'bank' }, { id: 'pocket', name: '合成钱包', kind: 'wallet' },
    { id: 'credit', name: '合成信用卡', kind: 'liability', repaymentDay: 23 },
    ...(deposit ? [{ id: 'deposit:合成银行', name: '合成银行 大额存单', kind: 'bank' }] : []),
    ...(broker ? [{ id: 'broker', name: '合成证券 可用资金', institution: '合成证券', kind: 'bank', mode: 'manual' }] : []),
    ...(funds.length ? [{ id: 'invest', name: '合成基金账户', kind: 'invest' }] : []),
  ] })
  const rows: { data: Prisma.TransactionCreateManyInput; legs: [string, number][] }[] = []
  const add = (id: string, on: string, kind: string, cents: number, counterparty: string, category: string, legs: [string, number][]) => rows.push({ legs, data: {
    id, sourceRecordId: id, effectiveAt: on, kind, state: 'posted', amountCents: BigInt(cents), currency: 'CNY', counterparty, description: '', category } })
  for (let month = 1; month <= 6; month++) {
    const on = (day: string) => `2025-0${month}-${day}`
    add(`salary-${month}`, on('05'), 'income', salary, '合成公司', '工资', [['card', salary]])
    for (const [index, [category, merchant, amounts]] of bills.entries()) {
      const cents = amounts[month - 1]
      if (cents) add(`bill-${index}-${month}`, on(String(10 + index)), 'expense', cents, merchant, category, [['card', -cents]])
    }
    add(`last-${month}`, on('28'), 'expense', 100, '合成小店', '日用百货', [['pocket', -100]])
  }
  add('first', '2025-01-01', 'expense', 100, '合成小店', '日用百货', [['pocket', -100]])
  if (ended) add('ended', '2025-06-20', 'transfer', ended, '本人', '大额存单', [['deposit:合成银行', -ended], ['card', ended]])
  await db.sourceRecord.createMany({ data: rows.map(({ data }) => ({ id: data.id, source: 'wechat', sourceAccount: 'wechat', providerId: data.id, contentHash: data.id, occurrence: 1 })) })
  await db.transaction.createMany({ data: rows.map(item => item.data) })
  await db.posting.createMany({ data: rows.flatMap(({ data, legs }) => legs.map(([accountId, cents]) =>
    ({ transactionId: data.id, accountId, amountCents: BigInt(cents), currency: 'CNY', effectiveAt: data.effectiveAt }))) })
  const balances = { card, pocket: wallet, credit: -debt, ...(deposit ? { 'deposit:合成银行': deposit } : {}), ...(broker ? { broker } : {}) }
  await db.balanceSnapshot.createMany({ data: Object.entries(balances).map(([accountId, cents]) =>
    ({ id: 'balance-' + accountId, accountId, effectiveAt: '2025-06-30 23:59:59.999', balanceCents: BigInt(cents) })) })
  for (const { code, name, type, cents } of funds) await db.security.create({ data: { code, name, type, market: 'fund',
    prices: { create: [{ date: '2025-02-10', price: 10_000n }, { date: '2025-06-30', price: 10_500n }] },
    holdings: { create: { accountId: 'invest', trades: { create: { type: 'opening', date: '2025-02-10', shares: BigInt(Math.round(cents * 100 / 1.05)), amountCents: BigInt(Math.round(cents / 1.05)), feeCents: 0n } } } } } })
  await new CategoriesService(db).initialize()
}
