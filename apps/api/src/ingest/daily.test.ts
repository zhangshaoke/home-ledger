import Database from 'better-sqlite3'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../database'
import { migrate } from '../migrate'
import { payee } from '../modules/categories/person-name'
import { setHidden } from '../modules/hidden/hidden'
import { MatchingContributor } from '../modules/inbox/matching-contributor'
import { matchWrite } from '../modules/matching/matching'
import { MetricsService } from '../modules/metrics/metrics.service'
import { unpack } from './archive'
import { unconfirmedReason } from './daily'
import { csv, zip } from './fixtures.test-helper'
import { Imports } from './imports'
import { createIntake } from './intake'
import { prepareLedger } from './startup'
import { cardRow, dailyMail, type DailyRow, mail, section } from './parsers/cmb-credit.test-helper'
import { readMail } from './providers/mail'
import { dropTwoLogins } from './two-logins.test-helper'

jest.setTimeout(120_000)

type File = [string, Buffer]
let root: string
let template: string
const open: { db: Awaited<ReturnType<typeof connect>> }[] = []

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-daily-'))
  template = join(root, 'migrated.db')
  migrate(template)
  const db = new Database(template)
  db.exec('DELETE FROM startup_tasks')
  db.pragma('wal_checkpoint(TRUNCATE)')
  db.close()
})
afterEach(async () => { for (const { db } of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function ledger(files: File[] = [], from = template) {
  const data = await mkdtemp(join(root, 'case-'))
  const file = join(data, 'ledger.db')
  await copyFile(from, file)
  const db = await connect('file:' + file)
  const { matching, categories, pipeline } = createIntake(db, data)
  const importer = new Imports(db, data, async (name, bytes) => ({ files: await unpack(name, bytes) }), pipeline)
  const inbox = new MatchingContributor(db, matching, pipeline, categories)
  const it = {
    db, file, inbox, categories, importer,
    prepare: () => prepareLedger(db, { imports: importer, matching, categories, pipeline } as ReturnType<typeof createIntake>),
    views: async () => categories.byIds((await it.rows()).map(row => row.id)),
    accounts: async () => (await db.account.findMany({ orderBy: { id: 'asc' } })).map(account => account.id),
    // These books have no investments.
    worth: async (month: string) => {
      const { cents, reasons } = (await new MetricsService(db).overview('month', month)).netWorth.total
      return { cents, reasons: reasons.filter(reason => reason !== 'investments_missing') }
    },
    upload: async (...list: File[]) => {
      for (const [name, bytes] of list) expect(await importer.upload(name, bytes)).toMatchObject({ status: 'completed' })
    },
    rows: () => db.transaction.findMany({ where: { mergedIntoId: null }, orderBy: [{ effectiveAt: 'asc' }, { amountCents: 'asc' }], include: { postings: true, mergedCopies: true } }),
    questions: async () => (await inbox.list()).filter(item => item.detail === unconfirmedReason),
    answer: async (id: string, action: string) => inbox.act(id, { action }),
    hide: (id: string, merchant = false) => matchWrite(db, pipeline, async tx => { await setHidden(tx, id, true, merchant); return [id] }),
    balances: async () => {
      const sums = await db.posting.groupBy({ by: ['accountId', 'currency'], where: { transaction: { mergedIntoId: null, state: 'posted' } }, _sum: { amountCents: true }, orderBy: [{ accountId: 'asc' }, { currency: 'asc' }] })
      return Object.fromEntries(sums.map(item => [`${item.accountId} ${item.currency}`, Number(item._sum.amountCents)]))
    },
    figures: async () => {
      const metrics = new MetricsService(db)
      const months = []
      for (const month of ['2026-01', '2026-02']) {
        const { netWorth, income, expense, surplus, allocation, savings, pace, accountGroups, transactionCount } = await metrics.overview('month', month)
        const accounts = await metrics.accounts(month)
        // The first file with a card names its account, as before.
        const cards = accountGroups.map(group => ({ ...group, detail: null, missingBalances: group.missingBalances.length }))
        months.push({ netWorth, income, expense, surplus, allocation, savings, pace, cards, transactionCount,
          accounts: accounts.groups.map(group => ({ ...group, accounts: group.accounts.map(account => ({ ...account, name: null, updatedAt: null })).sort((a, b) => a.id.localeCompare(b.id)) })) })
      }
      return { months, balances: await it.balances() }
    },
  }
  open.push(it)
  await it.upload(...files)
  return it
}

const daily = (day: string, ...rows: DailyRow[]): File => [`daily-${day}.eml`, dailyMail(day, rows)]
const january = '2026年1月信用卡账单'
const february = '2026年2月信用卡账单'
const bill = (rows: string[][], month = january): File => ['bill.eml', mail(section(rows), month)]
type Pay = { name?: string; amount?: string; refund?: boolean; status?: string; card?: string; type?: string }
const pay = (id: string, date: string, { name = '合成小店', amount = '10.00', refund, status = '交易成功', card = '8848', type = '服装鞋帽' }: Pay = {}) =>
  [date, refund ? '退款' : type, name, '', '合成商品', refund ? '不计收支' : '支出', amount, `招商银行信用卡(${card})`, refund ? '退款成功' : status, id, '', '']
const alipay = (...rows: string[][]): File => ['alipay.csv', csv(rows, { alipay: true })]
const wechat = (id: string, date: string, name: string, amount: string): File =>
  ['wechat.csv', csv([[date, '商户消费', name, '合成', '支出', amount, '招商银行信用卡(8848)', '支付成功', id, '', '']])]
const permutations = <T>(items: T[]): T[][] => items.length < 2 ? [items]
  : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]))
