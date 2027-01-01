import { execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import { unpack } from '../../ingest/archive'
import { csv, row } from '../../ingest/fixtures.test-helper'
import { Imports } from '../../ingest/imports'
import { createIntake } from '../../ingest/intake'
import { cardRow, mail, section } from '../../ingest/parsers/cmb-credit.test-helper'
import { dashboardInbox } from '../categories/inbox'
import { MatchingContributor } from '../inbox/matching-contributor'
import { expectSameBooks } from '../journal/compare.test-helper'
import { MetricsService } from '../metrics/metrics.service'
import { deepSeekJob } from '../settings/ai'
import { saveCorrection } from './corrections'
import { matchWrite } from './matching'

jest.setTimeout(60_000)

type File = [string, Buffer]
let root: string
let template: string
type Ledger = Awaited<ReturnType<typeof ledger>>
const open: { db: Awaited<ReturnType<typeof connect>> }[] = []

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-cards-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
  // Migration leaves the one-time task to web startup.
  const db = await connect(`file:${template}`)
  await db.startupTask.deleteMany()
  await db.$queryRawUnsafe('PRAGMA wal_checkpoint(TRUNCATE)')
  await db.$disconnect()
})
afterEach(async () => {
  for (const { db } of open.splice(0)) try { await expectSameBooks(db) } finally { await db.$disconnect() }
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function ledger(files: File[] = []) {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(template, join(data, 'ledger.db'))
  const db = await connect(`file:${join(data, 'ledger.db')}`)
  const { matching, categories, pipeline } = createIntake(db, data)
  const importer = new Imports(db, data, async (name, bytes) => ({ files: await unpack(name, bytes) }), pipeline)
  const inbox = new MatchingContributor(db, matching, pipeline, categories)
  const merchants = dashboardInbox(db, categories, new MetricsService(db))
  const result = {
    db, matching, categories, pipeline, inbox, merchants,
    upload: async (...list: File[]) => {
      for (const [name, bytes] of list) expect(await importer.upload(name, bytes)).toMatchObject({ status: 'completed' })
    },
    wallet: (providerId: string) => db.transaction.findFirstOrThrow({ where: { sourceRecord: { providerId } }, include: { mergedCopies: true } }),
    cards: (counterparty: string) => db.transaction.findMany({ where: { counterparty, sourceRecord: { source: 'cmb_credit' } }, orderBy: { effectiveAt: 'asc' } }),
    spending: async () => (await db.posting.findMany({ where: { transaction: { mergedIntoId: null, state: 'posted', kind: { in: ['expense', 'refund'] } } } }))
      .reduce((sum, posting) => sum + Number(posting.amountCents), 0),
    state: async () => ({
      rows: await db.transaction.findMany({ orderBy: { id: 'asc' }, include: { postings: { select: { accountId: true, amountCents: true }, orderBy: { id: 'asc' } } } }),
      decisions: await db.matchDecision.findMany({ orderBy: { id: 'asc' }, select: { id: true, winnerId: true, loserId: true, status: true } }),
      classifications: await db.classification.findMany({ orderBy: { transactionId: 'asc' } }),
    }),
  }
  open.push(result)
  await result.upload(...files)
  return result
}

const method = '招商银行信用卡(8848)'
type Pay = { day?: string; time?: string; name?: string; amount?: string; type?: string; refund?: boolean; direction?: string; status?: string; method?: string }
const pay = (id: string, input: Pay = {}) => {
  const { day = '05', time = '12:00:00', name = '合成小店', amount = '10.00', type = '服装鞋帽', refund, direction = '支出', status = '交易成功' } = input
  return [`2026-01-${day} ${time}`, refund ? '退款' : type, name, '', '合成商品', refund ? '不计收支' : direction, amount,
    input.method ?? method, refund ? '退款成功' : status, id, '', '']
}
const alipay = (name: string, ...rows: string[][]): File => [name + '.csv', csv(rows, { alipay: true })]
const card = (name: string, amount = '10.00', day = '05') =>
  cardRow({ date: '01' + day, posted: '01' + String(Number(day) + 1).padStart(2, '0'), name, amount: '¥' + amount })
const bill = (name: string, ...rows: string[][]): File => [name + '.eml', mail(section(rows))]

const permutations = <T>(items: T[]): T[][] => items.length < 2 ? [items]
  : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]))

