import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import { CategoriesService } from '../../modules/categories/categories.service'
import { dashboardInbox } from '../../modules/categories/inbox'
import { expectSameBooks } from '../../modules/journal/compare.test-helper'
import { MatchingContributor } from '../../modules/inbox/matching-contributor'
import { assignCounterparts } from '../../modules/matching/counterparts'
import { MetricsService } from '../../modules/metrics/metrics.service'
import { unpack } from '../archive'
import { CardInbox } from '../card-question'
import { Imports } from '../imports'
import { createIntake } from '../intake'
import cib from './cib-debit-xlsx/sample.test-helper'
import citic from './citic-credit-xls/sample.test-helper'
import hsbc from './hsbchk-debit-csv/sample.test-helper'
import hsbcCredit from './hsbchk-credit-csv/sample.test-helper'
import type { Sample } from './sample.test-helper'
import td from './td-debit-csv/sample.test-helper'

jest.setTimeout(60_000)

let root: string
let template: string
let db: Awaited<ReturnType<typeof connect>>
let books: ReturnType<typeof open>
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-foreign-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
})
beforeEach(async () => {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(template, join(data, 'ledger.db'))
  db = await connect('file:' + join(data, 'ledger.db'))
  books = open(data)
})
afterEach(async () => { try { await expectSameBooks(db) } finally { await db.$disconnect() } })
afterAll(() => rm(root, { recursive: true, force: true }))

function open(data: string) {
  const { pipeline, matching, categories } = createIntake(db, data)
  const imports = new Imports(db, data, async (name, bytes, _password, cards) => ({ files: await unpack(name, bytes, undefined, [], cards) }), pipeline)
  const cards = new CardInbox(db, imports)
  return {
    cards, pairs: new MatchingContributor(db, matching, pipeline, categories),
    async upload(sample: Sample, cells = sample.cells(), card = '5500') {
      const { id } = await imports.upload(sample.file, await sample.write(cells))
      for (const input of [{ action: 'digits', value: card }, { action: `new:${card}` }]) {
        const [question] = await cards.list()
        if (question) await cards.act(question.id, input)
      }
      expect(await db.importBatch.findUnique({ where: { id } })).toMatchObject({ status: 'completed', error: null })
    },
    async accounts(day = '2026-01-31') {
      const ledger = await new MetricsService(db).read()
      const shown = await Promise.all(ledger.accounts.filter(item => item.kind !== 'clearing').map(item => ledger.accountSummary(item, day)))
      return Object.fromEntries(shown.map(({ id, currency, balance }) => [id.replace('bank:', ''), `${currency} ${balance.cents}`]))
    },
    /** Works everything out again, as the start of a new version does. */
    again: async () => { await db.$transaction(async tx => pipeline.run(tx, (await tx.transaction.findMany({ select: { id: true } })).map(row => row.id))) },
    january: async () => {
      const { income, expense } = (await new MetricsService(db).read()).totals({ from: '2026-01-01', to: '2026-01-31' })
      return { income, expense }
    },
    transfers: async () => (await db.transaction.findMany({ where: { kind: 'transfer', mergedIntoId: null }, include: { postings: true }, orderBy: [{ effectiveAt: 'asc' }, { currency: 'asc' }] }))
      .map(({ currency, reason, postings }) => {
        const sums = new Map<string, bigint>()
        for (const leg of postings) sums.set(`${leg.accountId} ${leg.currency}`, (sums.get(`${leg.accountId} ${leg.currency}`) ?? 0n) + leg.amountCents)
        return [currency, reason, ...[...sums].flatMap(([account, cents]) => cents ? [`${account} ${cents}`] : []).sort()]
      }),
  }
}

type Payment = [day: string, cents: number, type: string, name?: string, number?: string]
/** The file of CIB for one account under a card. */
function account(words: string, payments: Payment[], card = '6229000000001357') {
  const whole = cib.cells()
  const top = whole.slice(0, 11).map(row => row[0] === '卡内账户' ? [row[0], words] : row[0] === '账户账号' ? [row[0], card] : row)
  let balance = 1_000_000
  const yuan = (cents: number) => (cents / 100).toFixed(2)
  return [...top, ...payments.map(([day, cents, type, name = '', number = '']) => [`${day} 10:00:00`, day, cents < 0 ? yuan(-cents) : '', cents > 0 ? yuan(cents) : '', yuan(balance += cents), type, name, '', number, '', '手机银行', '']), whole[whole.length - 1]]
}
const yuanWords = '001 活期储蓄存款 人民币'
const hkdWords = '002 活期储蓄存款 港币 现汇'
const usdWords = '003 活期储蓄存款 美元 现汇'
const open2 = 'unknown_transfer_counterpart'