const read = (bytes: Buffer) => readMail('mail.eml', bytes, { remaining: 1 << 20, entries: 0 })

it('reads time, amount, card, type and merchant of every row', async () => {
  const statement = await read(dailyMail('2026-01-05', [
    { time: '08:01:02', amount: 'CNY 1,234.50', name: '支付宝-合成 A&amp;B 店' }, { time: '09:00:00', amount: 'USD 12.00', card: '1234', name: 'SYNTHETIC SHOP' },
    { time: '10:00:00', amount: 'CNY -20.00', type: '退货' }, { time: '11:00:00', amount: '人民币 5.00', type: '预授权完成' }, { amount: 'CNY 0.00' },
  ], { subject: 'Fwd: 每日信用管家', footer: '<p>客服热线 400-000-0000，满100元可分期</p>' }))
  expect(statement).toMatchObject({ source: 'cmb_credit', exportedAt: null, parsed: 4, skipped: 1, rejected: 0, coverageNote: null })
  expect(statement.rows.map(({ date, type, method, counterparty, cents, card }) => [date, type, method, counterparty, cents, card!.currency])).toEqual([
    ['2026-01-05 08:01:02', 'purchase', '8848', '支付宝-合成 A&B 店', 123450, 'CNY'], ['2026-01-05 09:00:00', 'purchase', '1234', 'SYNTHETIC SHOP', 1200, 'USD'],
    ['2026-01-05 10:00:00', 'refund', '8848', '示例商户', 2000, 'CNY'], ['2026-01-05 11:00:00', 'purchase', '8848', '示例商户', 500, 'CNY'],
  ])
  expect((await read(dailyMail('2026-01-05', []))).rows).toEqual([])
  expect((await read(dailyMail('2026-01-05', [], { heading: '昨日没有消费记录' }))).rows).toEqual([])
})

it.each<[string, DailyRow[], Parameters<typeof dailyMail>[2]?]>([
  ['another heading', [{}], { heading: '昨日交易一览' }],
  ['an impossible day', [{}], { heading: '2026/02/30 您的消费明细如下：' }],
  ['an unknown type', [{}, { type: '预授权' }]],
  ['another amount', [{}, { amount: '¥ 10.00' }]],
  ['another precision', [{}, { amount: 'CNY 10.001' }]],
  ['another card text', [{}, { card: '88' }]],
  ['no merchant', [{ name: '' }, {}]],
  ['a time without seconds', [{}, { time: '12:00' }]],
  ['a purchase below zero', [{}, { amount: 'CNY -10.00' }]],
  ['rows in the footer', [{}], { footer: '<p>13:00:00</p><p>10.00元</p>' }],
])('imports nothing of a mail with %s', async (_, rows, options = {}) => {
  const bytes = dailyMail('2026-01-05', rows, options)
  await expect(read(bytes)).rejects.toThrow('Unrecognized CMB daily mail')
})

it('counts a daily row at once with its time, category and balance', async () => {
  const it = await ledger([daily('2026-01-05', { time: '08:30:00', amount: 'CNY 25.00', name: '合成咖啡店' }, { amount: 'CNY -5.00', type: '退货', name: '合成咖啡店' })])
  const [purchase] = await it.categories.byIds((await it.rows()).filter(row => row.kind === 'expense').map(row => row.id))
  expect(purchase).toMatchObject({ effectiveAt: '2026-01-05 08:30:00', amountCents: 2500, channel: 'cmb_credit', reason: null, categoryConfirmed: true })
  const { months, balances } = await it.figures()
  expect(months[0].expense.value).toMatchObject({ cents: 2000, partial: false })
  expect(balances).toEqual({ 'bank:招商银行:8848 CNY': -2000 })
  expect(await it.inbox.list()).toEqual([])
})

it('makes the daily row and the statement row one, in every order', async () => {
  const mails = [
    daily('2026-01-05', { time: '08:00:00', amount: 'CNY 18.00', name: '合成咖啡' }, { time: '18:00:00', amount: 'CNY 18.00', name: '合成咖啡' }),
    daily('2026-01-06', { amount: 'CNY 18.00', name: '合成咖啡' }, { amount: 'CNY 30.00', card: '1234', name: '合成超市' }, { amount: 'CNY 30.00', name: '合成超市' }),
    daily('2026-01-08', { amount: 'CNY -30.00', type: '退货', name: '合成超市' }, { amount: 'USD 12.00', name: 'SYNTHETIC SHOP' }),
  ]
  const statement = bill([
    cardRow({ date: '0105', posted: '0106', name: '合成咖啡', amount: '¥18.00' }), cardRow({ date: '0105', posted: '0106', name: '合成咖啡', amount: '¥18.00' }),
    cardRow({ date: '0106', posted: '0109', name: '另一个写法', amount: '¥18.00' }),
    cardRow({ date: '', posted: '0108', name: '合成超市', amount: '¥30.00', card: '1234' }), cardRow({ date: '0106', posted: '0107', name: '合成超市', amount: '¥30.00' }),
    cardRow({ date: '0108', posted: '0110', name: '合成超市', amount: '¥-30.00' }),
    cardRow({ date: '0108', posted: '0110', name: 'SYNTHETIC SHOP', amount: '¥86.40', country: 'US', original: 'USD 12.00' }),
  ])
  const alone = await (await ledger([statement])).figures()
  for (const order of permutations([...mails, statement])) {
    const it = await ledger(order)
    expect(await it.rows()).toHaveLength(7)
    expect(await it.db.sourceRecord.count({ where: { confirmedById: { not: null } } })).toBe(7)
    expect(await it.figures()).toEqual(alone)
    expect((await it.rows()).slice(0, 2).map(row => row.effectiveAt)).toEqual(['2026-01-05 08:00:00', '2026-01-05 18:00:00'])
    expect(await it.questions()).toEqual([])
  }
})