it('pairs wallet card rows by channel, day and amount in every import order', async () => {
  const files = [
    alipay('ali', pay('1', { name: '合成甲店' }), pay('2', { day: '06', name: '合成乙店', amount: '20.00' }),
      pay('3', { day: '06', time: '18:00:00', name: '合成乙店', amount: '20.00' }), pay('4', { day: '07', name: '合*' }),
      pay('4_R1', { day: '09', name: '合*', amount: '3.00', refund: true }), pay('5', { day: '10', amount: '50.00' })),
    ['wx.csv', csv([row({ id: 'w1', date: '2026-01-05 13:00:00', amount: '10.00', label: '合成丙店' })])] as File,
    bill('cmb', card('支付宝-支付宝-合成法人甲公司'), card('支付宝-合成法人乙公司', '20.00', '06'), card('支付宝-合成法人乙公司', '20.00', '06'),
      card('支付宝-合成法人丁公司', '10.00', '07'), card('支付宝-合成法人丁公司', '-3.00', '09'), card('财付通-合成法人丙公司'),
      card('支付宝-合成法人戊公司', '50.00', '11')),
  ]
  const states = []
  for (const order of permutations(files)) {
    const it = await ledger(order)
    states.push(await it.state())
    expect(await it.db.matchDecision.count({ where: { status: 'auto' } })).toBe(6)
    expect((await it.wallet('1')).mergedCopies.map(copy => copy.counterparty)).toEqual(['支付宝-支付宝-合成法人甲公司'])
    expect((await it.wallet('w1')).mergedCopies.map(copy => copy.counterparty)).toEqual(['财付通-合成法人丙公司'])
    // A different trade date is a different payment.
    expect((await it.wallet('5')).mergedCopies).toEqual([])
    expect(await it.spending()).toBe(-(1000 + 2000 * 2 + 1000 - 300 + 5000 * 2 + 1000))
    expect((await it.inbox.list())).toEqual([])
  }
  for (const state of states) expect(state).toEqual(states[0])
})

it('keeps cards of the other wallet and cards without a prefix on their own rules', async () => {
  const it = await ledger([
    alipay('ali', pay('1'), pay('2', { day: '08', amount: '30.00', name: '合成直付店' }), pay('3', { day: '12', amount: '40.00' })),
    bill('cmb', card('财付通-合成小店'), card('合成直付店', '30.00', '10'), card('合成别家', '40.00', '12')),
  ])
  expect((await it.db.matchDecision.findMany()).map(item => item.winnerId)).toEqual([(await it.wallet('2')).id])
  expect(await it.inbox.list()).toEqual([])
})

it('does not let an abandoned order compete with the paid one', async () => {
  const it = await ledger([
    alipay('ali', pay('1', { status: '交易关闭' }), pay('2', { time: '12:05:00' })),
    bill('cmb', card('支付宝-合成法人甲公司')),
  ])
  expect((await it.wallet('2')).mergedCopies).toHaveLength(1)
  expect(await it.wallet('1')).toMatchObject({ state: 'unresolved', mergedCopies: [] })
  await it.upload(bill('late', card('支付宝-合成法人甲公司'), card('支付宝-合成法人甲公司')))
  // A second card row proves that the closed order was charged as well.
  expect(await it.wallet('1')).toMatchObject({ state: 'posted', reason: null, mergedCopies: [{}] })
  expect((await it.wallet('2')).mergedCopies).toHaveLength(1)
})

it('pairs equal names of an unequal group and asks about the rest in every order', async () => {
  const files = [
    alipay('a', pay('1', { name: '合成甲店' }), pay('2', { name: '合成乙店' })),
    alipay('b', pay('3', { name: '合成丙店' })),
    bill('cmb', card('支付宝-合成乙店'), card('支付宝-合成法人公司')),
  ]
  const states = []
  let last: Ledger | undefined
  for (const order of permutations(files)) {
    const it = last = await ledger(order)
    states.push(await it.state())
    expect((await it.wallet('2')).mergedCopies.map(copy => copy.counterparty)).toEqual(['支付宝-合成乙店'])
    const [question, ...others] = await it.inbox.list()
    expect(others).toEqual([])
    expect(question).toMatchObject({ type: 'match' })
    expect(question.transactions.map(entry => entry.counterparty).sort()).toEqual(['合成丙店', '合成甲店', '支付宝-合成法人公司'].sort())
  }
  for (const state of states) expect(state).toEqual(states[0])
  const it = last!
  const [question] = await it.inbox.list()
  await it.inbox.act(question.id, { action: question.actions[0].id, value: (await it.wallet('3')).id })
  expect((await it.wallet('3')).mergedCopies).toHaveLength(1)
  expect(await it.inbox.list()).toEqual([])
  expect(await it.spending()).toBe(-3000)
  await it.upload(alipay('again', pay('9', { day: '20' })))
  expect((await it.wallet('3')).mergedCopies).toHaveLength(1)
})

