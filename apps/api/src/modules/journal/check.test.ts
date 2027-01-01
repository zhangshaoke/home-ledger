import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { inspect } from 'node:util'
import { connect } from '../../database'
import { version } from '../../version'
import { MetricsService } from '../metrics/metrics.service'
import { BooksCheck } from './check'
import { JournalLedger } from './figures'
import { figureSource } from './source'

describe('the check of the books', () => {
  let directory: string
  let db: Awaited<ReturnType<typeof connect>>
  const logged: unknown[][] = []
  beforeAll(async () => {
    directory = await mkdtemp(join(tmpdir(), 'ledger-journal-test-'))
    execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: 'file:' + join(directory, 'seed.db') } })
  }, 15_000)
  beforeEach(async () => {
    const path = join(directory, `db-${Math.random()}.sqlite`)
    await copyFile(join(directory, 'seed.db'), path)
    db = await connect('file:' + path)
    await rm(join(directory, 'books-check.json'), { force: true })
    logged.length = 0
    jest.spyOn(console, 'error').mockImplementation((...values) => { logged.push(values) })
    await db.account.createMany({ data: [{ id: 'bank', name: 'Bank', kind: 'bank' }, { id: 'card', name: 'Card', kind: 'liability' }] })
  })
  afterEach(async () => {
    jest.restoreAllMocks()
    await db.$disconnect()
  })
  afterAll(async () => { await rm(directory, { recursive: true, force: true }) })
  const repay = async (id: string, arrived: bigint) => {
    await db.transaction.create({ data: { id, effectiveAt: '2026-01-10', amountCents: 98765n, kind: 'transfer', state: 'posted', currency: 'CNY', counterparty: '合成商户', description: '' } })
    await db.posting.createMany({ data: [['bank', -98765n], ['card', arrived]].map(([accountId, cents]) => ({ accountId: String(accountId), transactionId: id, effectiveAt: '2026-01-10', currency: 'CNY', amountCents: BigInt(cents) })) })
  }
  const run = async (check: BooksCheck) => {
    await check.job().run()
    return check.last()
  }

  it('keeps time, version and counts of the last run, and logs nothing when all agree', async () => {
    await repay('fixture-good', 98765n)
    const check = new BooksCheck(db, directory, () => new Date('2026-04-01T03:30:00Z'))
    expect(await check.last()).toBeNull()
    const last = await run(check)
    expect(last).toEqual({ checkedAt: '2026-04-01T03:30:00.000Z', version, failed: false, figures: expect.any(Number), differences: [] })
    expect(last!.figures).toBeGreaterThan(50)
    expect(logged).toEqual([])
    // Another process reads the same file, and no half-written one is left.
    expect(await new BooksCheck(db, directory).last()).toEqual(last)
    expect((await readdir(directory)).filter(name => name.startsWith('books-check'))).toEqual(['books-check.json'])
  })

  it('tells and logs a difference as counts only', async () => {
    await repay('fixture-bad', 98764n)
    const last = await run(new BooksCheck(db, directory))
    expect(last!.differences).toContainEqual({ name: '未平的分录', count: 1 })
    expect(logged).toHaveLength(1)
    const said = inspect(logged) + await readFile(join(directory, 'books-check.json'), 'utf8')
    expect(said).toContain('entry 1')
    for (const secret of ['98765', '98764', 'fixture-bad', '合成商户', '987.65']) expect([secret, said.includes(secret)]).toEqual([secret, false])
  })

  it('says that a comparison broke off, without the text of the error, and never throws', async () => {
    jest.spyOn(db, '$transaction').mockRejectedValue(new Error('合成商户 98765'))
    const check = new BooksCheck(db, directory)
    expect(await run(check)).toMatchObject({ failed: true, figures: 0 })
    expect(inspect(logged)).toContain('comparison failed')
    expect(inspect(logged)).not.toContain('合成商户')
    jest.restoreAllMocks()
    jest.spyOn(console, 'error').mockImplementation(() => {})
    expect(await run(check)).toMatchObject({ failed: false })
    // A folder that cannot be written is no reason to stop either.
    await new BooksCheck(db, join(directory, 'not-there')).job().run()
  })

  it('goes on comparing when the page shows the old sums', async () => {
    const folder = await mkdtemp(join(directory, 'old-'))
    const check = new BooksCheck(db, folder)
    await check.choose({ source: 'sums' })
    await repay('fixture-bad', 98764n)
    await run(check)
    expect(await check.read()).toMatchObject({ source: 'sums', last: { failed: false, differences: [{ name: '未平的分录', count: 1 }, { name: '净资产变化', count: 1 }] } })
  })

  it('compares again what changed while it ran, and only once for many imports', async () => {
    const original = db.$transaction.bind(db) as (...input: unknown[]) => Promise<unknown>
    let release = () => {}
    const held = new Promise<void>(done => { release = done })
    const reads = jest.spyOn(db, '$transaction').mockImplementationOnce((async (...input: unknown[]) => {
      const before = await original(...input)
      await held
      return before
    }) as never)
    const check = new BooksCheck(db, directory)
    check.soon()
    await repay('fixture-late', 1n)
    for (let i = 0; i < 20; i++) check.soon()
    release()
    await check.idle()
    expect(reads).toHaveBeenCalledTimes(2)
    expect((await check.last())!.differences).toContainEqual({ name: '未平的分录', count: 1 })
  })

  it('has no result when the file is damaged', async () => {
    await writeFile(join(directory, 'books-check.json'), '{"checkedAt":"2026')
    expect(await new BooksCheck(db, directory).last()).toBeNull()
  })
})