it('keeps the category, note, merge and hidden mark of the owner', async () => {
  const it = await ledger([
    daily('2026-01-05', { amount: 'CNY 18.00', name: '合成甲店' }, { amount: 'CNY 20.00', name: '合成乙店' }, { amount: 'CNY 40.00', name: '财付通-合成法人公司' }),
    wechat('w1', '2026-01-05 12:00:00', '合成丙店', '40.00'), wechat('w2', '2026-01-05 13:00:00', '合成丁店', '40.00'),
  ])
  const [noted, hidden] = await it.rows()
  await it.categories.patch(noted.id, { categoryId: 'leisure', note: '合成备注' })
  await it.hide(hidden.id)
  const card = (await it.db.transaction.findFirstOrThrow({ where: { counterparty: '合成法人公司', method: '财付通' } })).id
  const wallet = (await it.db.transaction.findFirstOrThrow({ where: { counterparty: '合成丁店' } })).id
  const [question] = await it.inbox.list()
  await it.inbox.act(question.id, { action: `confirm:${card}`, value: wallet })
  await it.upload(bill([
    cardRow({ date: '0105', posted: '0107', name: '甲店另名', amount: '¥18.00' }), cardRow({ date: '0104', posted: '0106', name: '乙店另名', amount: '¥20.00' }),
    cardRow({ date: '0105', posted: '0107', name: '财付通-合成法人公司', amount: '¥40.00' }),
  ]))
  expect(await it.categories.byIds([noted.id])).toMatchObject([{ counterparty: '甲店另名', categoryId: 'leisure', categorySource: 'user', note: '合成备注' }])
  expect(await it.db.transaction.findUnique({ where: { id: hidden.id } })).toMatchObject({ counterparty: '乙店另名', effectiveAt: '2026-01-04' })
  expect(await it.db.hiddenTransaction.findUnique({ where: { transactionId: hidden.id } })).toMatchObject({ hiddenAt: expect.any(Date) })
  expect(await it.db.transaction.findUnique({ where: { id: card } })).toMatchObject({ mergedIntoId: wallet })
  expect(await it.rows()).toHaveLength(4)
})

it('pairs wallet rows with a daily row as with a statement row, in every order', async () => {
  const wallets = [
    alipay(pay('1', '2026-01-05 12:00:00', { name: '合成甲店' }), pay('2', '2026-01-06 12:00:00', { name: '合成甲店', amount: '20.00' }), pay('2_R1', '2026-01-07 12:00:00', { name: '合成甲店', amount: '5.00', refund: true })),
    wechat('w1', '2026-01-05 13:00:00', '合成乙店', '10.00'),
  ]
  const mails = [
    daily('2026-01-05', { amount: 'CNY 10.00', name: '支付宝-合成法人甲公司' }, { amount: 'CNY 10.00', name: '财付通-合成法人乙公司' }),
    daily('2026-01-06', { amount: 'CNY 20.00', name: '支付宝-合成法人甲公司' }),
    daily('2026-01-07', { amount: 'CNY -5.00', type: '退货', name: '支付宝-合成法人甲公司' }),
  ]
  const rows = [
    cardRow({ date: '0105', posted: '0106', name: '支付宝-合成法人甲公司', amount: '¥10.00' }), cardRow({ date: '0105', posted: '0106', name: '财付通-合成法人乙公司', amount: '¥10.00' }),
    cardRow({ date: '0106', posted: '0107', name: '支付宝-合成法人甲公司', amount: '¥20.00' }), cardRow({ date: '0107', posted: '0108', name: '支付宝-合成法人甲公司', amount: '¥-5.00' }),
  ]
  const alone = await (await ledger([...wallets, bill(rows)])).figures()
  for (const order of permutations([...wallets, ...mails]).filter((_, i) => i % 4 === 0)) {
    const it = await ledger(order)
    expect(await it.db.transaction.count({ where: { mergedIntoId: { not: null } } })).toBe(4)
    expect(await it.figures()).toEqual(alone)
    await it.upload(bill(rows))
    expect(await it.db.transaction.count({ where: { mergedIntoId: { not: null } } })).toBe(4)
    expect(await it.figures()).toEqual(alone)
  }
})