it('keeps an undone automatic pair apart and leaves its twin merged', async () => {
  const it = await ledger([
    alipay('ali', pay('1'), pay('2', { time: '18:00:00' })), bill('cmb', card('支付宝-合成法人公司'), card('支付宝-合成法人公司')),
  ])
  expect(await it.spending()).toBe(-2000)
  const undone = await it.wallet('1')
  const copy = undone.mergedCopies[0].id
  await matchWrite(it.db, it.pipeline, tx => it.matching.undo(tx, undone.id))
  const check = async () => {
    expect((await it.wallet('1')).mergedCopies).toEqual([])
    expect((await it.wallet('2')).mergedCopies).toHaveLength(1)
    expect(await it.db.transaction.findUnique({ where: { id: copy } })).toMatchObject({ mergedIntoId: null })
    expect(await it.inbox.list()).toEqual([])
  }
  await check()
  await it.upload(alipay('other', pay('9', { day: '20' })))
  await check()
  // The separated card row can still find a later wallet row, but only the owner decides that.
  await it.upload(alipay('later', pay('3', { time: '19:00:00', name: '合成晚到店' })))
  const [question] = await it.inbox.list()
  expect(question).toMatchObject({ type: 'match' })
  await matchWrite(it.db, it.pipeline, async tx => it.matching.confirm(tx, undone.id, copy))
  expect((await it.wallet('1')).mergedCopies.map(row => row.id)).toEqual([copy])
  const [remaining, ...others] = await it.inbox.list()
  expect(others).toEqual([])
  expect(remaining.transactions).toHaveLength(3)
  expect(remaining.transactions.map(entry => entry.id)).not.toContain(undone.id)
})

it('links card refunds to the only fitting purchase and keeps the others out of the inbox', async () => {
  const purchases = bill('buy', card('支付宝-合成法人公司', '80.00', '03'), card('合成航空', '90.00', '04'), card('合成两次', '60.00', '04'),
    card('合成两次', '70.00', '05'), card('合成太少', '5.00', '04'), card('合成后买', '50.00', '20'))
  const refunds = bill('refund', card('支付宝-合成法人公司', '-8.00', '09'), card('合成航空', '-9.00', '09'), card('合成两次', '-6.00', '09'),
    card('合成两次', '-65.00', '10'), card('合成太少', '-6.00', '09'), card('合成后买', '-5.00', '09'))
  const wallet = alipay('ali', pay('1', { day: '03', amount: '80.00', type: '文化休闲' }))
  const states = []
  let last: Ledger | undefined
  for (const order of permutations([purchases, refunds, wallet])) {
    const it = last = await ledger(order)
    states.push(await it.state())
    const refund = async (name: string, cents = 0) => (await it.db.transaction.findMany({ where: { counterparty: name, kind: 'refund' } }))
      .find(item => !cents || Number(item.amountCents) === cents)!
    expect(await refund('支付宝-合成法人公司')).toMatchObject({ parentId: (await it.wallet('1')).id, reason: null })
    expect(await refund('合成航空')).toMatchObject({ parentId: (await it.cards('合成航空'))[0].id, reason: null })
    expect(await refund('合成两次', 6500)).toMatchObject({ parentId: (await it.cards('合成两次')).find(item => item.amountCents === 7000n)!.id, reason: null })
    for (const open of [await refund('合成两次', 600), await refund('合成太少'), await refund('合成后买')]) {
      expect(open).toMatchObject({ parentId: null, reason: 'unlinked_refund', state: 'posted' })
    }
    expect(await it.inbox.list()).toEqual([])
    expect((await it.merchants.list()).flatMap(item => item.transactions).filter(entry => entry.kind === 'refund')).toEqual([])
    expect(await it.spending()).toBe(-(8000 + 9000 + 6000 + 7000 + 500 + 5000 - 800 - 900 - 600 - 6500 - 600 - 500))
  }
  for (const state of states) expect(state).toEqual(states[0])
  const it = last!
  const [linked] = (await it.cards('合成航空')).filter(item => item.kind === 'refund')
  const [other] = await it.cards('合成太少')
  await matchWrite(it.db, it.pipeline, async tx => {
    await saveCorrection(tx, linked.id, { action: 'link_refund', value: other.id })
    return [linked.id]
  })
  await it.upload(bill('more', card('合成其他', '1.00', '25')))
  expect(await it.db.transaction.findUnique({ where: { id: linked.id } })).toMatchObject({ parentId: other.id, reason: null })
})