test('each currency of a card is an account of its own, in its currency and outside of the sums in yuan', async () => {
  await books.upload(hsbc)
  const stored = await db.account.findMany({ where: { id: { startsWith: 'bank:' } }, orderBy: { id: 'asc' } })
  expect(stored.map(({ id, name, currency, kind }) => [id, name, currency, kind])).toEqual([
    ['bank:香港汇丰银行:5500', '香港汇丰银行 5500', 'CNY', 'bank'],
    ['bank:香港汇丰银行:5500:HKD', '香港汇丰银行 5500 HKD', 'HKD', 'bank'],
    ['bank:香港汇丰银行:5500:USD', '香港汇丰银行 5500 USD', 'USD', 'bank'],
  ])
  // The balances printed for the last row of each account.
  expect(await books.accounts()).toEqual({ '香港汇丰银行:5500': 'CNY 280450', '香港汇丰银行:5500:HKD': 'HKD 1319212', '香港汇丰银行:5500:USD': 'USD 15895' })
  expect(await books.accounts('2026-01-14')).toMatchObject({ '香港汇丰银行:5500:HKD': 'HKD 1546117' })
  // Only the rows in yuan: 3000.00 in, 75.50 and 120.00 out.
  expect(await books.january()).toEqual({ income: expect.objectContaining({ cents: 300_000, partial: true, reasons: expect.arrayContaining(['foreign_liability']) }), expense: expect.objectContaining({ cents: 7_550 + 12_000 }) })
  const worth = await (await new MetricsService(db).read()).netWorth('2026-01-31')
  expect(worth.total).toMatchObject({ cents: 280_450, partial: true, reasons: expect.arrayContaining(['foreign_liability']) })
  // No posting is in the account of another currency.
  for (const leg of await db.posting.findMany({ include: { account: true } })) expect(leg.currency).toBe(leg.account.currency)
  for (const shot of await db.balanceSnapshot.findMany({ where: { account: { currency: { not: 'CNY' } } } })) expect(shot.cnyCents).toBeNull()
})

test('a credit card in two currencies is two debts', async () => {
  await books.upload(hsbcCredit)
  expect(await books.accounts()).toEqual({ '香港汇丰银行:5500': `CNY ${326_616 + 2_500 - 2_790 * 2 - 109_914}`, '香港汇丰银行:5500:HKD': `HKD ${50_000 + 1_000 - 2_790 - 101 - 30_000 - 17_950}` })
  expect((await books.january()).expense).toMatchObject({ cents: 2_790 * 2 + 109_914 - 2_500, partial: true })
})

test('the account in yuan is the same with and without the others', async () => {
  const state = async () => ({
    accounts: await db.account.findMany({ where: { id: 'bank:兴业银行:1357' } }),
    snapshots: await db.balanceSnapshot.findMany({ where: { accountId: 'bank:兴业银行:1357' }, orderBy: { id: 'asc' } }),
    rows: await db.transaction.findMany({ where: { currency: 'CNY' }, orderBy: { id: 'asc' }, include: { postings: { select: { accountId: true, amountCents: true, currency: true, effectiveAt: true }, orderBy: { accountId: 'asc' } } } }),
    totals: (await books.january()).expense.cents,
  })
  await books.upload(cib)
  const before = await state()
  await books.upload(cib, account(hkdWords, [['2026-01-09', -45_070, '跨行消费'], ['2026-01-16', -80_000, '信用卡还款', '兴业银行信用卡中心'], ['2026-01-20', 5, '存款利息']]))
  expect(await state()).toEqual(before)
  expect(await books.accounts()).toMatchObject({ '兴业银行:1357:HKD': `HKD ${1_000_000 - 45_070 - 80_000 + 5}` })
})

test('an account that is in the books stays as it is', async () => {
  const id = 'bank:中信银行:4321:USD'
  // What an older version made for dollars on a card.
  const old = await db.account.create({ data: { id, name: '美元卡', kind: 'liability' } })
  await books.upload(citic, citic.cells().map(row => row.map(cell => cell === '人民币' ? '美元' : cell)))
  expect(await db.posting.count({ where: { accountId: id } })).toBeGreaterThan(0)
  expect(await db.account.findUnique({ where: { id } })).toEqual(old)
})