it('hides a new daily row of a hidden merchant from the start', async () => {
  const it = await ledger([daily('2026-01-05', { name: '合成甲店' })])
  await it.hide((await it.rows())[0].id, true)
  await it.upload(daily('2026-01-06', { name: '合成甲店' }))
  expect(await it.db.hiddenTransaction.count({ where: { hiddenAt: { not: null } } })).toBe(2)
  await it.upload(bill([cardRow({ date: '0105', name: '合成甲店' }), cardRow({ date: '0106', name: '合成甲店' })]))
  expect(await it.rows()).toHaveLength(2)
  expect(await it.db.hiddenTransaction.count({ where: { hiddenAt: { not: null } } })).toBe(2)
})

it('asks about a row that no statement confirms after its period closed', async () => {
  const it = await ledger([
    daily('2026-01-05', { amount: 'CNY 50.00', name: '合成酒店' }, { amount: 'CNY 60.00', name: '合成酒店' }, { amount: 'CNY 70.00', name: '合成酒店' }),
    daily('2026-01-30', { amount: 'CNY 9.00', name: '合成小店' }),
  ])
  expect(await it.questions()).toEqual([])
  await it.upload(bill([cardRow({ date: '0110', name: '合成别家', amount: '¥1.00' })]))
  // The payment of 30 January can still be booked in February.
  const questions = await it.questions()
  expect(questions).toHaveLength(3)
  expect(questions[0]).toMatchObject({ type: 'unresolved', transactions: [{ counterparty: '合成酒店' }], actions: [{ id: 'captured' }, { id: 'not_charged' }] })
  expect((await it.figures()).months[0].expense.value.cents).toBe(19000)
  const find = (cents: number) => questions.find(item => item.transactions[0].amountCents === cents)!
  await it.answer(find(5000).id, 'not_charged')
  await it.answer(find(6000).id, 'captured')
  expect(await it.questions()).toHaveLength(1)
  expect((await it.figures()).months[0].expense.value.cents).toBe(14000)
  // The next statement has the last word, also after an answer. The answers stay for the other rows.
  await it.upload(bill([cardRow({ date: '0105', posted: '0201', name: '合成酒店', amount: '¥50.00' }), cardRow({ date: '0130', posted: '0201', name: '合成小店', amount: '¥9.00' })], february))
  expect(await it.questions()).toHaveLength(1)
  expect(await it.rows()).toHaveLength(5)
  expect((await it.figures()).months[0].expense.value.cents).toBe(19000)
})

it('does not take an unconfirmed row as proof that a closed order was paid', async () => {
  const it = await ledger([alipay(pay('1', '2026-01-05 12:00:00', { status: '交易关闭' })), daily('2026-01-05', { amount: 'CNY 10.00', name: '支付宝-合成法人公司' })])
  expect(await it.rows()).toMatchObject([{ state: 'posted', mergedCopies: [{}] }])
  await it.upload(bill([cardRow({ date: '0110', name: '合成别家', amount: '¥1.00' })]))
  expect((await it.rows()).map(row => row.reason)).toEqual(['closed_without_capture_evidence', unconfirmedReason, null])
  expect(await it.questions()).toHaveLength(1)
})

it('fills a missing day from the statement and gives every row its own partner when that mail arrives late', async () => {
  const early = daily('2026-01-28', { amount: 'CNY 10.00', name: '合成甲店' })
  const late = daily('2026-01-30', { amount: 'CNY 10.00', name: '合成乙店' })
  const first = bill([cardRow({ date: '0130', posted: '0131', name: '合成乙店二', amount: '¥10.00' })])
  const second = bill([cardRow({ date: '0128', posted: '0202', name: '合成甲店', amount: '¥10.00' })], february)
  const alone = await (await ledger([first, second])).figures()
  for (const order of permutations([early, late, first, second])) {
    const it = await ledger(order)
    expect(await it.figures()).toEqual(alone)
    expect((await it.rows()).map(row => [row.effectiveAt, row.counterparty])).toEqual([['2026-01-28 12:00:00', '合成甲店'], ['2026-01-30 12:00:00', '合成乙店二']])
  }
  // The note stays with its payment although the statement of another one came first.
  const it = await ledger([early])
  const [{ id }] = await it.rows()
  await it.categories.patch(id, { note: '合成备注' })
  await it.upload(first, second, late)
  expect(await it.categories.byIds([id])).toMatchObject([{ counterparty: '合成甲店', note: '合成备注' }])
})