it('names the version of the release', async () => {
  expect(version).toBe((JSON.parse(await readFile('../../package.json', 'utf8')) as { version: string }).version)
})

describe('where the figures come from', () => {
  let folder: string
  beforeEach(async () => { folder = await mkdtemp(join(tmpdir(), 'ledger-source-')) })
  afterEach(async () => { await rm(folder, { recursive: true, force: true }) })

  it('is the journal until the owner goes back, and both ways stay possible', async () => {
    const check = new BooksCheck(undefined as never, folder)
    expect(await check.read()).toEqual({ source: 'journal', last: null })
    expect(await check.choose({ source: 'sums' })).toEqual({ source: 'sums', last: null })
    expect(await figureSource(folder)).toBe('sums')
    expect(await check.choose({ source: 'journal' })).toEqual({ source: 'journal', last: null })
    expect(await readdir(folder)).toEqual(['figures.json'])
  })
  it('refuses anything else and keeps the choice', async () => {
    const check = new BooksCheck(undefined as never, folder)
    await check.choose({ source: 'sums' })
    for (const body of [null, undefined, {}, [], 'sums', { source: 'other' }, { source: true }]) await expect(check.choose(body)).rejects.toThrow('Invalid settings')
    expect(await figureSource(folder)).toBe('sums')
  })
  it('is the journal when the file is damaged', async () => {
    await writeFile(join(folder, 'figures.json'), '{"source":"su')
    expect(await figureSource(folder)).toBe('journal')
  })
  it('decides which figures the service gives', async () => {
    const db = { $transaction: async () => ({ rows: [], legs: [], accounts: [], snapshots: [], today: '2026-01-01', loans: { list: [], choices: new Map() }, positions: [], links: new Map(), funds: [] }) } as never
    expect(await new MetricsService(db, { source: async () => 'journal' }).read()).toBeInstanceOf(JournalLedger)
    const sums = { $transaction: async (load: (tx: unknown) => unknown) => load(new Proxy({}, { get: (_, name) => name === '$queryRaw' ? async () => [] : { findMany: async () => [], groupBy: async () => [] } })) } as never
    expect(await new MetricsService(sums, { source: async () => 'sums' }).read()).not.toBeInstanceOf(JournalLedger)
  })
})