describe('an exchange between two own accounts', () => {
  // The numbers are equal on purpose. Seven hundred yuan are not seven hundred dollars.
  const files = [account(yuanWords, [['2026-01-14', -70_000, '购汇', '测试甲', '6229000000001357']]), account(usdWords, [['2026-01-14', 70_000, '购汇', '测试甲', '6229000000001357']]),
    account(yuanWords, [['2026-01-20', 36_000, '结汇', '测试甲']]), account(usdWords, [['2026-01-20', -5_000, '结汇', '测试甲']])]
  const rows = [
    ['CNY', open2, 'bank:兴业银行:1357 CNY -70000', 'in-transit CNY 70000'], ['USD', open2, 'bank:兴业银行:1357:USD USD 70000', 'in-transit USD -70000'],
    ['CNY', open2, 'bank:兴业银行:1357 CNY 36000', 'in-transit CNY -36000'], ['USD', open2, 'bank:兴业银行:1357:USD USD -5000', 'in-transit USD 5000'],
  ]
  test.each([['in order', [0, 1, 2, 3]], ['the other way round', [3, 2, 1, 0]]])('is two open transfers and never income or spending, %s', async (_, order) => {
    for (const i of order) await books.upload(cib, files[i])
    expect(await books.transfers()).toEqual(rows)
    expect(await books.january()).toMatchObject({ income: { cents: 0 }, expense: { cents: 0 } })
    expect((await books.pairs.list()).map(item => item.title).sort()).toHaveLength(4)
  })

  test('stays a transfer when the owner names the other account, and each account keeps its own money', async () => {
    for (const cells of files.slice(0, 2)) await books.upload(cib, cells)
    const before = await books.accounts()
    for (const [currency, other] of [['CNY', 'bank:兴业银行:1357:USD'], ['USD', 'bank:兴业银行:1357']]) {
      const row = await db.transaction.findFirstOrThrow({ where: { currency } })
      const item = (await books.pairs.list()).find(item => item.transactions.some(entry => entry.id === row.id))!
      await books.pairs.act(item.id, { action: 'funding_account', value: other })
    }
    expect((await books.transfers()).map(([currency, reason]) => [currency, reason])).toEqual([['CNY', null], ['USD', null]])
    expect(await books.accounts()).toEqual(before)
    expect(await books.january()).toMatchObject({ income: { cents: 0 }, expense: { cents: 0 } })
  })
})

/** The file of HSBC. It never says that a payment is an exchange. */
function hsbcRows(payments: [day: string, currency: string, cents: number, text: string][]) {
  const balances: Record<string, number> = {}
  const printed = (cents: number) => (cents / 100).toFixed(2)
  return [hsbc.cells()[0], ...payments.map(([day, currency, cents, text]) =>
    [day.split('-').reverse().join('/'), text, printed(cents), currency, printed(balances[currency] = (balances[currency] ?? 900_000) + cents), currency]).reverse()]
}