it('gives the same ledger in any order for equal amounts on close days', async () => {
  let seed = 7
  const random = (below: number) => (seed = (seed * 1103515245 + 12345) % 2147483648, Math.floor(seed / 65536) % below)
  const mmdd = (day: number) => day > 31 ? '02' + String(day - 31).padStart(2, '0') : '01' + day
  for (let round = 0; round < 12; round++) {
    const days = new Map<number, DailyRow[]>()
    const bills: string[][][] = [[], []]
    for (let i = 0; i < 9; i++) {
      const [day, name, card, only] = [22 + random(9), `合成${'甲乙'[random(2)]}店`, random(5) ? '8848' : '1234', random(6)]
      if (only !== 0) days.set(day, [...days.get(day) ?? [], { name, card, amount: 'CNY 10.00', time: `${10 + i}:00:00` }])
      if (only === 1) continue
      const booked = day + 1 + random(4)
      bills[Number(booked > 31)].push(cardRow({ date: random(4) ? mmdd(day) : '', posted: mmdd(booked), name: random(4) ? name : `别名${i}`, amount: '¥10.00', card }))
    }
    const files = [...[...days].map(([day, rows]) => daily(`2026-01-${day}`, ...rows)), ...bills.flatMap((rows, i) => rows.length ? [bill(rows, [january, february][i])] : [])]
    const states = []
    for (let order = 0; order < 3; order++) {
      const it = await ledger(files.map(file => ({ file, key: random(1000) })).sort((a, b) => a.key - b.key).map(item => item.file))
      states.push((await it.rows()).map(row => [row.effectiveAt, row.counterparty, row.reason, row.card, row.postings.map(leg => Number(leg.amountCents))].join()).sort())
      expect(await it.db.account.count()).toBe(1)
      const records = await it.db.sourceRecord.findMany({ include: { transaction: true } })
      expect(records.every(record => (record.transaction === null) === (record.confirmedById !== null))).toBe(true)
    }
    expect(states[1]).toEqual(states[0])
    expect(states[2]).toEqual(states[0])
  }
})

it('takes the same mail twice, an empty day and several mails at once', async () => {
  const mails = [
    { name: 'b.eml', bytes: dailyMail('2026-01-06', [{ name: '合成乙店' }, { name: '合成乙店' }]) },
    { name: 'a.eml', bytes: dailyMail('2026-01-05', [{ name: '合成甲店' }]) }, { name: 'c.eml', bytes: dailyMail('2026-01-07', []) },
  ]
  const it = await ledger([['mails.zip', await zip(mails)]])
  expect(await it.rows()).toHaveLength(3)
  // The mail arrives once more in another envelope.
  for (const { name, bytes } of mails) await it.upload([name, bytes], [name, Buffer.concat([Buffer.from('Received: synthetic\r\n'), bytes])])
  expect(await it.rows()).toHaveLength(3)
  expect((await it.rows()).every(row => row.reason === null)).toBe(true)
})

it('gives the figures of the statement and the Alipay export alone after a month of daily mails', async () => {
  const mails: File[] = []
  const rows: string[][] = []
  const exported: string[][] = []
  for (let day = 1; day <= 31; day++) {
    const dd = String(day).padStart(2, '0')
    const posted = (delay: number) => day + delay > 31 ? '0131' : '01' + String(day + delay).padStart(2, '0')
    const date = `2026-01-${dd}`
    const today: DailyRow[] = [{ time: '08:00:00', amount: 'CNY 18.00', name: '合成咖啡' }]
    rows.push(cardRow({ date: '01' + dd, posted: posted(1), name: '合成咖啡', amount: '¥18.00' }))
    const amount = `${20 + day % 3}.50`
    today.push({ time: '12:10:00', amount: 'CNY ' + amount, name: '支付宝-合成法人餐饮公司' })
    rows.push(cardRow({ date: '01' + dd, posted: posted(1), name: '支付宝-合成法人餐饮公司', amount: '¥' + amount }))
    exported.push(pay(`a${day}`, `${date} 12:09:58`, { name: `合成餐厅${day % 4}`, amount, type: '餐饮美食' }))
    if (day % 5 === 0) {
      today.push({ time: '08:00:00', amount: 'CNY 18.00', name: '合成咖啡' }, { time: '20:00:00', amount: 'CNY 18.00', card: '1234', name: '合成咖啡' })
      rows.push(cardRow({ date: '01' + dd, posted: posted(1), name: '合成咖啡', amount: '¥18.00' }), cardRow({ date: '01' + dd, posted: posted(2), name: '合成咖啡', amount: '¥18.00', card: '1234' }))
    }
    if (day % 9 === 0) {
      today.push({ time: '21:00:00', amount: `USD ${day}.00`, name: 'SYNTHETIC SHOP' })
      rows.push(cardRow({ date: '01' + dd, posted: posted(3), name: 'SYNTHETIC SHOP LTD', amount: `¥${day * 7}.25`, country: 'US', original: `USD ${day}.00` }))
    }
    if (day % 10 === 0) {
      today.push({ time: '22:00:00', amount: 'CNY -20.50', type: '退货', name: '支付宝-合成法人餐饮公司' })
      rows.push(cardRow({ date: '01' + dd, posted: posted(1), name: '支付宝-合成法人餐饮公司', amount: '¥-20.50' }))
      exported.push(pay(`a${day - day % 3}_R1`, `${date} 22:00:00`, { name: `合成餐厅${(day - day % 3) % 4}`, amount: '20.50', refund: true }))
    }
    // The mail of one day never came.
    if (day !== 17) mails.push(daily(date, ...today))
  }
  const statement = bill(rows)
  const wallet = alipay(...exported)
  const reference = await ledger([statement, wallet])
  const alone = await reference.figures()
  const shuffled = mails.map((mail, i) => ({ mail, key: i * 7 % 31 })).sort((a, b) => a.key - b.key).map(item => item.mail)
  const orders = [
    [...mails, wallet, statement], [wallet, ...mails, statement], [...mails, statement, wallet], [statement, wallet, ...shuffled],
    [...shuffled.slice(0, 15), statement, ...shuffled.slice(15), wallet], [wallet, statement, ...[...mails].reverse()],
  ]
  for (const order of orders) {
    const it = await ledger(order)
    expect(await it.figures()).toEqual(alone)
    expect(await it.rows()).toHaveLength((await reference.rows()).length)
    expect(await it.inbox.list()).toEqual(await reference.inbox.list())
  }
})