async function recorder() {
  const bodies: string[] = []
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += String(chunk)
    bodies.push(body)
    const labels = JSON.parse(JSON.parse(body).messages[1].content) as string[]
    response.setHeader('content-type', 'application/json')
    response.end(JSON.stringify({ choices: [{ message: { content: JSON.stringify({
      results: labels.map((_, index) => ({ index, categoryId: 'food-2', unsure: false })) }) } }] }))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address() as { port: number }
  const request: typeof fetch = (_, init) => fetch(`http://127.0.0.1:${port}`, init)
  return {
    names: () => [...new Set(bodies.flatMap(body => JSON.parse(JSON.parse(body).messages[1].content) as string[]))].sort(),
    text: () => bodies.join('\n'),
    run: async (db: Parameters<typeof deepSeekJob>[0]) => {
      await db.dashboardSettings.upsert({ where: { id: 1 }, create: { id: 1, aiEnabled: true }, update: {} })
      await deepSeekJob(db, { baseUrl: 'https://deepseek.invalid', apiKey: 'fixture-deepseek-key' }, request).run()
    },
    close: async () => { server.closeAllConnections(); await new Promise(done => server.close(done)) },
  }
}

it('never sends a name that belongs to a payment to a person', async () => {
  const wallet = alipay('ali', pay('1', { name: '某*' }), pay('2', { day: '06', name: '某*' }), pay('3', { day: '06', name: '合成商户甲店' }),
    pay('4', { day: '07', name: '合成代付人', type: '亲友代付' }), pay('5', { day: '08', name: '合成公开商户' }))
  const cards = bill('cmb', card('支付宝-合成私密全称一'), card('支付宝-合成私密全称二', '10.00', '06'), card('支付宝-合成私密全称三', '10.00', '07'),
    card('支付宝-合成公开法人公司', '10.00', '08'), card('支付宝-支付宝-赵钱孙', '11.00', '09'), card('财付通-欧阳合成', '12.00', '09'),
    card('李周', '13.00', '09'), card('支付宝-吴*', '14.00', '09'), card('支付宝-合成私密全称一', '15.00', '20'),
    card('合成普通连锁公司', '16.00', '09'))
  const ai = await recorder()
  try {
    for (const files of [[wallet, cards], [cards, wallet]]) {
      const it = await ledger(files)
      await ai.run(it.db)
      // Undoing the pair must not release the full name.
      const { id } = await it.wallet('1')
      await matchWrite(it.db, it.pipeline, tx => it.matching.undo(tx, id))
      await ai.run(it.db)
      expect(await it.db.classification.count({ where: { source: 'ai', label: null } })).toBe(0)
    }
    expect(ai.names()).toEqual(['合成公开商户', '合成商户甲店', '合成普通连锁公司'])
    expect(ai.text()).not.toMatch(/私密|赵钱孙|欧阳|李周|吴|某|代付人/)
  } finally { await ai.close() }
})

it('sends nothing before an upgraded ledger was matched', async () => {
  const it = await ledger([alipay('ali', pay('1', { name: '合成公开商户' }))])
  const ai = await recorder()
  try {
    await it.db.startupTask.create({ data: { name: 'rematch' } })
    await ai.run(it.db)
    expect(ai.names()).toEqual([])
    await it.db.startupTask.deleteMany()
    await ai.run(it.db)
    expect(ai.names()).toEqual(['合成公开商户'])
  } finally { await ai.close() }
})

it('maps provider categories without sending them', async () => {
  const balance = '账户余额'
  const it = await ledger([alipay('ali',
    ['2026-01-05 09:00:00', '投资理财', '合成基金', '', '余额宝-2026.01.04-收益发放', '不计收支', '0.23', '', '交易成功', '1', '', ''],
    pay('2', { type: '爱车养车', method: balance }), pay('3', { type: '收入', direction: '收入', method: balance }))])
  const ai = await recorder()
  try {
    await ai.run(it.db)
    expect(ai.names()).toEqual([])
  } finally { await ai.close() }
  const view = async (id: string) => (await it.categories.byIds([(await it.wallet(id)).id]))[0]
  expect(await view('1')).toMatchObject({ categoryName: '利息', parentCategoryName: '其他收入', categorySource: 'provider' })
  expect(await view('2')).toMatchObject({ categoryName: '用车', parentCategoryName: '交通出行', categorySource: 'provider' })
  expect(await view('3')).toMatchObject({ categoryName: '其他', parentCategoryName: '其他收入', categorySource: 'provider' })
})

it('keeps the merchant choice of the owner when the card row merges later', async () => {
  const it = await ledger([bill('cmb', card('支付宝-合成法人公司'))])
  await it.db.$transaction(tx => it.categories.learnMerchant(tx, '支付宝-合成法人公司', 'shopping'))
  await it.upload(alipay('ali', pay('1', { type: '文化休闲' })))
  const category = async () => (await it.categories.byIds([(await it.wallet('1')).id]))[0].categoryId
  expect(await category()).toBe('shopping')
  await it.db.$transaction(tx => it.categories.learnMerchant(tx, '支付宝-合成法人公司', 'leisure'))
  expect(await category()).toBe('leisure')
})