describe('an exchange that the bank does not name', () => {
  const sold: [string, string, number, string] = ['2026-01-15', 'HKD', -200_000, 'ONLINE TRANSFER TO 90-876543-2']
  const bought: [string, string, number, string] = ['2026-01-15', 'CNY', 180_000, 'ONLINE TRANSFER FROM 90-876543-2']
  const asked = async () => (await books.pairs.list()).filter(item => item.id.startsWith('unresolved:exchange:'))
  const kinds = async () => (await db.transaction.findMany({ orderBy: [{ effectiveAt: 'asc' }, { amountCents: 'asc' }, { currency: 'asc' }] })).map(row => `${row.kind} ${row.currency} ${row.amountCents}`)

  test('is a question, and nothing changes before the answer', async () => {
    await books.upload(hsbc, hsbcRows([sold, bought]))
    const [item, ...more] = await asked()
    expect(more).toEqual([])
    expect(item).toMatchObject({ type: 'unresolved', detail: 'possible_exchange', month: '2026-01', actions: [{ id: 'exchange', input: 'none' }, { id: 'no_exchange', input: 'none' }] })
    expect(item.title).toBe('2026-01-15 · 香港汇丰银行 5500 HKD 转出 HK$2,000.00 · 香港汇丰银行 5500 转入 ¥1,800.00')
    expect(item.transactions.map(row => row.currency)).toEqual(['HKD', 'CNY'])
    expect(await kinds()).toEqual(['income CNY 180000', 'expense HKD 200000'])
    expect((await books.january()).income).toMatchObject({ cents: 180_000 })
  })

  test('is a transfer after a yes, each account keeps its money, and the same file again changes nothing', async () => {
    const cells = hsbcRows([sold, bought])
    await books.upload(hsbc, cells)
    const before = await books.accounts()
    await books.pairs.act((await asked())[0].id, { action: 'exchange' })
    const check = async () => {
      expect(await asked()).toEqual([])
      expect(await books.pairs.list()).toEqual([])
      expect(await books.transfers()).toEqual([
        ['CNY', null, 'bank:香港汇丰银行:5500 CNY 180000', 'bank:香港汇丰银行:5500:HKD CNY -180000'],
        ['HKD', null, 'bank:香港汇丰银行:5500 HKD 200000', 'bank:香港汇丰银行:5500:HKD HKD -200000'],
      ])
      expect(await books.january()).toMatchObject({ income: { cents: 0 }, expense: { cents: 0 } })
      expect(await books.accounts()).toEqual(before)
    }
    await check()
    // A longer file with the same rows, and everything worked out again.
    await books.upload(hsbc, hsbcRows([sold, bought, ['2026-01-28', 'HKD', 100, 'INTEREST CREDIT']]))
    expect((await books.transfers()).length).toBe(2)
    await books.again()
    expect((await books.transfers()).length).toBe(2)
    expect(await books.january()).toMatchObject({ income: { cents: 0 }, expense: { cents: 0 } })
    await expect(books.pairs.act('unresolved:exchange:gone', { action: 'exchange' })).rejects.toThrow('changed')
  })

  test('stays income and spending after a no, and is not asked again', async () => {
    await books.upload(hsbc, hsbcRows([sold, bought]))
    await books.pairs.act((await asked())[0].id, { action: 'no_exchange' })
    await books.upload(hsbc, hsbcRows([sold, bought, ['2026-01-28', 'HKD', 100, 'INTEREST CREDIT']]))
    expect(await asked()).toEqual([])
    expect(await kinds()).toEqual(['income CNY 180000', 'expense HKD 200000', 'income HKD 100'])
  })

  test('another answer than these two is refused', async () => {
    await books.upload(hsbc, hsbcRows([sold, bought]))
    const [{ id }] = await asked()
    for (const action of ['captured', 'not_charged', 'funding_account', 'confirm:x']) await expect(books.pairs.act(id, { action, value: 'bank:香港汇丰银行:5500' })).rejects.toThrow()
    expect(await kinds()).toEqual(['income CNY 180000', 'expense HKD 200000'])
  })

  test('the other side can be a bank that names it', async () => {
    await books.upload(cib, account(yuanWords, [['2026-01-14', -70_000, '购汇', '测试甲']]))
    await books.upload(hsbc, hsbcRows([['2026-01-16', 'USD', 10_000, 'TEST PERSON HC1260100000000017']]))
    const [item] = await asked()
    expect(item.transactions.map(row => row.currency)).toEqual(['CNY', 'USD'])
    await books.pairs.act(item.id, { action: 'exchange' })
    expect(await books.transfers()).toEqual([
      ['CNY', null, 'bank:兴业银行:1357 CNY -70000', 'bank:香港汇丰银行:5500:USD CNY 70000'],
      ['USD', null, 'bank:兴业银行:1357 USD -10000', 'bank:香港汇丰银行:5500:USD USD 10000'],
    ])
    expect(await books.pairs.list()).toEqual([])
  })

  const other = (day: string, currency: string, cents: number, text: string): typeof sold => [day, currency, cents, text]
  test.each([
    ['the same direction', [sold, other('2026-01-15', 'CNY', -180_000, 'ONLINE TRANSFER TO 90-876543-2')]],
    ['the same currency', [sold, other('2026-01-15', 'HKD', 180_000, 'ONLINE TRANSFER FROM 90-876543-2')]],
    ['four days apart', [sold, other('2026-01-19', 'CNY', 180_000, 'ONLINE TRANSFER FROM 90-876543-2')]],
    ['four days apart, the other way round', [sold, other('2026-01-11', 'CNY', 180_000, 'ONLINE TRANSFER FROM 90-876543-2')]],
    ['a purchase', [other('2026-01-15', 'HKD', -200_000, 'POS PURCHASE EXAMPLE SHOP'), bought]],
    ['a salary', [sold, other('2026-01-15', 'CNY', 180_000, 'SALARY PAYMENT EXAMPLE COMPANY')]],
    ['a row without a known meaning', [sold, other('2026-01-15', 'CNY', 180_000, 'EXAMPLE CREDIT')]],
    ['two possible partners', [sold, bought, other('2026-01-16', 'USD', 25_000, 'ONLINE TRANSFER FROM 90-876543-3')]],
    ['two possible partners on the other side', [sold, bought, other('2026-01-13', 'USD', -25_000, 'ONLINE TRANSFER TO 90-876543-3')]],
  ])('is not asked about: %s', async (_, rows) => {
    await books.upload(hsbc, hsbcRows([...rows].sort(([a], [b]) => a < b ? -1 : 1)))
    expect(await asked()).toEqual([])
  })

  test.each([['in', ['2026-01-10', -500_000, '示例摘要', '示例公司'], ['2026-01-11', 540_000, '结汇', '示例银行']], ['out', ['2026-01-11', 500_000, '示例摘要', '示例公司'], ['2026-01-10', -540_000, '购汇', '示例银行']]] as [string, Payment, Payment][])(
    'is between the two accounts when only the money that went %s is named, whatever was imported first', async (_, yuan, hkd) => {
      for (const files of [[[yuanWords, yuan], [hkdWords, hkd]], [[hkdWords, hkd], [yuanWords, yuan]]] as [string, Payment][][]) {
        for (const [words, payment] of files) await books.upload(cib, account(words, [payment]))
        await books.pairs.act((await asked())[0].id, { action: 'exchange' })
        const check = async () => expect((await books.transfers()).sort()).toEqual([
          ['CNY', null, `bank:兴业银行:1357 CNY ${yuan[1]}`, `bank:兴业银行:1357:HKD CNY ${-yuan[1]}`], ['HKD', null, `bank:兴业银行:1357 HKD ${-hkd[1]}`, `bank:兴业银行:1357:HKD HKD ${hkd[1]}`],
        ].map(([currency, reason, ...legs]) => [currency, reason, ...legs.sort()]))
        await check()
        await books.again()
        await check()
        for (const table of ['ownerCorrection', 'matchDecision', 'observation', 'posting', 'transaction', 'sourceRecord', 'balanceSnapshot', 'importBatch'] as const) await (db[table] as { deleteMany(): Promise<unknown> }).deleteMany()
      }
    })

  test('three days apart is still asked, and a no makes room for the next partner', async () => {
    await books.upload(hsbc, hsbcRows([['2026-01-12', 'CNY', 180_000, 'ONLINE TRANSFER FROM 90-876543-2'], sold]))
    const [first] = await asked()
    await books.pairs.act(first.id, { action: 'no_exchange' })
    await books.upload(hsbc, hsbcRows([['2026-01-17', 'USD', 25_000, 'ONLINE TRANSFER FROM 90-876543-3']]))
    expect((await asked()).map(item => item.transactions.map(row => row.currency))).toEqual([['HKD', 'USD']])
  })

  test.each(['HKD', 'CNY'])('a hidden row is not shown in a question: %s', async currency => {
    await books.upload(hsbc, hsbcRows([sold, bought]))
    const row = await db.transaction.findFirstOrThrow({ where: { currency } })
    await db.hiddenTransaction.create({ data: { transactionId: row.id, hiddenAt: new Date() } })
    expect(await asked()).toEqual([])
  })

  test('a row that is one payment together with another file is not asked about', async () => {
    await books.upload(hsbc, hsbcRows([sold, bought]))
    const row = await db.transaction.findFirstOrThrow({ where: { currency: 'CNY' } })
    await db.matchDecision.create({ data: { id: 'merged', winnerId: row.id, loserId: 'other', status: 'auto' } })
    expect(await asked()).toEqual([])
  })

  test('a second payment in the same direction is no partner', async () => {
    await books.upload(hsbc, hsbcRows([sold, bought, other('2026-01-16', 'CNY', -50_000, 'ONLINE TRANSFER TO 90-876543-4')]))
    expect((await asked()).map(item => item.transactions.map(row => row.currency))).toEqual([['HKD', 'CNY']])
  })

  test('the repayment of a card beside a named exchange is no partner', async () => {
    await books.upload(cib, account(yuanWords, [['2026-01-14', 70_000, '结汇', '测试甲']]))
    await books.upload(cib, account(hkdWords, [['2026-01-15', -30_000, '信用卡还款', '示例银行信用卡中心']]))
    expect(await db.transaction.findFirst({ where: { currency: 'HKD' } })).toMatchObject({ kind: 'transfer', category: '信用卡还款' })
    await books.upload(hsbc, hsbcRows([['2026-01-16', 'USD', -10_000, 'ONLINE TRANSFER TO 90-876543-2']]))
    expect((await asked()).map(item => item.transactions.map(row => row.currency))).toEqual([['USD', 'CNY']])
  })
})