it('takes daily mails into a ledger of the version before', async () => {
  const old = await ledger([bill([cardRow({ date: '0105', name: '合成甲店' }), cardRow({ date: '0106', name: '合成乙店' })])])
  const [{ id }] = await old.rows()
  await old.categories.patch(id, { note: '合成备注' })
  const before = await old.figures()
  await old.db.$disconnect()
  open.pop()
  const raw = new Database(old.file)
  raw.exec(dropTwoLogins)
  raw.exec("DROP TABLE loans; DROP TABLE loan_rates; DROP TABLE loan_rules; DROP TABLE loan_choices; DROP TABLE loan_payments; DROP TABLE ai_changes; DROP TABLE utility_tariffs; DROP TABLE utility_readings; DROP TABLE utility_known; DROP TABLE petrol_prices; ALTER TABLE transactions DROP COLUMN card; ALTER TABLE transactions DROP COLUMN method; ALTER TABLE import_batches DROP COLUMN day; ALTER TABLE source_records DROP COLUMN confirmedById; DELETE FROM _prisma_migrations WHERE migration_name >= '20261223180000_daily_card_mail'")
  raw.pragma('wal_checkpoint(TRUNCATE)')
  raw.close()
  expect(migrate(old.file)).toEqual(['20261223180000_daily_card_mail', '20261223190000_card_payments', '20261223200000_utilities', '20261223210000_mcp_write', '20261223220000_two_logins', '20261224100000_yuebao_name', '20261224120000_open_source', '20270101000000_loans'])
  const again = new Database(old.file)
  again.pragma('wal_checkpoint(TRUNCATE)')
  again.close()
  const it = await ledger([daily('2026-01-05', { time: '09:00:00', name: '合成甲店' })], old.file)
  expect(await it.figures()).toEqual(before)
  expect(await it.categories.byIds([id])).toMatchObject([{ effectiveAt: '2026-01-05 09:00:00', note: '合成备注' }])
})

const cardId = 'bank:招商银行:8848'

it('puts the rows of a second card into the one account of the person and shows the card', async () => {
  const statement = bill([cardRow({ date: '1220', posted: '1221', name: '合成旧店', amount: '¥30.00' })], '2025年12月信用卡账单')
  const it = await ledger([statement])
  await it.db.balanceSnapshot.create({ data: { id: 'typed', accountId: cardId, effectiveAt: '2025-12-31 23:59:59.999', balanceCents: -3000n } })
  const before = await it.worth('2025-12')
  expect(before).toEqual({ cents: -3000, reasons: [] })
  await it.upload(daily('2026-01-05', { amount: 'MYR 12.00', card: '9999', name: 'SYNTHETIC SHOP' }, { amount: 'CNY 8.00', card: '9999', name: '合成小店' }, { amount: 'CNY 5.00', name: '合成小店' }))
  await it.upload(alipay(pay('1', '2026-01-08 12:00:00', { card: '9999', name: '合成网店' })))
  expect(await it.accounts()).toEqual([cardId])
  expect(await it.worth('2025-12')).toEqual(before)
  expect(await it.worth('2026-01')).toEqual({ cents: -5300, reasons: [] })
  expect((await it.views()).map(row => [row.amountCents, row.card])).toEqual([[3000, null], [500, null], [800, '9999'], [1200, '9999'], [1000, '9999']])
})

it('keeps two accounts of older statements and gives a further card to the last statement', async () => {
  const it = await ledger([bill([cardRow({ date: '0105', name: '合成甲店' })])])
  await it.db.account.create({ data: { id: 'bank:招商银行:1234', name: '招商银行信用卡 1234', kind: 'liability' } })
  await it.upload(bill([cardRow({ date: '0205', card: '1234', name: '合成乙店' })], february), daily('2026-02-10', { card: '9999' }, { card: '8848' }, { card: '1234' }))
  expect((await it.rows()).filter(row => row.effectiveAt > '2026-02-10').map(row => [row.card, row.postings[0].accountId]).sort())
    .toEqual([['1234', 'bank:招商银行:1234'], ['8848', cardId], ['9999', 'bank:招商银行:1234']])
})

it('leaves the months before a foreign row alone and says that the statement brings the yuan amount', async () => {
  const it = await ledger([daily('2026-01-20', { name: '合成小店' }), daily('2026-02-03', { amount: 'MYR 12.00', card: '9999', name: 'SYNTHETIC SHOP' }, { amount: 'MYR -2.00', type: '退货', card: '9999', name: 'ANOTHER SHOP' })])
  const { months } = await it.figures()
  expect(months[0].expense.value).toMatchObject({ partial: false })
  expect(months[1].expense.value).toMatchObject({ cents: 0, partial: true, reasons: ['foreign_unbilled'] })
  expect((await it.worth('2026-02')).reasons).toEqual(['unverified_account'])
  expect((await it.views()).slice(1).map(row => [row.currency, row.reason, row.card])).toEqual([['MYR', 'foreign_unbilled', '9999'], ['MYR', 'foreign_unbilled', '9999']])
  expect(await it.inbox.list()).toEqual([])
  // Once the period closed without it, the row is a question like any other.
  await it.upload(bill([cardRow({ date: '0220', name: '合成别家', amount: '¥1.00' })], february))
  expect(await it.questions()).toHaveLength(2)
  expect((await it.figures()).months[1].expense.value.reasons).toEqual(['foreign_liability'])
})

