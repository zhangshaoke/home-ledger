import Database from 'better-sqlite3'
import { copyFile, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import { unpack } from '../../ingest/archive'
import { csv, row } from '../../ingest/fixtures.test-helper'
import { Imports } from '../../ingest/imports'
import { createIntake } from '../../ingest/intake'
import { cardRow, mail, section } from '../../ingest/parsers/cmb-credit.test-helper'
import { migrate } from '../../migrate'
import { AccountsService } from '../accounts/accounts.module'
import { InvestmentsService } from '../investments'
import { MetricsService } from '../metrics/metrics.service'
import { households, seedHousehold } from './households.test-helper'
import { AdviceService } from './service'

jest.setTimeout(60_000)
let root: string
let template: string
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-advice-'))
  template = join(root, 'migrated.db')
  migrate(template)
  const db = new Database(template)
  db.exec('DELETE FROM startup_tasks')
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

type Reply = object[] | string | number | 'timeout'
const answer = (...ids: string[][]) => ids.map(ids => ({ ids, title: '合成标题', reason: '合成理由。', step: '合成做法。', priority: 'high' }))

async function ledger(options: { key?: string; today?: string } = {}) {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(template, join(data, 'ledger.db'))
  const db = await connect('file:' + join(data, 'ledger.db'))
  open.push(db)
  const investments = new InvestmentsService(db)
  const metrics = new MetricsService(db, { investments })
  const clock = { now: +new Date((options.today ?? '2025-07-15') + 'T10:00:00+08:00') }
  const requests: { url: string; body: string }[] = []
  const state = { reply: answer(['reserve_low']) as Reply, during: async () => {} }
  const advice = new AdviceService(db, metrics, investments, { apiKey: options.key ?? 'fixture-key', baseUrl: 'https://deepseek.invalid', timeoutMs: 50 },
    async (url, init) => {
      requests.push({ url: String(url), body: String(init!.body) })
      await state.during()
      if (state.reply === 'timeout') return new Promise((_, reject) => init!.signal!.addEventListener('abort', () => reject(init!.signal!.reason as Error)))
      if (typeof state.reply === 'number') return new Response('synthetic', { status: state.reply })
      return Response.json({ choices: [{ message: { content: typeof state.reply === 'string' ? state.reply : JSON.stringify({ suggestions: state.reply }) } }] })
    }, () => new Date(clock.now))
  const job = advice.job()
  return { db, data, metrics, investments, advice, accounts: new AccountsService(db, metrics), requests, clock, state, job,
    minutes: async (count: number) => { for (let i = 0; i < count; i++) { clock.now += 60_000; await job.run() } } }
}
type Ledger = Awaited<ReturnType<typeof ledger>>
const poor = async (options?: Parameters<typeof ledger>[0]) => {
  const it = await ledger(options)
  await seedHousehold(it.db, households.little)
  return it
}
const local = async (it: Ledger) => (await it.advice.view()).points.map(point => [point.source, ...point.ids])

it('says nothing about an empty database', async () => {
  const it = await ledger()
  const view = await it.advice.view()
  expect(view).toMatchObject({ points: [], months: [], ai: { state: 'off', request: null, analyzedAt: null, failed: false } })
  expect(view.distribution).toHaveLength(6)
  expect(view.distribution.every(item => item.parts.length === 0 && !item.totalCents)).toBe(true)
  await it.advice.enable(true)
  await it.advice.analyze()
  expect(it.requests).toEqual([])
})

it.each(Object.entries(households))('adds up to net worth and to 100%% in every month: %s', async (_, household) => {
  const it = await ledger()
  await seedHousehold(it.db, household)
  const { distribution } = await it.advice.view()
  for (const { month, totalCents, assetsCents, parts } of distribution) {
    expect([month, totalCents]).toEqual([month, (await it.metrics.accounts(month)).netWorth.value.cents])
    expect([month, parts.reduce((sum, part) => sum + part.cents, 0)]).toEqual([month, totalCents])
    const assets = parts.filter(part => part.key !== 'debt')
    expect(assets.reduce((sum, part) => sum + part.cents, 0)).toBe(assetsCents)
    expect(Math.round(assets.reduce((sum, part) => sum + part.share! * 1000, 0))).toBe(1000)
  }
})

it('keeps cash in a securities account apart from bank cards and falls back to local text for what the AI got wrong', async () => {
  const it = await ledger()
  await seedHousehold(it.db, households.idle)
  const { distribution, points } = await it.advice.view()
  expect(distribution[5].parts.find(part => part.key === 'broker')).toMatchObject({ name: '证券账户现金', cents: 8_000_000 })
  expect(points.find(point => point.ids[0] === 'broker_cash')!.links).toEqual([{ label: '合成证券 可用资金', href: '/accounts/broker' }])
  await it.advice.enable(true)
  it.state.reply = [...answer(['reserve_high']), { ...answer(['broker_cash'])[0], reason: '有几万元。' }]
  const view = await it.advice.analyze()
  expect(view.ai.failed).toBe(false)
  expect(view.points.filter(point => ['reserve_high', 'broker_cash'].includes(point.ids[0])).map(point => [point.source, point.ids[0]])).toEqual([['ai', 'reserve_high'], ['local', 'broker_cash']])
})

it('keeps foreign money and unfilled accounts apart and still adds up', async () => {
  const it = await poor()
  await it.db.account.create({ data: { id: 'usd', name: '合成美元', kind: 'bank', currency: 'USD', mode: 'manual' } })
  await it.accounts.snapshot('usd', { date: '2025-06-30', balanceCents: 100_000 })
  await it.db.account.create({ data: { id: 'new', name: '合成新卡', kind: 'bank' } })
  await it.db.transaction.create({ data: { id: 'x', kind: 'expense', state: 'posted', effectiveAt: '2025-07-01', amountCents: 5000n, currency: 'CNY', counterparty: '合成', description: '',
    postings: { create: { accountId: 'new', amountCents: -5000n, currency: 'CNY', effectiveAt: '2025-07-01' } } } })
  const check = async () => {
    const view = await it.advice.view()
    const { totalCents, parts } = view.distribution[5]
    expect(totalCents).toBe((await it.metrics.accounts('2025-07')).netWorth.value.cents)
    expect(parts.reduce((sum, part) => sum + part.cents, 0)).toBe(totalCents)
    expect(parts.find(part => part.key === 'unfilled')?.cents).toBe(-5000)
    return view
  }
  const before = await check()
  expect(before.gaps.map(gap => gap.text)).toEqual(expect.arrayContaining(['合成新卡没填余额', '合成美元没有人民币金额']))
  expect(before.skipped).toContainEqual({ title: '活钱够用多久', reason: expect.stringMatching(/合成新卡.*没有余额/) })
  await it.db.balanceSnapshot.updateMany({ where: { accountId: 'usd' }, data: { cnyCents: 700_000n } })
  const after = await check()
  expect(after.gaps.map(gap => gap.text)).not.toContain('合成美元没有人民币金额')
  expect(after.distribution[5].totalCents).toBe(before.distribution[5].totalCents! + 700_000)
})

it('counts a month only when every statement covers it, also when a row was merged', async () => {
  const it = await ledger({ today: '2026-05-10' })
  const intake = createIntake(it.db, it.data)
  const imports = new Imports(it.db, it.data, async (name, bytes) => ({ files: await unpack(name, bytes) }), intake.pipeline)
  const upload = async (name: string, bytes: Buffer) => expect(await imports.upload(name, bytes)).toMatchObject({ status: 'completed' })
  const pay = (date: string, id: string) => row({ date: date + ' 12:00:00', id, method: '零钱', amount: '50.00' })
  await upload('wechat.csv', csv(['01', '02', '03', '04'].flatMap(month => [pay(`2026-${month}-02`, 'a' + month), pay(`2026-${month}-28`, 'b' + month)]), { exportAt: '2026-05-01 12:00:00' }))
  expect((await it.advice.view()).months).toEqual(['2026-01', '2026-02', '2026-03', '2026-04'])
  await upload('card.eml', mail(section([cardRow({ date: '0103', posted: '0104', amount: '¥20.00' }), cardRow({ date: '0305', posted: '0306', amount: '¥20.00' })]), '2026年3月信用卡账单'))
  const view = await it.advice.view()
  expect(view.months).not.toContain('2026-04')
  expect(view.gaps.map(gap => gap.text).join()).toMatch(/招商银行信用卡账单只到/)
})

it('shows local findings and sends nothing before the switch, without a key and after switching off', async () => {
  const none = await poor({ key: '' })
  expect((await none.advice.view()).ai.state).toBe('no_key')
  await expect(none.advice.enable(true)).rejects.toThrow('DeepSeek')
  const it = await poor()
  const shown = (await it.advice.view()).ai.request
  expect((await local(it))[0]).toEqual(['local', 'reserve_low'])
  await expect(it.advice.analyze()).rejects.toThrow('没有开启')
  await it.minutes(10)
  expect(it.requests).toEqual([])
  await it.advice.enable(true)
  expect((await it.advice.analyze()).points[0]).toMatchObject({ source: 'ai', ids: ['reserve_low'], title: '合成标题', figures: [{ unit: 'cents' }, {}, { unit: 'months' }] })
  // Exactly what the page showed.
  expect(it.requests).toEqual([{ url: 'https://deepseek.invalid/chat/completions', body: shown }])
  await it.advice.enable(false)
  await it.db.balanceSnapshot.updateMany({ data: { balanceCents: 5n } })
  it.clock.now += 3 * 86_400_000
  await it.minutes(10)
  await none.minutes(10)
  expect((await local(it))[0][0]).toBe('local')
  expect([...it.requests.slice(1), ...none.requests]).toEqual([])
})

it('drops an answer that arrives after switching off', async () => {
  const it = await poor()
  await it.advice.enable(true)
  it.state.during = async () => { await it.advice.enable(false) }
  await it.advice.analyze()
  expect((await it.db.adviceState.findUniqueOrThrow({ where: { id: 1 } })).suggestions).toBeNull()
})

it.each<[string, Reply]>([
  ['an unknown id', answer(['other'])], ['digits', [{ ...answer(['reserve_low'])[0], reason: '只够 1 个月' }]],
  ['too many points', Array.from({ length: 6 }, () => answer(['reserve_low'])[0])], ['broken JSON', '{"suggestions":['], ['an error', 500], ['a timeout', 'timeout'],
])('keeps the last result after %s and tries again later', async (_, reply) => {
  const it = await poor()
  await it.advice.enable(true)
  const first = await it.advice.analyze()
  it.clock.now += 86_400_000
  it.state.reply = reply
  const failed = await it.advice.analyze()
  expect(failed.ai).toMatchObject({ failed: true, analyzedAt: first.ai.analyzedAt })
  expect(failed.points[0].source).toBe('ai')
  // Settles for five minutes, then fails twice more, each time after a longer pause.
  await it.minutes(7)
  expect(it.requests).toHaveLength(3)
  await it.minutes(1)
  expect(it.requests).toHaveLength(4)
  await it.minutes(3)
  expect(it.requests).toHaveLength(4)
  it.state.reply = answer(['reserve_low'])
  await it.minutes(1)
  expect(it.requests).toHaveLength(5)
  expect((await it.advice.view()).ai).toMatchObject({ failed: false, analyzedAt: new Date(it.clock.now).toISOString() })
})

it('runs by itself after a settled change, once a day, and only when the findings changed', async () => {
  const it = await poor()
  await it.advice.enable(true)
  await it.minutes(4)
  // A balance entered meanwhile starts the wait again.
  const enter = (cents: number, date = '2025-07-15') => it.accounts.snapshot('card', { date, balanceCents: cents })
  await enter(700_000)
  await it.minutes(5)
  expect(it.requests).toHaveLength(0)
  await it.minutes(1)
  expect(it.requests).toHaveLength(1)
  await enter(300_000)
  await it.minutes(60)
  expect(it.requests).toHaveLength(1)
  it.clock.now += 86_400_000
  await it.minutes(7)
  expect(it.requests).toHaveLength(2)
  it.clock.now += 86_400_000
  await enter(300_100)
  await it.minutes(10)
  expect(it.requests).toHaveLength(2)
  await enter(900_000)
  await it.db.importBatch.create({ data: { id: 'p', filename: 'x', status: 'pending' } })
  await it.minutes(10)
  expect(it.requests).toHaveLength(2)
  await it.db.importBatch.update({ where: { id: 'p' }, data: { status: 'completed', completedAt: new Date(it.clock.now) } })
  await it.minutes(6)
  expect(it.requests).toHaveLength(3)
  // The new month is looked at, and here its findings differ because the last complete month is another one.
  const before = (await it.db.adviceState.findUniqueOrThrow({ where: { id: 1 } })).trigger
  it.clock.now = +new Date('2025-08-01T00:01:00+08:00')
  await it.minutes(6)
  expect((await it.db.adviceState.findUniqueOrThrow({ where: { id: 1 } })).trigger).not.toBe(before)
})

it('lets only one process ask at a time', async () => {
  const it = await poor()
  await it.advice.enable(true)
  it.state.during = async () => { await expect(it.advice.analyze()).rejects.toThrow('正在分析') }
  await it.advice.analyze()
  expect(it.requests).toHaveLength(1)
})

it('hides a point until its figures change clearly', async () => {
  const it = await poor()
  const has = async () => (await local(it)).some(([, ...ids]) => ids.includes('reserve_low'))
  expect(await has()).toBe(true)
  await it.advice.dismiss(['reserve_low'])
  expect(await has()).toBe(false)
  expect(JSON.parse((await it.advice.view()).ai.request!).messages[1].content).not.toContain('reserve_low')
  const { balanceCents } = (await it.db.balanceSnapshot.findFirstOrThrow({ where: { accountId: 'card' }, orderBy: { effectiveAt: 'desc' } }))
  await it.accounts.snapshot('card', { date: '2025-07-15', balanceCents: Math.round(Number(balanceCents) * 1.1) })
  expect(await has()).toBe(false)
  await it.accounts.snapshot('card', { date: '2025-07-15', balanceCents: Math.round(Number(balanceCents) * 0.5) })
  expect(await has()).toBe(true)
  for (const ids of [undefined, [], [1]]) await expect(it.advice.dismiss(ids)).rejects.toThrow('Invalid')
})

it('drops advice whose finding is gone', async () => {
  const it = await poor()
  await it.advice.enable(true)
  expect((await it.advice.analyze()).points[0].source).toBe('ai')
  await it.accounts.snapshot('card', { date: '2025-07-15', balanceCents: 100_000_000 })
  const view = await it.advice.view()
  expect(view.points.map(point => point.source)).not.toContain('ai')
  expect(view.points.flatMap(point => point.ids)).not.toContain('reserve_low')
})

it('writes the two households for the report', async () => {
  const report: object[] = []
  for (const household of Object.values(households)) {
    const it = await ledger()
    await seedHousehold(it.db, household)
    const view = await it.advice.view()
    report.push({ name: household.name, ...view })
    expect(view.points.map(point => point.ids[0])).toEqual(household.expected)
    expect(view.months).toHaveLength(6)
  }
  if (process.env.ADVICE_REPORT) await writeFile(process.env.ADVICE_REPORT, JSON.stringify(report, null, 1))
})