describe('the other account of a transfer', () => {
  const other = '6229000000003333'
  test('is the one with the same currency and the printed digits', async () => {
    await books.upload(cib, account(hkdWords, [['2026-01-02', 100, '存款利息']], other))
    await books.upload(cib, account(yuanWords, [['2026-01-12', -60_000, '转账转出', '测试甲', other]]))
    // Only the account in Hong Kong dollars ends in 3333, and yuan cannot have gone there.
    expect(await books.transfers()).toEqual([['CNY', open2, 'bank:兴业银行:1357 CNY -60000', 'in-transit CNY 60000']])
    await books.upload(cib, account(hkdWords, [['2026-01-13', -70_000, '转账转出', '测试甲', other]]))
    await books.upload(cib, account(yuanWords, [['2026-01-02', 100, '存款利息']], other))
    expect(await books.transfers()).toEqual([
      ['CNY', null, 'bank:兴业银行:1357 CNY -60000', 'bank:兴业银行:3333 CNY 60000'],
      ['HKD', null, 'bank:兴业银行:1357:HKD HKD -70000', 'bank:兴业银行:3333:HKD HKD 70000'],
    ])
  })

  test('two own accounts in one currency find each other', async () => {
    await books.upload(cib, account(hkdWords, [['2026-01-12', -60_000, '转账转出', '测试甲', other]]))
    await books.upload(cib, account(hkdWords, [['2026-01-13', 60_000, '汇款汇入', '测试甲', '6229000000001357']], other))
    expect(await books.transfers()).toEqual([['HKD', null, 'bank:兴业银行:1357:HKD HKD -60000', 'bank:兴业银行:3333:HKD HKD 60000']])
  })

  test('is not a card or a deposit in yuan', async () => {
    await db.account.create({ data: { id: 'bank:兴业银行:8888', name: '兴业银行 8888', kind: 'liability' } })
    const cells = account(hkdWords, [['2026-01-16', -80_000, '信用卡还款', '兴业银行信用卡中心']])
    await books.upload(cib, cells)
    const waiting = [['HKD', open2, 'bank:兴业银行:1357:HKD HKD -80000', 'in-transit HKD 80000']]
    expect(await books.transfers()).toEqual(waiting)
    // No bank here names a deposit in another currency yet, so the category says it.
    await db.transaction.updateMany({ data: { category: '大额存单' } })
    await db.$transaction(tx => assignCounterparts(tx, new Set()))
    expect(await books.transfers()).toEqual(waiting)
    expect(await db.account.count({ where: { id: { startsWith: 'deposit:' } } })).toBe(0)
  })
})