it.each([
  ['the amount and currency', { name: '另一个写法', original: 'MYR 12.00' }], ['the amount with the country', { name: '另一个写法', original: '12.00(MY)' }],
  ['the amount alone', { name: '另一个写法', original: '12.00' }], ['only the merchant', { name: 'SYNTHETIC SHOP KL' }], ['something unreadable', { name: 'SYNTHETIC SHOP', original: '见附注' }],
])('gives a foreign row its yuan amount when the statement prints %s and another card', async (_, printed) => {
  const mail = daily('2026-01-05', { time: '09:30:00', amount: 'MYR 12.00', card: '9999', name: 'SYNTHETIC SHOP-Apple Pay:4321' }, { amount: 'CNY 12.00', name: '合成小店' })
  const statement = bill([cardRow({ date: '0105', posted: '0108', amount: '¥19.20', country: 'MY', ...printed }), cardRow({ date: '0105', posted: '0106', name: '合成小店', amount: '¥12.00', original: '12.00' })])
  for (const order of permutations([mail, statement])) {
    const it = await ledger(order)
    const rows = await it.views()
    expect(rows).toHaveLength(2)
    expect(rows.find(row => row.effectiveAt.endsWith('09:30:00'))).toMatchObject({ amountCents: 1920, currency: 'CNY', reason: null, counterparty: printed.name, method: 'Apple Pay' })
    expect((await it.rows()).find(row => row.effectiveAt.endsWith('09:30:00'))).toMatchObject({ card: '9999' })
    expect((await it.figures()).months[0].expense.value).toMatchObject({ cents: 3120, partial: false })
    expect(await it.accounts()).toHaveLength(1)
  }
})

it('does not take a payment in yuan for a foreign one of the same number', async () => {
  const it = await ledger([daily('2026-01-05', { amount: 'MYR 12.00', name: 'SYNTHETIC SHOP' }), bill([cardRow({ date: '0105', name: '合成小店', amount: '¥12.00', original: '12.00' })])])
  expect(await it.rows()).toHaveLength(2)
})

it('gives every foreign row one statement row whatever comes first', async () => {
  const files = [
    daily('2026-01-05', { time: '09:00:00', amount: 'MYR 12.00', card: '9999', name: 'SYNTHETIC SHOP' }), daily('2026-01-07', { time: '10:00:00', amount: 'MYR 30.00', card: '9999', name: 'SYNTHETIC SHOP' }),
    bill([cardRow({ date: '0105', posted: '0108', name: 'SYNTHETIC SHOP', amount: '¥19.20' })]), bill([cardRow({ date: '0107', posted: '0201', name: 'SYNTHETIC SHOP', amount: '¥48.00' })], february),
  ]
  for (const order of permutations(files)) {
    const it = await ledger(order)
    expect((await it.rows()).map(row => [row.effectiveAt, Number(row.amountCents), row.currency])).toEqual([['2026-01-05 09:00:00', 1920, 'CNY'], ['2026-01-07 10:00:00', 4800, 'CNY']])
  }
})

it.each([
  ['京东支付-示例商店', '示例商店', '京东支付'], ['EXAMPLE GROCER-Apple Pay:1234', 'EXAMPLE GROCER', 'Apple Pay'], ['支付宝－示例商店', '示例商店', '支付宝'],
  ['财付通-示例-分店', '示例-分店', '财付通'], ['示例商店-华为支付：1234', '示例商店', '华为支付'], ['示例商店-Some Watch:1234', '示例商店', 'Some Watch'],
  ['抖音支付-示例商店-Huawei Pay', '示例商店', '抖音支付'], ['示例商店', '示例商店', null], ['A-B STORE', 'A-B STORE', null], ['支付宝', '支付宝', null], ['Apple Pay:1234', 'Apple Pay', null],
])('reads the merchant of %s', (text, name, method) => {
  expect(payee(text)).toEqual({ name, method })
})

