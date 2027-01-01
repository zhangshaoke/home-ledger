import Database from 'better-sqlite3'
import { copyFile, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { migrate } from '../migrate'
import { ledgerTools } from '../modules/mcp/tools'
import { createServices } from '../services'
import { digest, unpack } from './archive'
import { csv, row, zip } from './fixtures.test-helper'
import { Imports, type parseInWorker } from './imports'
import { createIntake } from './intake'
import { applyStatements } from './ledger'
import { cardRow, mail, section } from './parsers/cmb-credit.test-helper'
import { withoutNames } from './people'
import { prepareLedger } from './startup'
import { ali, alipayFile, headers, headerValues, rowsOfA, rowsOfB } from './two-logins.test-helper'

jest.setTimeout(60_000)
const year = { from: '2026-01-01', to: '2026-12-31' }
const wallet = 'alipay-balance'
const second = 'alipay-balance:2'
type File = [string, Buffer]
const fileA: File = ['a.csv', alipayFile(rowsOfA, headers.a)]
const fileB: File = ['b.csv', alipayFile(rowsOfB, headers.b)]

let root: string
let template: string
let mixed: string
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-logins-'))
  template = join(root, 'empty.db')
  migrate(template)
  // Written by commit ab55507 from the two files above, as if they were of one person.
  mixed = join(root, 'mixed.db')
  const db = new Database(mixed)
  db.exec(await readFile(resolve('src/ingest/two-logins.test-helper.sql'), 'utf8'))
  db.close()
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function ledger(files: File[] = [], from = template, originals: File[] = []) {
  const data = await mkdtemp(join(root, 'case-'))
  const file = join(data, 'ledger.db')
  await copyFile(from, file)
  if (from !== template) migrate(file)
  await mkdir(join(data, 'originals'))
  for (const [, bytes] of originals) await writeFile(join(data, 'originals', digest(bytes)), bytes)
  const start = async () => {
    const db = await connect('file:' + file)
    open.push(db)
    const { parseInWorker: parse } = jest.requireActual(resolve('dist/ingest/imports.js')) as { parseInWorker: typeof parseInWorker }
    const intake = createIntake(db, data)
    intake.imports = new Imports(db, data, parse, intake.pipeline)
    await prepareLedger(db, intake)
    const services = createServices(db, intake)
    const inbox = async (type: string) => (await Promise.all(services.inbox.map(part => part.list()))).flat().filter(item => item.type === type)
    return {
      db, data, file, intake, services, inbox,
      upload: (...[name, bytes]: File) => intake.imports.upload(name, bytes),
      answer: async (action: string, index = 0) => services.inbox.find(part => part.types.includes('login'))!.act((await inbox('login'))[index].id, { action }),
      row: (providerId: string, login = '%') => db.transaction.findFirstOrThrow({
        where: { sourceRecord: { providerId, ...(login !== '%' && { sourceAccount: login }) } }, include: { postings: { orderBy: { amountCents: 'asc' } }, mergedCopies: true, sourceRecord: true },
      }),
      totals: async () => {
        const { income, expense } = (await services.metrics.read()).totals(year)
        return [income.cents, expense.cents]
      },
      balances: async (date = '2026-12-31') => {
        const metrics = await services.metrics.read()
        return new Map(await Promise.all(metrics.accounts.map(async account => [account.id, (await metrics.balanceAt(account, date)).cents] as const)))
      },
      dump: () => {
        const raw = new Database(file, { readonly: true })
        const tables = raw.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").pluck().all() as string[]
        const all = Object.fromEntries(tables.map(name => [name, (raw.prepare(`SELECT * FROM "${name}"`).all() as object[]).sort((a, b) => JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)]))
        raw.close()
        return all
      },
    }
  }
  const it = await start()
  for (const [name, bytes] of files) expect(await it.upload(name, bytes)).toMatchObject({ error: null })
  return { ...it, start }
}
type Ledger = Awaited<ReturnType<typeof ledger>>
const accountsOf = async (it: Pick<Ledger, 'row'>, id: string) => (await it.row(id)).postings.map(leg => leg.accountId)

async function noHeaderValue(it: Ledger) {
  const answers = JSON.stringify([it.dump(), await it.intake.imports.list(1), (await Promise.all(it.services.inbox.map(part => part.list()))).flat()], (_, value) => typeof value === 'bigint' ? String(value) : value)
  for (const value of headerValues) expect(answers).not.toContain(value)
}

it('gives two people accounts of their own and the same household totals in both orders', async () => {
  const logs = ['log', 'info', 'warn', 'error', 'debug'].map(name => jest.spyOn(console, name as 'log'))
  const results = []
  for (const [first, last] of [[fileA, fileB], [fileB, fileA]]) {
    const it = await ledger([first, last])
    const isFirst = first === fileA
    const [a, b] = isFirst ? ['', ':2'] : [':2', '']
    expect((await it.row('a-lunch')).postings).toMatchObject([{ accountId: wallet + a, amountCents: -2000n }])
    expect((await it.row('b-lunch')).postings).toMatchObject([{ accountId: wallet + b, amountCents: -700n }])
    expect([await accountsOf(it, 'a-huabei'), await accountsOf(it, 'b-huabei')]).toEqual([['huabei' + a], ['huabei' + b]])
    expect(await accountsOf(it, 'b-personal')).toEqual([wallet + b])
    // The transfer is neither spending nor income, and the family payment and its refund count once, where they were paid.
    const transfer = await it.row('a-to-b')
    expect(transfer).toMatchObject({ kind: 'transfer', mergedIntoId: null, mergedCopies: [{}], postings: [{ accountId: wallet + a, amountCents: -6600n }, { accountId: wallet + b, amountCents: 6600n }] })
    for (const id of ['family', 'family-refund']) expect((await it.row('b-' + id)).mergedIntoId).toBe((await it.row('a-' + id)).id)
    const names = new Map((await it.db.account.findMany()).map(account => [account.id, account.name]))
    expect([names.get(wallet), names.get(second), names.get('huabei:2')]).toEqual(['余额宝', '余额宝', isFirst ? '花呗/信用购' : '花呗'])
    expect((await it.db.account.findMany({ where: { personId: 2 }, orderBy: { id: 'asc' } })).map(account => account.id)).toEqual(
      ['alipay-balance:2', ...(isFirst ? ['bank:中国光大银行:1234'] : []), 'huabei:2'])
    const balances = await it.balances()
    results.push({ totals: await it.totals(), balances: [balances.get(wallet + a), balances.get(wallet + b), balances.get('huabei' + a), balances.get('huabei' + b)] })
    expect((await it.intake.imports.list(1)).map(batch => [batch.filename, batch.coverage[0].person]).sort()).toEqual(
      [['a.csv', isFirst ? '我' : '家人'], ['b.csv', isFirst ? '家人' : '我']])
    await noHeaderValue(it)
  }
  expect(results[1]).toEqual(results[0])
  expect(results[0].totals[0]).toBe(140_012)
  // a: 20 + 30 + 8.80 - 1.80, b: 7 + 40 + 4 + 11 + 12 + 13 + 14. b-open has no account yet.
  expect(results[0].totals[1]).toBe(15_800)
  for (const spy of logs) {
    for (const value of headerValues) expect(JSON.stringify(spy.mock.calls)).not.toContain(value)
    spy.mockRestore()
  }
})

it('understands the ways of payment of the second person', async () => {
  const it = await ledger([fileA, fileB])
  expect([await accountsOf(it, 'b-credit'), await accountsOf(it, 'b-credit-plain')]).toEqual([['huabei:2'], ['huabei:2']])
  expect((await it.row('b-repay')).kind).toBe('transfer')
  expect((await accountsOf(it, 'b-repay')).sort()).toEqual([second, 'huabei:2'])
  expect(await it.row('b-upgrade')).toMatchObject({ kind: 'income', state: 'posted', postings: [{ accountId: second, amountCents: 12n }] })
  expect(await accountsOf(it, 'b-card-long')).toEqual(await accountsOf(it, 'b-card-short'))
})

it('keeps 花呗 and 信用购 of every bank in one bill that the repayments pay off', async () => {
  const repay = (id: string, amount: string, party: string, text: string) => ali(id, { amount, type: '信用借还', party, text, direction: '不计收支', status: '还款成功', method: '账户余额', at: '2026-03-20 08:00:00' })
  const spent = ['花呗', '光大银行信用购', '建设银行信用购', '信用购'].map((method, i) => ali('spent-' + i, { amount: '10.00', method }))
  const it = await ledger([fileA, ['b.csv', alipayFile(spent.slice(0, 1), headers.b)]])
  const names = async () => (await it.db.account.findMany({ where: { kind: 'liability' }, orderBy: { id: 'asc' } })).map(account => [account.id, account.name])
  expect(await names()).toEqual([['huabei', '花呗'], ['huabei:2', '花呗']])
  await it.upload('more.csv', alipayFile([...spent, repay('both', '15.00', '花呗|信用购', '自动还款-花呗|信用购2026年02月账单'),
    repay('by-hand', '10.00', '花呗|信用购', '主动还款-花呗|信用购2026年02月账单'), repay('early', '8.00', '花呗', '花呗提前还款'), repay('plain', '7.00', '信用购', '信用购主动还款')], headers.b, '2026-05-01 08:00:00'))
  expect(await names()).toEqual([['huabei', '花呗'], ['huabei:2', '花呗/信用购']])
  for (const id of ['both', 'by-hand', 'early', 'plain']) {
    expect(await it.row(id)).toMatchObject({ kind: 'transfer', reason: null, postings: [{ accountId: second }, { accountId: 'huabei:2' }] })
  }
  expect((await it.db.posting.aggregate({ where: { accountId: 'huabei:2' }, _sum: { amountCents: true } }))._sum.amountCents).toBe(0n)
  await it.db.account.update({ where: { id: 'huabei:2' }, data: { name: '合成账单' } })
  await it.upload('last.csv', alipayFile([ali('last', { amount: '1.00', method: '信用购' })], headers.b, '2026-06-01 08:00:00'))
  expect(await names()).toEqual([['huabei', '花呗'], ['huabei:2', '合成账单']])
})

it('takes a repayment that names only the bank as a transfer to its one credit card', async () => {
  const repay = (id: string, bank: string, method: string) => ali(id, { amount: '50.00', type: '信用借还', party: bank, text: '信用卡还款', direction: '不计收支', status: '还款成功', method, at: '2026-03-20 08:00:00' })
  const paid = (id: string, method: string) => ali(id, { amount: '9.00', method })
  const it = await ledger([['a.csv', alipayFile([paid('p1', '华夏银行信用卡(4321)'), paid('p2', '中国光大银行信用卡(5678)'),
    repay('r1', '华夏银行', '账户余额'), repay('r2', '光大银行', '光大银行储蓄卡(1234)'), repay('r3', '兴业银行', '账户余额')], headers.a)],
    // The card of another person says nothing about this one.
    ['b.csv', alipayFile([paid('p3', '兴业银行信用卡(1111)')], headers.b)]])
  const legs = async (id: string) => { const { kind, state, reason, postings } = await it.row(id); return [kind, state, reason, ...postings.map(leg => leg.accountId)] }
  expect(await legs('r1')).toEqual(['transfer', 'posted', null, wallet, 'bank:华夏银行:4321'])
  expect(await legs('r2')).toEqual(['transfer', 'posted', null, 'bank:光大银行:1234', 'bank:中国光大银行:5678'])
  expect(await legs('r3')).toEqual(['transfer', 'posted', 'unknown_transfer_counterpart', wallet, 'in-transit'])
  expect(await it.totals()).toEqual([0, 2700])
  // With a second card of the bank the row does not say which one it was.
  await it.upload('more.csv', alipayFile([paid('p4', '华夏银行信用卡(8765)')], headers.a, '2026-05-01 08:00:00'))
  expect(await legs('r1')).toEqual(['transfer', 'posted', 'unknown_transfer_counterpart', wallet, 'in-transit'])
})

it('takes 国家补贴 as a promotion', async () => {
  const it = await ledger([['a.csv', alipayFile([ali('subsidy', { amount: '88.00', method: '账户余额&国家补贴' })], headers.a)]])
  expect(await it.row('subsidy')).toMatchObject({ kind: 'expense', state: 'posted', reason: null, postings: [{ accountId: wallet, amountCents: -8800n }] })
})

it('splits the books of the version before by the original files and keeps what the owner said', async () => {
  const old = new Database(mixed, { readonly: true })
  expect(old.prepare('SELECT count(DISTINCT sourceAccount) FROM source_records').pluck().get()).toBe(1)
  const ids = old.prepare('SELECT id FROM transactions').pluck().all()
  old.close()
  const it = await ledger([], mixed, [fileA, fileB])
  const fresh = await ledger([fileA, fileB])
  expect((await it.db.transaction.findMany({ select: { id: true } })).map(entry => entry.id).sort()).toEqual(ids.sort())
  for (const id of ['a-lunch', 'b-lunch', 'a-huabei', 'b-huabei', 'a-to-b', 'b-credit-plain', 'b-repay', 'b-personal', 'b-card-long', 'b-card-short', 'b-upgrade']) {
    const legs = async (from: Ledger) => { const { kind, state, postings } = await from.row(id); return { kind, state, legs: postings.map(leg => [leg.accountId, leg.amountCents]) } }
    expect([id, await legs(it)]).toEqual([id, await legs(fresh)])
  }
  // The owner had chosen 支付宝 for this payment, and it was the Alipay of that person.
  expect(await it.row('b-open')).toMatchObject({ state: 'posted', postings: [{ accountId: second, amountCents: -300n }] })
  const [income, expense] = await fresh.totals()
  expect(await it.totals()).toEqual([income, expense! + 300])
  // The balance that was entered for the first person stays, at its date and before it.
  expect(await it.db.balanceSnapshot.findMany()).toMatchObject([{ accountId: wallet, balanceCents: 100_000n }])
  expect((await it.balances('2026-03-31')).get(wallet)).toBe(100_000)
  expect((await it.balances('2026-02-28')).get(wallet)).toBe(100_000 + 2000 + 6600 + 880 - 180)
  expect(await it.db.holding.findMany({ orderBy: { id: 'asc' }, select: { id: true, accountId: true, trades: { select: { cashTransactionId: true }, where: { cashTransactionId: { not: null } } } } })).toEqual([
    { id: 'fund:900001', accountId: 'alipay-invest', trades: [{ cashTransactionId: (await it.row('a-fund')).id }] },
    { id: 'fund:alipay:2:900001', accountId: 'alipay-invest:2', trades: [{ cashTransactionId: (await it.row('b-fund')).id }] },
  ])
  expect((await it.db.account.findMany({ where: { personId: 2 }, orderBy: { id: 'asc' } })).map(account => account.id)).toEqual(['alipay-balance:2', 'alipay-invest:2', 'bank:中国光大银行:1234', 'huabei:2'])
  expect((await it.services.investments.holdingsAt('2026-03-31')).map(item => item.accountPerson)).toEqual(['我', '老婆'])
  // Each account of funds says how many it still holds, and no other account does.
  const counted = (await it.services.metrics.accounts('2026-03')).groups.flatMap(group => group.accounts).filter(account => account.fundCount !== undefined)
  expect(counted.map(account => [account.id, account.fundCount])).toEqual([['alipay-invest', 1], ['alipay-invest:2', 1]])
  expect(await it.inbox('login')).toEqual([])
  await noHeaderValue(it)
  const before = it.dump()
  await it.db.$disconnect()
  const again = await it.start()
  expect(again.dump()).toEqual(before)
  // The files count for the same people when they come again.
  expect(await again.upload(...fileB)).toMatchObject({ status: 'completed' })
  expect(again.dump()).toEqual(before)
})

it('takes books of real size through the update', async () => {
  const count = 1500
  const day = (i: number) => new Date(Date.UTC(2025, 6, 1 + i % 270)).toISOString().slice(0, 10)
  const time = (i: number) => `${day(i)} ${String(8 + i % 12).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00`
  const rowsOf = (who: 'a' | 'b') => Array.from({ length: count }, (_, i) => {
    const own = { at: time(i), amount: (5 + i % 400 / 4).toFixed(2), party: `合成店铺${i % 90}` }
    // Every 30th row is a transfer from A to B, every 30th a payment of A for B.
    if (i % 30 === 1) return ali(`${who}-${i}`, { ...own, type: '转账红包', text: '转账', method: '余额', direction: who === 'a' ? '支出' : '收入' })
    if (i % 30 === 2) return ali(`${who}-${i}`, who === 'a' ? { ...own, type: '亲友代付', text: '亲情卡' } : { ...own, direction: '不计收支', method: '亲情卡(合成甲)' })
    if (who === 'b' && i % 3 === 0) return ali(`b-${i}`, { ...own, method: '光大银行信用购' })
    return ali(`${who}-${i}`, { ...own, method: i % 2 ? '招商银行信用卡(8848)' : '余额宝' })
  })
  const files = [alipayFile(rowsOf('a'), headers.a), alipayFile(rowsOf('b'), headers.b)]
  const cards = Array.from({ length: 10 }, (_, m) => mail(section(Array.from({ length: 150 }, (_, n) => {
    const i = (n * 10 + m) * 2 + 1
    return cardRow({ date: day(i).slice(5).replace('-', ''), name: `支付宝-合成店铺${i % 90}`, amount: '¥' + (5 + i % 400 / 4).toFixed(2) })
  })), `2026年${m + 1}月信用卡账单`))
  const it = await ledger([])
  // The version before had one account for all of them.
  await it.db.$transaction(async tx => {
    const changed: string[] = []
    for (const [i, bytes] of [...files, ...cards].entries()) {
      const name = i < files.length ? `${i}.csv` : `${i}.eml`
      const [{ hash, statement }] = await unpack(name, bytes)
      const { source, parsed } = statement
      await tx.importBatch.create({ data: { id: hash, filename: name, status: 'completed', createdAt: new Date(Date.UTC(2026, 3, 1, 0, i)), completedAt: new Date(),
        coverage: JSON.stringify([{ hash, source, parsed, skipped: 0, rejected: 0, headerTotal: parsed, coverageNote: null }]) } })
      await writeFile(join(it.data, 'originals', hash), bytes)
      changed.push(...await applyStatements(tx, hash, [{ hash, statement }]))
    }
    await it.services.pipeline.run(tx, changed)
    // It could not read these ways of payment.
    await tx.$executeRaw`DELETE FROM postings WHERE accountId = 'huabei'`
    await tx.$executeRaw`UPDATE transactions SET state = 'unresolved', reason = 'unknown_funding_account' WHERE id NOT IN (SELECT transactionId FROM postings) AND state = 'posted'`
    await tx.startupTask.createMany({ data: [{ name: 'rematch' }, { name: 'open_rows' }] })
  }, { timeout: 60_000 })
  expect(await it.db.sourceRecord.groupBy({ by: ['sourceAccount'], where: { source: 'alipay' }, _count: true })).toEqual([{ sourceAccount: 'alipay', _count: 2 * count }])
  await it.db.$disconnect()
  const from = performance.now()
  const again = { ...it, ...await it.start() }
  console.info('update start with 3,000 wallet and 1,500 card rows (ms)', Math.round(performance.now() - from))
  expect(await again.db.sourceRecord.groupBy({ by: ['sourceAccount'], where: { source: 'alipay' }, _count: true, orderBy: { sourceAccount: 'asc' } }))
    .toEqual([{ sourceAccount: 'alipay', _count: count }, { sourceAccount: 'alipay:2', _count: count }])
  expect(await accountsOf(again, 'b-3')).toEqual(['huabei:2'])
  expect(await again.row('a-1')).toMatchObject({ kind: 'transfer', mergedCopies: [{ id: (await again.row('b-1')).id }] })
  expect((await again.row('b-2')).mergedIntoId).toBe((await again.row('a-2')).id)
  expect(await again.db.transaction.count({ where: { kind: 'transfer', sourceRecord: { source: 'alipay' }, mergedIntoId: null } })).toBe(count / 30)
  // The pages work at this size, and so does the next import.
  await again.inbox('unresolved')
  await again.upload('next.csv', alipayFile([...rowsOf('b'), ali('b-next', { amount: '1.00' })], headers.b, '2026-06-01 08:00:00'))
  expect(await accountsOf(again, 'b-next')).toEqual([second])
})

it('asks whose a stored file is when its original is gone, and moves it then', async () => {
  const it = await ledger([], mixed, [fileA])
  expect(await accountsOf(it, 'b-lunch')).toEqual([wallet])
  const [question, ...others] = await it.inbox('login')
  expect(others).toEqual([])
  expect(question).toMatchObject({ title: '这份支付宝账单是谁的？', detail: 'b.csv · 15 笔', actions: [{ id: 'login:alipay', label: '我' }, { id: 'login:new:2', label: '老婆' }] })
  expect(question.transactions.length).toBeGreaterThan(0)
  await it.answer('login:new:2')
  expect(await it.inbox('login')).toEqual([])
  expect(await accountsOf(it, 'b-lunch')).toEqual([second])
  expect((await it.row('a-to-b')).kind).toBe('transfer')
  const before = it.dump()
  expect((await it.start()).dump()).toEqual(before)
  // The same rows in a file with a name show who it was.
  const [name, bytes]: File = ['b2.csv', alipayFile([...rowsOfB, ali('b-new', { amount: '1.00' })], headers.b, '2026-06-01 08:00:00')]
  await it.upload(name, bytes)
  expect(await accountsOf(it, 'b-new')).toEqual([second])
  await noHeaderValue(it)
})

it('asks for a locked archive after the update, and answers the rest at once', async () => {
  const it = await ledger([fileA])
  const files = [1, 2, 3].map(n => alipayFile([ali('locked-' + n, { amount: n + '.00' })], headers.b, `2026-0${n + 3}-01 08:00:00`))
  for (const [i, bytes] of files.entries()) {
    const archive = await zip([{ name: 'x.csv', bytes }], 'secret')
    const batch = await it.upload(`locked-${i}.zip`, archive)
    expect(batch.status).toBe('waiting_password')
    expect(await it.intake.imports.password(batch.id, 'secret')).toMatchObject({ status: 'completed' })
  }
  // As an older version left it: one account, no word about people.
  await it.db.$executeRaw`UPDATE import_batches SET coverage = json_remove(coverage, '$[0].login', '$[0].markers')`
  await it.db.$executeRaw`UPDATE source_records SET sourceAccount = 'alipay'`
  await it.db.$executeRaw`UPDATE postings SET accountId = 'alipay-balance' WHERE accountId = 'alipay-balance:2'`
  await it.db.loginMarker.deleteMany()
  await it.db.$disconnect()
  const again = { ...it, ...await it.start() }
  expect((await again.inbox('login')).map(item => item.detail)).toEqual(['locked-0.zip · 1 笔', 'locked-1.zip · 1 笔', 'locked-2.zip · 1 笔'])
  await again.answer('login:new:2')
  const [question] = await again.inbox('login')
  expect(question.actions.map(action => action.id)).toEqual(['login:alipay', 'login:alipay:2', 'rest:alipay', 'rest:alipay:2'])
  await again.answer('rest:alipay:2')
  expect(await again.inbox('login')).toEqual([])
  for (const n of [1, 2, 3]) expect(await accountsOf(again, 'locked-' + n)).toEqual([second])
  expect(await accountsOf(again, 'a-lunch')).toEqual([wallet])
})

it.each([
  ['moves along with the row', undefined, 'loan'], ['moves along, also that it is no instalment', undefined, null], ['gives way to the one that the other row has', null, 'loan'], ['gives way to the one that the other row has, a loan', 'loan', null],
] as const)('an answer about a loan %s', async (_, own, old) => {
  const it = await ledger([fileA])
  for (const n of [1, 2]) {
    // The later export prints another text for the same order, so nothing tells that both files are of one person.
    const paid = ali('b-loan', { amount: '500.00', party: '示例支付公司', method: '光大银行储蓄卡(1234)', text: ['示例分期', '示例分期账单'][n - 1] })
    const bytes = alipayFile([paid, ali('only-' + n, { amount: n + '.00' })], headers.b, `2026-0${n + 3}-01 08:00:00`)
    const batch = await it.upload(`locked-${n}.zip`, await zip([{ name: 'x.csv', bytes }], 'secret'))
    await it.intake.imports.password(batch.id, 'secret')
  }
  // As an older version left it: one account, no word about people.
  await it.db.$executeRaw`UPDATE import_batches SET coverage = json_remove(coverage, '$[0].login', '$[0].markers')`
  await it.db.$executeRaw`UPDATE source_records SET sourceAccount = 'alipay'`
  await it.db.$executeRaw`UPDATE postings SET accountId = 'alipay-balance' WHERE accountId = 'alipay-balance:2'`
  await it.db.loginMarker.deleteMany()
  await it.db.account.create({ data: { id: 'loan', name: '示例车贷', kind: 'liability', dashboardGroup: 'loan', mode: 'manual', personId: 1 } })
  await it.db.loan.create({ data: { accountId: 'loan', dueDay: 5, converted: false } })
  await it.db.balanceSnapshot.create({ data: { id: 'loan', accountId: 'loan', balanceCents: -1_000_000n, effectiveAt: '2026-01-01 15:59:59.999' } })
  await it.db.loanChoice.create({ data: { transactionId: (await it.row('b-loan')).id, loanId: old } })
  await it.db.$disconnect()
  const again = { ...it, ...await it.start() }
  await again.answer('login:new:2')
  // One file is of the other person now, and the other one is still open. Both print the row.
  const heir = (await again.row('b-loan', 'alipay:2')).id
  expect(heir).not.toBe((await again.row('b-loan', 'alipay')).id)
  if (own !== undefined) await again.db.loanChoice.create({ data: { transactionId: heir, loanId: own } })
  await again.answer('login:alipay:2')
  expect(await again.db.sourceRecord.count({ where: { providerId: 'b-loan' } })).toBe(1)
  expect(await again.db.loanChoice.findMany()).toEqual([{ transactionId: heir, loanId: own === undefined ? old : own }])
})

it('takes a transfer apart that both files print under one number, and keeps it hidden', async () => {
  const send = (id: string) => ali(id, { amount: '33.00', type: '转账红包', party: '合成乙', text: '转账', method: '余额' })
  const get = (id: string) => ali(id, { amount: '33.00', type: '转账红包', party: '合成甲', text: '转账', direction: '收入', method: '余额' })
  // Without a name in them both files go to the only login, as in the version before.
  const it = await ledger([['a.csv', alipayFile([send('shared'), ali('a-1', { amount: '1.00' })])],
    ['b.csv', alipayFile([get('shared'), get('late'), ali('b-1', { amount: '2.00' })], [], '2026-04-02 08:00:00')]])
  expect(await it.db.sourceRecord.count({ where: { providerId: 'shared' } })).toBe(1)
  await it.db.hiddenTransaction.create({ data: { transactionId: (await it.row('shared')).id, hiddenAt: new Date() } })
  await it.db.$executeRaw`UPDATE import_batches SET coverage = json_remove(coverage, '$[0].login', '$[0].markers')`
  await rm(join(it.data, 'originals'), { recursive: true })
  await it.db.$disconnect()
  const again = { ...it, ...await it.start() }
  await again.answer('login:new:2')
  const both = [await again.row('shared', 'alipay'), await again.row('shared', 'alipay:2')]
  expect(both[0]).toMatchObject({ kind: 'transfer', postings: [{ accountId: wallet }, { accountId: second }] })
  expect(both[1].mergedIntoId).toBe(both[0].id)
  expect(await again.db.hiddenTransaction.count({ where: { transactionId: { in: both.map(entry => entry.id) }, hiddenAt: { not: null } } })).toBe(2)
  // A row that moved keeps its id, so the same number of the first person gets another one.
  expect(await again.totals()).toEqual([3300, 300])
  await again.upload('a2.csv', alipayFile([ali('a-1', { amount: '1.00' }), send('late')], headers.a, '2026-05-01 08:00:00'))
  expect(await again.row('late', 'alipay')).toMatchObject({ kind: 'transfer', mergedCopies: [{ id: (await again.row('late', 'alipay:2')).id }] })
  expect(await again.totals()).toEqual([0, 300])
})

it('adds nothing for a file that comes twice, and knows a later file of the same person', async () => {
  const it = await ledger([fileA, fileB])
  const before = it.dump()
  for (const [name, bytes] of [fileA, fileB]) await it.upload(name, bytes)
  expect(it.dump()).toEqual(before)
  await it.upload('zip.zip', await zip([{ name: 'a.csv', bytes: fileA[1] }]))
  expect(await it.db.transaction.count()).toBe(before.transactions.length)
  await it.upload('later.csv', alipayFile([ali('a-later', { amount: '2.00', at: '2026-04-20 12:00:00' })], headers.a, '2026-05-01 08:00:00'))
  await it.upload('later-b.csv', alipayFile([ali('b-later', { amount: '3.00', at: '2026-04-20 12:00:00' })], headers.b, '2026-05-01 08:00:00'))
  expect([await accountsOf(it, 'a-later'), await accountsOf(it, 'b-later')]).toEqual([[wallet], [second]])
})

it('counts a family card payment once whichever file comes first, and leaves it open with one file', async () => {
  const card = await ledger([['b.csv', alipayFile(rowsOfB.filter(item => item[9].startsWith('b-family')), headers.b)]])
  expect(await card.totals()).toEqual([0, 0])
  for (const id of ['b-family', 'b-family-refund']) expect(await card.row(id)).toMatchObject({ state: 'unresolved', reason: 'paid_by_other', method: '亲情卡', postings: [], mergedIntoId: null })
  const questions = await card.inbox('unresolved')
  expect(questions.map(item => item.title).sort()).toEqual(['别人付款的消费 · 1 笔 · 合计 ¥8.80', '别人付款的退款 · 1 笔 · 合计 ¥1.80'])
  expect(questions[0].actions.map(action => action.id)).toEqual(['not_charged', 'funding_account'])
  await card.upload(...fileA)
  expect(await card.inbox('unresolved')).toEqual([])
  const payer = await ledger([['a.csv', alipayFile(rowsOfA.filter(item => item[9].startsWith('a-family')), headers.a)]])
  expect(await payer.totals()).toEqual([0, 700])
  await payer.upload(...fileB)
  for (const it of [card, payer]) for (const id of ['family', 'family-refund']) {
    expect(await it.row('b-' + id)).toMatchObject({ mergedIntoId: (await it.row('a-' + id)).id })
  }
})

it('asks when the owner chose an account for a family card payment and the file of the payer has it on another one', async () => {
  const [payer, card]: File[] = [['a.csv', alipayFile([ali('a-family', { amount: '8.80', type: '亲友代付', party: '合成超市', text: '亲情卡', method: '招商银行储蓄卡(1111)', at: '2026-03-09 18:00:00' })], headers.a)],
    ['b.csv', alipayFile([ali('b-family', { amount: '8.80', direction: '不计收支', method: '亲情卡(合成甲)', party: '合成超市', at: '2026-03-09 18:00:01' }), ali('b-card', { amount: '1.00', method: '光大银行储蓄卡(1234)' })], headers.b)]]
  for (const action of ['captured', 'not_charged']) {
    const it = await ledger([card])
    const act = async (action: string, value?: string) => {
      const [item] = await it.inbox('unresolved')
      await it.services.inbox.find(part => part.types.includes('unresolved'))!.act(item.id, { action, ...value && { value } })
    }
    await act('funding_account', 'bank:光大银行:1234')
    expect([await it.totals(), await it.inbox('unresolved')]).toEqual([[0, 980], []])
    await it.upload(...payer)
    expect(await it.totals()).toEqual([0, 1860])
    expect((await it.inbox('unresolved')).map(item => [item.detail, item.transactions.length])).toEqual([[expect.stringMatching(/^你选过这笔是从「.*1234.*」付的。但「a.csv」里，「.*1111.*」有同样金额的一笔/), 2]])
    await act(action)
    for (let round = 0; round < 2; round++) {
      expect([await it.totals(), await it.inbox('unresolved')]).toEqual([[0, action === 'captured' ? 1860 : 980], []])
      for (const file of [card, payer]) await it.upload(...file)
    }
    if (action === 'not_charged') expect((await it.row('b-family')).mergedIntoId).toBe((await it.row('a-family')).id)
  }
})

it('treats 他人代付 like a family card, and never joins by a name alone', async () => {
  const at = '2026-03-12 12:00:00'
  const it = await ledger([
    ['a.csv', alipayFile([ali('paid', { amount: '9.00', type: '亲友代付', at }), ali('to-other', { amount: '70.00', type: '转账红包', party: '合成乙', text: '转账', method: '余额', at })], headers.a)],
    ['b.csv', alipayFile([ali('used', { amount: '9.00', direction: '不计收支', method: '他人代付账户', at }),
      ali('from-other', { amount: '70.00', type: '转账红包', party: '合成甲', text: '转账', direction: '收入', method: '余额', at: '2026-03-12 15:00:00' })], headers.b)]])
  expect((await it.row('used')).mergedIntoId).toBe((await it.row('paid')).id)
  expect(await it.totals()).toEqual([7000, 7900])
  // The owner can still say so, and take it back.
  const [out, back] = [(await it.row('to-other')).id, (await it.row('from-other')).id]
  expect(await it.db.$transaction(tx => it.services.matching.peers(tx, out))).toEqual([back])
  await it.db.$transaction(async tx => it.services.pipeline.run(tx, await it.services.matching.confirm(tx, out, back)))
  expect(await it.totals()).toEqual([0, 900])
  await it.db.$transaction(tx => it.services.matching.refresh(tx))
  expect(await it.totals()).toEqual([0, 900])
  await it.db.$transaction(async tx => it.services.pipeline.run(tx, await it.services.matching.undo(tx, out, back)))
  expect(await it.totals()).toEqual([7000, 7900])
})

it('asks whose a file without a name is once two people have one', async () => {
  const nameless: File = ['nameless.csv', alipayFile([ali('nameless', { amount: '6.00' })], [], '2026-05-01 08:00:00')]
  const alone = await ledger([fileA, nameless])
  expect(await accountsOf(alone, 'nameless')).toEqual([wallet])
  const it = await ledger([fileA, fileB])
  const before = await it.db.transaction.count()
  expect(await it.upload(...nameless)).toMatchObject({ status: 'waiting_login', completedAt: null, coverage: [{ person: null }] })
  expect(JSON.stringify(await it.intake.imports.list(1))).not.toMatch(/"waiting":|markers/)
  expect(await it.db.transaction.count()).toBe(before)
  await expect(it.answer('login:alipay:7')).rejects.toThrow('Unknown login')
  await it.answer('login:alipay:2')
  expect(await accountsOf(it, 'nameless')).toEqual([second])
  expect(await it.db.importBatch.findFirstOrThrow({ where: { filename: 'nameless.csv' } })).toMatchObject({ status: 'completed', waiting: null, completedAt: expect.any(Date) })
  // The same goes for a file from the mailbox. The files beside it are booked.
  const mail = await zip([{ name: 'n.csv', bytes: alipayFile([ali('nameless-2', { amount: '6.50' })], []) }, { name: 'a.csv', bytes: alipayFile([ali('a-beside', { amount: '1.50' })], headers.a) }])
  expect(await it.intake.imports.receive('mail.zip', mail)).toMatchObject({ status: 'waiting_login' })
  expect(await accountsOf(it, 'a-beside')).toEqual([wallet])
  expect((await it.inbox('login')).map(item => item.detail)).toEqual(['mail.zip · 1 笔'])
})

it('keeps the accounts of two WeChat logins apart and joins a transfer between them', async () => {
  const wx = (name: 'wa' | 'wb', rows: string[][]): File => [name + '.csv', csv(rows, { holder: headers[name] })]
  const at = '2026-01-20 10:00:00'
  const it = await ledger([wx('wa', [row({ id: 'wa-food', method: '零钱' }), row({ id: 'w-send', method: '零钱', kind: '转账', amount: '55.00', date: at })])])
  // A nickname can change, so a new one is a question. The answer is remembered.
  expect(await it.upload(...wx('wb', [row({ id: 'wb-food', method: '零钱通', amount: '3.00' }), row({ id: 'w-get', method: '/', kind: '转账', direction: '收入', status: '已存入零钱', amount: '55.00', date: '2026-01-20 10:00:20' })])))
    .toMatchObject({ status: 'waiting_login' })
  await it.answer('login:new:2')
  expect([await accountsOf(it, 'wa-food'), await accountsOf(it, 'wb-food')]).toEqual([['wechat-balance'], ['wechat-fund:2']])
  expect(await it.row('w-send')).toMatchObject({ kind: 'transfer', postings: [{ accountId: 'wechat-balance' }, { accountId: 'wechat-balance:2' }] })
  expect(await it.totals()).toEqual([0, 1534])
  const [, later] = wx('wb', [row({ id: 'wb-later', method: '零钱' })])
  expect(await it.upload('later.csv', later)).toMatchObject({ status: 'completed' })
  expect(await accountsOf(it, 'wb-later')).toEqual(['wechat-balance:2'])
  await noHeaderValue(it)
})

it('learns the people again when the key is lost', async () => {
  const it = await ledger([fileA, fileB])
  const before = (await it.db.loginMarker.findMany()).map(item => item.marker)
  await rm(join(it.data, 'secrets/logins.key'))
  await it.db.$disconnect()
  const again = { ...it, ...await it.start() }
  const after = await again.db.loginMarker.findMany()
  expect(after).toHaveLength(before.length)
  for (const { marker } of after) expect(before).not.toContain(marker)
  await again.upload('later.csv', alipayFile([ali('b-later', { amount: '3.00' })], headers.b, '2026-05-01 08:00:00'))
  expect(await accountsOf(again, 'b-later')).toEqual([second])
  expect((await readdir(join(it.data, 'secrets')))).toEqual(['logins.key'])
})

it('asks when a known name comes with a new account', async () => {
  const it = await ledger([fileA])
  const renamed = [headers.a[0], '支付宝账户：new-a@example.com']
  expect(await it.upload('new.csv', alipayFile([ali('a-new', { amount: '2.00' })], renamed, '2026-05-01 08:00:00'))).toMatchObject({ status: 'waiting_login' })
  await it.answer('login:alipay')
  expect(await accountsOf(it, 'a-new')).toEqual([wallet])
  expect(await it.upload('next.csv', alipayFile([ali('a-next', { amount: '2.00' })], renamed, '2026-06-01 08:00:00'))).toMatchObject({ status: 'completed' })
})

it('names the accounts and missing files of both people in the answers of the AI tools', async () => {
  const it = await ledger([fileA, fileB])
  const { statementCoverage } = await import('../modules/mcp/answers')
  expect((await statementCoverage(it.db)).map(source => [source.account, source.name])).toEqual([['alipay', '支付宝（我）'], ['alipay:2', '支付宝（家人）']])
  const call = async (name: string, input = {}) => { const { text } = await ledgerTools(it.services).find(tool => tool.name === name)!.answer(input); return text }
  const { groups } = JSON.parse(await call('list_accounts', { month: '2026-03' })) as { groups: { accounts: { id: string; name: string; person?: string }[] }[] }
  const wallets = groups.flatMap(group => group.accounts).filter(account => account.name === '余额宝')
  expect(wallets.map(({ id, person }) => [id, person])).toEqual([[wallet, '我'], [second, '家人']])
  expect(await call('explain_balance', { account: '余额宝' })).toBe('Several accounts have this name. Use the id: alipay-balance of 我, alipay-balance:2 of 家人')
  expect(JSON.parse(await call('explain_balance', { account: '余额宝（家人）' }))).toMatchObject({ account: { id: second, name: '余额宝（家人）' } })
  // What is read for DeepSeek has other words for the two.
  await it.db.dashboardSettings.upsert({ where: { id: 1 }, create: { id: 1, secondPerson: '小满' }, update: { secondPerson: '小满' } })
  const forDeepSeek = await withoutNames(() => call('list_accounts', { month: '2026-03' }))
  expect(forDeepSeek).toContain('家人')
  expect(forDeepSeek).not.toMatch(/小满|"我"|（我）/)
})

it.each([['the first', wallet, second], ['the second', second, wallet]])('calls the wallets 余额宝 after the update, but not the one of %s person that has a name of its own', async (_, chosen, other) => {
  const it = await ledger([fileA, fileB])
  // As the version before left it: the same accounts under the old name, and one that the owner had named.
  await it.db.account.updateMany({ where: { id: other }, data: { name: '支付宝' } })
  await it.db.account.updateMany({ where: { id: chosen }, data: { name: '合成钱包' } })
  // Only the wallets are meant, whatever another account is called.
  await it.db.account.createMany({ data: [{ id: 'manual-1', name: '支付宝', kind: 'bank', mode: 'manual' }, { id: 'alipay-invest', name: '支付宝基金', kind: 'invest' }] })
  const before = { dump: it.dump(), totals: await it.totals(), balances: await it.balances() }
  await it.db.$disconnect()
  const raw = new Database(it.file)
  raw.exec('DROP TABLE loans; DROP TABLE loan_rates; DROP TABLE loan_rules; DROP TABLE loan_choices; DROP TABLE loan_payments')
  raw.prepare("DELETE FROM _prisma_migrations WHERE migration_name >= '20261224100000_yuebao_name'").run()
  raw.close()
  expect(migrate(it.file)).toEqual(['20261224100000_yuebao_name', '20261224120000_open_source', '20270101000000_loans'])

  const again = await it.start()
  const names = async () => Object.fromEntries((await again.db.account.findMany()).map(account => [account.id, account.name]))
  expect(await names()).toMatchObject({ [other]: '余额宝', [chosen]: '合成钱包', 'manual-1': '支付宝', 'alipay-invest': '支付宝基金' })
  expect([await again.totals(), await again.balances()]).toEqual([before.totals, before.balances])
  const without = (tables: typeof before.dump) => ({ ...tables, _prisma_migrations: [], sqlite_sequence: [] })
  expect(without(again.dump())).toEqual({ ...without(before.dump),
    dashboard_settings: [{ id: 1, savingsTarget: .5, aiEnabled: 0, chatEnabled: 0, firstPerson: '我', secondPerson: '老婆', province: '浙江' }],
    accounts: (before.dump.accounts as { id: string }[]).map(account => account.id === other ? { ...account, name: '余额宝' } : account) })
  const started = again.dump()
  await again.db.$disconnect()
  const third = await it.start()
  expect(third.dump()).toEqual(started)

  // A later statement still finds both accounts.
  for (const [id, login] of [['a-later', headers.a], ['b-later', headers.b]] as const) await third.upload(id + '.csv', alipayFile([ali(id, { amount: '2.00' })], login, '2026-06-01 08:00:00'))
  expect([await accountsOf(third, 'a-later'), await accountsOf(third, 'b-later')]).toEqual([[wallet], [second]])
  expect(await third.db.account.count({ where: { id: { startsWith: wallet } } })).toBe(2)
})

const card = 'bank:光大银行:1234'
const paidWith = (id: string, method: string, holder: string[], exportAt = '2026-05-01 08:00:00'): File => [id + '.csv', alipayFile([ali(id, { amount: '5.00', method })], holder, exportAt)]
const ownerOf = async (it: Pick<Ledger, 'db'>, id: string) => (await it.db.account.findUniqueOrThrow({ where: { id } })).personId
const debit = '光大银行储蓄卡(1234)'

it('gives a card to the second person while only the rows of that login name it', async () => {
  const it = await ledger([fileA, paidWith('b1', debit, headers.b)])
  expect(await ownerOf(it, card)).toBe(2)
  await it.upload(...paidWith('b2', '招商银行信用卡(8848)', headers.b, '2026-05-02 08:00:00'))
  const credit = 'bank:招商银行:8848'
  expect(await ownerOf(it, credit)).toBe(2)
  // The order of the files says nothing.
  const other = await ledger([fileA, paidWith('b1', debit, headers.b), paidWith('a1', debit, headers.a)])
  const reverse = await ledger([fileA, paidWith('a1', debit, headers.a), paidWith('b1', debit, headers.b)])
  expect([await ownerOf(other, card), await ownerOf(reverse, card)]).toEqual([1, 1])
  // An own statement speaks for the first person.
  await it.upload('bill.eml', mail(section([cardRow({ date: '0110', name: '合成商店', amount: '¥12.00' })]), '2026年1月信用卡账单'))
  expect(await ownerOf(it, credit)).toBe(1)
  // A balance that was entered while it was hers changes nothing.
  await it.services.accounts.snapshot(card, { date: '2026-04-30', balanceCents: 100 })
  await it.upload(...paidWith('b3', debit, headers.b, '2026-05-03 08:00:00'))
  expect(await ownerOf(it, card)).toBe(2)
})

it('assigns the cards that are stored already, but not one the owner worked on', async () => {
  const again = async (sql: string) => {
    const it = await ledger([fileA, paidWith('b1', debit, headers.b)])
    // As the version before left it.
    await it.db.$executeRaw`UPDATE accounts SET personId = 1`
    await it.db.$executeRawUnsafe(sql)
    await it.db.startupTask.create({ data: { name: 'rematch' } })
    await it.db.$disconnect()
    const next = await it.start()
    const before = next.dump()
    await next.db.$disconnect()
    const last = await it.start()
    expect(last.dump()).toEqual(before)
    return ownerOf(last, card)
  }
  expect(await again('SELECT 1')).toBe(2)
  expect(await again(`UPDATE accounts SET name = '合成工资卡' WHERE id = '${card}'`)).toBe(1)
  expect(await again(`INSERT INTO balance_snapshots (id, accountId, effectiveAt, balanceCents) VALUES ('typed', '${card}', '2026-03-31 23:59:59.999', 100)`)).toBe(1)
})

it('never overwrites whose the owner said an account is', async () => {
  const it = await ledger([fileA, fileB, paidWith('b1', '建设银行储蓄卡(4321)', headers.b)])
  const own = 'bank:建设银行:4321'
  expect(await ownerOf(it, own)).toBe(2)
  expect(await it.services.accounts.write({ personId: 1 }, own)).toMatchObject({ personId: 1, person: '我' })
  await it.services.accounts.write({ personId: 1 }, 'huabei:2')
  await it.services.accounts.write({ personId: 2 }, 'huabei')
  const mine = await it.services.accounts.write({ name: '合成存折', group: 'bank', mode: 'manual', personId: 2 })
  await expect(it.services.accounts.write({ personId: 3 as 1 }, own)).rejects.toThrow('Invalid account')
  const chosen = async (from: Pick<Ledger, 'db'>) => [await ownerOf(from, own), await ownerOf(from, 'huabei:2'), await ownerOf(from, 'huabei'), await ownerOf(from, mine.id)]
  await it.upload(...paidWith('b2', '建设银行储蓄卡(4321)', headers.b, '2026-05-02 08:00:00'))
  expect(await chosen(it)).toEqual([1, 1, 2, 2])
  await it.db.startupTask.create({ data: { name: 'rematch' } })
  await it.db.$disconnect()
  expect(await chosen(await it.start())).toEqual([1, 1, 2, 2])
})

it('takes a whole login along when its wallet is given to the other person, and asks by names then', async () => {
  // The files of the second person came first.
  const it = await ledger([fileB])
  expect(await it.db.account.count({ where: { personId: 2 } })).toBe(0)
  await it.services.accounts.write({ personId: 2 }, wallet)
  expect(await ownerOf(it, 'huabei')).toBe(2)
  // That person has an Alipay now, so a new one is a question.
  expect(await it.upload(...fileA)).toMatchObject({ status: 'waiting_login' })
  expect((await it.inbox('login'))[0].actions).toMatchObject([{ id: 'login:new:1', label: '我' }, { id: 'login:alipay', label: '家人' }])
  await it.answer('login:new:1')
  expect([await accountsOf(it, 'a-lunch'), await ownerOf(it, second), await ownerOf(it, 'huabei:2')]).toEqual([[second], 1, 1])
  await it.upload(...paidWith('a1', debit, headers.a, '2026-05-02 08:00:00'))
  expect(await accountsOf(it, 'a1')).toEqual(await accountsOf(it, 'b-card-short'))
  expect(await ownerOf(it, (await accountsOf(it, 'a1'))[0])).toBe(1)
  // Two people have two logins. A third account is one of them, and the owner says whose.
  const third = ['姓名：合成户主丙', '支付宝账户：holder-c@example.com']
  expect(await it.upload(...paidWith('c1', '余额', third, '2026-05-03 08:00:00'))).toMatchObject({ status: 'waiting_login' })
  expect((await it.inbox('login'))[0].actions.map(({ id, label }) => [id, label])).toEqual([['login:alipay:2', '我'], ['login:alipay', '家人']])
  await it.answer('login:alipay')
  expect(await accountsOf(it, 'c1')).toEqual([wallet])
})

it('adds up to the household by person, and filters the rows', async () => {
  const it = await ledger([fileA, fileB])
  await it.services.accounts.snapshot(second, { date: '2026-03-31', balanceCents: 70_000 })
  // Money that left an account and has not arrived.
  await it.upload('more.csv', alipayFile([ali('a-away', { amount: '40.00', type: '投资理财', party: '合成理财', text: '转出', method: '余额', direction: '不计收支', at: '2026-03-31 20:00:00' })], headers.a, '2026-05-01 08:00:00'))
  await it.db.account.create({ data: { id: 'synthetic-cash', name: '合成现金', kind: 'bank', mode: 'manual', personId: 2, snapshots: { create: { id: 'cash', effectiveAt: '2026-01-31 23:59:59.999', balanceCents: 12_345 } } } })
  for (const month of ['2026-02', '2026-03']) {
    const [all, first, other] = [await it.services.metrics.accounts(month), await it.services.metrics.accounts(month, 1), await it.services.metrics.accounts(month, 2)]
    expect(all.people).toEqual([{ id: 1, name: '我' }, { id: 2, name: '家人' }])
    const worth = (view: typeof all) => view.netWorth.value.cents!
    if (month === '2026-03') expect(all.netWorth.onTheWayCents).not.toBe(0)
    expect(worth(first) + worth(other) + all.netWorth.onTheWayCents).toBe(worth(all))
    expect(first.liabilities.value.cents! + other.liabilities.value.cents!).toBe(all.liabilities.value.cents)
    expect(first.assets.value.cents! + other.assets.value.cents! + all.netWorth.onTheWayCents).toBe(all.assets.value.cents)
    for (const view of [all, first, other]) {
      expect(view.netWorth.accountsCents! + view.netWorth.onTheWayCents + view.netWorth.unfilledCents).toBe(worth(view))
      expect(view.groups.reduce((sum, group) => sum + (group.total.cents ?? 0), 0)).toBe(view.netWorth.accountsCents)
    }
    for (const [i, group] of all.groups.entries()) {
      expect((first.groups[i].total.cents ?? 0) + (other.groups[i].total.cents ?? 0)).toBe(group.total.cents ?? 0)
      expect([...first.groups[i].accounts, ...other.groups[i].accounts].map(account => account.id).sort()).toEqual(group.accounts.map(account => account.id).sort())
    }
    expect([first.netWorth.onTheWayCents, other.netWorth.onTheWayCents]).toEqual([0, 0])
  }
  const list = async (person?: string) => (await it.services.categories.transactions({ person, pageSize: '100' })).entries
  const [all, first, other] = [await list(), await list('1'), await list('2')]
  const ids = (rows: typeof all) => rows.map(entry => entry.id)
  // The transfer between the two is in both lists, a row without an account in none.
  const transfer = (await it.row('a-to-b')).id
  expect(ids(first).filter(id => ids(other).includes(id))).toEqual([transfer])
  expect(new Set([...ids(first), ...ids(other)])).toEqual(new Set(ids(all.filter(entry => entry.postings.some(leg => leg.account.kind !== 'clearing')))))
  for (const [rows, person] of [[first, '我'], [other, '家人']] as const) for (const entry of rows) expect(entry.postings.map(leg => leg.account.person)).toContain(person)
  expect(all.find(entry => entry.id === transfer)!.postings.map(leg => [leg.account.name, leg.account.person])).toEqual([['余额宝', '我'], ['余额宝', '家人']])
  await expect(it.services.categories.transactions({ person: '3' })).rejects.toThrow('Invalid transaction filter')
})

it('says nothing about people while there is one, and shows changed names when there are two', async () => {
  const it = await ledger([fileA])
  const pages = async (from: Pick<Ledger, 'services' | 'intake'>) => JSON.stringify([await from.services.metrics.accounts('2026-03'), await from.services.metrics.account(wallet, '2026-03'), await from.services.metrics.overview('month', '2026-03'),
    await from.services.categories.transactions({}), await from.intake.imports.list(1), await from.services.investments.overview('2026-03'), await ledgerTools(from.services).find(tool => tool.name === 'list_accounts')!.answer({ month: '2026-03' })])
  expect(await pages(it)).not.toMatch(/"people"|"person"|"accountPerson"|（我）|家人/)
  await it.services.settings.patch({ people: ['合成户主', '合成伴侣'] })
  expect(await pages(it)).not.toContain('合成户主')
  await it.upload(...fileB)
  const shown = await pages(it)
  for (const text of ['"person":"合成户主"', '"person":"合成伴侣"', '余额宝（合成伴侣）']) expect(shown).toContain(text)
  expect(shown).not.toContain('家人')
  for (const people of [['一'], ['一', '一'], ['', '二'], ['一', 2], ['一', '二二二二二二二二二二二二二二二二二二二二二']]) {
    await expect(it.services.settings.patch({ people: people as [string, string] })).rejects.toThrow('名字')
  }
  expect((await it.services.settings.get()).people).toEqual([{ id: 1, name: '合成户主' }, { id: 2, name: '合成伴侣' }])
})