test('a second file without a number offers the card once, whatever its currencies', async () => {
  const offered = async () => (await books.cards.list())[0].actions.map(({ id, label }) => [id, label])
  const ask = async (sample: Sample, cells: string[][]) => {
    const imports = new Imports(db, await mkdtemp(join(root, 'ask-')), async (name, bytes) => ({ files: await unpack(name, bytes) }), createIntake(db, root).pipeline)
    await imports.upload(sample.file, await sample.write(cells))
    return offered()
  }
  await books.upload(hsbc)
  expect(await ask(hsbc, hsbc.cells('2026-01-20'))).toEqual([['card:5500', '香港汇丰银行 5500'], ['digits', '确定']])
  await db.importBatch.deleteMany({ where: { status: 'waiting_card' } })
  // TD has no account in yuan at all.
  await books.upload(td, td.cells('', '2026-01-12'), '7700')
  expect(await ask(td, td.cells('2026-01-16'))).toEqual([['card:7700', '道明银行 7700'], ['digits', '确定']])
})

test('further statements ask for a value in yuan once for each account, about the latest balance', async () => {
  const inbox = dashboardInbox(db, new CategoriesService(db), new MetricsService(db))
  const asked = async () => (await inbox.list()).filter(item => item.type === 'foreign_liability').map(item => [item.accountId, item.detail])
  await books.upload(td, td.cells('', '2026-01-12'), '7700')
  await books.upload(td, td.cells('2026-01-08', '2026-01-21'), '7700')
  await books.upload(td, td.cells('2026-01-16'), '7700')
  expect(await db.balanceSnapshot.count()).toBeGreaterThan(3)
  expect(await asked()).toEqual([['bank:道明银行:7700:CAD', expect.stringContaining('CAD 3017.48')]])
})