it('classifies, hides and pairs by the merchant alone and never shows the device', async () => {
  const it = await ledger([
    wechat('w1', '2026-01-04 12:00:00', '合成杂货', '7.00'), wechat('w2', '2026-01-05 12:00:00', '合成早点', '6.00'),
    daily('2026-01-05', { amount: 'CNY 9.00', name: '合成杂货-Apple Pay:4321' }, { amount: 'CNY 6.00', name: '财付通-合成法人公司' }, { amount: 'CNY 3.00', name: '京东支付-合成杂货' }),
  ])
  const [first] = await it.rows()
  expect((await it.views()).map(row => [row.counterparty, row.description, row.method, row.mergedCopies.length])).toEqual([
    ['合成杂货', '合成', null, 0], ['合成杂货', '合成杂货', '京东支付', 0], ['合成早点', '合成', null, 1], ['合成杂货', '合成杂货', 'Apple Pay', 0],
  ])
  expect(JSON.stringify(await it.views())).not.toContain('4321')
  await it.categories.rule({ field: 'counterparty', op: 'equals', value: '合成杂货', categoryId: 'leisure' }, '2026-01')
  expect((await it.views()).filter(row => row.categoryId === 'leisure').map(row => row.method)).toEqual([null, '京东支付', 'Apple Pay'])
  await it.hide(first.id, true)
  expect(await it.db.hiddenTransaction.count({ where: { hiddenAt: { not: null } } })).toBe(3)
  await it.upload(daily('2026-01-06', { amount: 'CNY 4.00', name: '云闪付-合成杂货-Apple Pay:4321' }))
  expect(await it.db.hiddenTransaction.count({ where: { hiddenAt: { not: null } } })).toBe(4)
})

it('lists daily mails apart from the other imports', async () => {
  const it = await ledger([bill([cardRow({ date: '0105' })]), daily('2026-01-05', {}), daily('2026-01-07', {}), daily('2026-01-06', {}), ['cmb-daily.eml', dailyMail('2026-01-08', [])]])
  await it.db.importBatch.create({ data: { id: 'bad', filename: 'cmb-daily.eml', status: 'rejected', error: 'Unrecognized CMB daily mail' } })
  expect((await it.importer.list(1)).map(batch => batch.filename)).toEqual(['bill.eml'])
  const { total, failed, batches } = await it.importer.daily()
  expect([total, failed]).toEqual([5, 1])
  expect(batches.map(batch => batch.day)).toEqual([null, '2026-01-08', '2026-01-07', '2026-01-06', '2026-01-05'])
})

it('repairs what the version before made of a second card, a foreign row and the names', async () => {
  const files = [bill([cardRow({ date: '0105', name: '合成甲店' }), cardRow({ date: '0106', posted: '0109', name: 'SYNTHETIC SHOP', amount: '¥19.20', original: '12.00' })]),
    daily('2026-01-05', { time: '09:00:00', name: '合成甲店' }), daily('2026-02-06', { amount: 'MYR 7.00', card: '9999', name: 'SYNTHETIC SHOP-Apple Pay:4321' }, { amount: 'CNY 5.00', card: '7777', name: '京东支付-合成乙店' })]
  const old = await ledger(files)
  const wanted = await old.figures()
  const views = await old.views()
  const noted = views.find(row => row.counterparty === '合成乙店')!.id
  await old.db.$disconnect()
  open.pop()
  const raw = new Database(old.file)
  raw.exec(`UPDATE transactions SET counterparty = '京东支付-合成乙店', description = '京东支付-合成乙店' WHERE counterparty = '合成乙店';
    UPDATE transactions SET counterparty = 'SYNTHETIC SHOP-Apple Pay:4321' WHERE currency = 'MYR';
    INSERT INTO accounts (id, name, kind) VALUES ('bank:招商银行:9999', '招商银行信用卡 9999', 'liability'), ('bank:招商银行:7777', '招商银行信用卡 7777', 'liability');
    UPDATE postings SET accountId = 'bank:招商银行:9999' WHERE currency = 'MYR';
    UPDATE postings SET accountId = 'bank:招商银行:7777' WHERE transactionId = '${noted}';
    INSERT INTO transaction_annotations (transactionId, note, noteEditedAt) VALUES ('${noted}', '合成备注', '2026-02-07T00:00:00.000Z');
    ALTER TABLE transactions DROP COLUMN card; ALTER TABLE transactions DROP COLUMN method; ALTER TABLE import_batches DROP COLUMN day;
    DELETE FROM _prisma_migrations WHERE migration_name = '20261223190000_card_payments'`)
  raw.close()
  expect(migrate(old.file)).toEqual(['20261223190000_card_payments'])
  const again = new Database(old.file)
  again.pragma('wal_checkpoint(TRUNCATE)')
  again.close()
  const it = await ledger([], old.file)
  expect((await it.importer.daily()).batches.map(batch => batch.day)).toEqual(['2026-02-06', '2026-01-05'])
  await it.prepare()
  expect(await it.accounts()).toEqual([cardId])
  expect(await it.figures()).toEqual(wanted)
  expect(await it.views()).toEqual(views.map(row => ({ ...row, note: row.id === noted ? '合成备注' : null })))
  await it.prepare()
  expect(await it.accounts()).toEqual([cardId])
})

it('keeps a further account that holds something of its own', async () => {
  const it = await ledger([bill([cardRow({ date: '0105' })])])
  await it.db.account.create({ data: { id: 'bank:招商银行:9999', name: '招商银行信用卡 9999', kind: 'liability' } })
  await it.upload(daily('2026-01-06', { card: '9999' }))
  await it.db.balanceSnapshot.create({ data: { id: 'typed', accountId: 'bank:招商银行:9999', effectiveAt: '2026-01-31 23:59:59.999', balanceCents: -1n } })
  await it.db.startupTask.create({ data: { name: 'rematch' } })
  await it.prepare()
  expect(await it.accounts()).toEqual([cardId, 'bank:招商银行:9999'])
})
