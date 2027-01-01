import Database from 'better-sqlite3'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cp, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import { backup } from '../../jobs/backup'
import { migrate } from '../../migrate'

jest.setTimeout(30_000)
let root: string
let file: string
let temporary: string
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-check-books-'))
  file = join(root, 'ledger.db')
  temporary = await mkdtemp(join(tmpdir(), 'ledger-check-temporary-'))
  migrate(file)
  const db = await connect('file:' + file)
  try {
    await db.account.createMany({ data: [{ id: 'bank', name: '合成银行', kind: 'bank' }, { id: 'card', name: '合成信用卡', kind: 'liability' }] })
    await db.balanceSnapshot.create({ data: { id: 'known', accountId: 'bank', effectiveAt: '2026-01-05 23:59:59.999', balanceCents: 7654321n } })
    await pay(db, 'fixture-good', 98765n)
  } finally { await db.$disconnect() }
})
afterEach(async () => {
  // Nothing of the books may stay behind, whatever happened.
  const left = await readdir(temporary)
  for (const folder of [root, temporary]) await rm(folder, { recursive: true, force: true })
  expect(left).toEqual([])
})

async function pay(db: Awaited<ReturnType<typeof connect>>, id: string, arrived: bigint) {
  await db.transaction.create({ data: { id, effectiveAt: '2026-01-10', amountCents: 98765n, kind: 'transfer', state: 'posted', currency: 'CNY', counterparty: '合成商户', description: '合成备注' } })
  await db.posting.createMany({ data: [['bank', -98765n], ['card', arrived]].map(([accountId, cents]) => ({ accountId: String(accountId), transactionId: id, effectiveAt: '2026-01-10', currency: 'CNY', amountCents: BigInt(cents) })) })
}
/** With a request of any kind the command would print a line that no test expects. */
const noNetwork = '--import=data:text/javascript,' + encodeURIComponent(`import net from 'node:net'
  net.Socket.prototype.connect = () => { console.log('CONNECTED'); throw new Error('no network') }`)
const run = (...args: string[]) => new Promise<{ code: number; out: string }>(done => {
  execFile(process.execPath, ['dist/modules/journal/check-books.js', ...args], { env: { ...process.env, NODE_OPTIONS: noNetwork, DATABASE_URL: '', TMPDIR: temporary, TEMP: temporary, TMP: temporary } },
    (error, stdout, stderr) => done({ code: Number(error?.code ?? 0), out: stdout + stderr }))
})
const state = async (folder: string) => Object.fromEntries(await Promise.all((await readdir(folder)).sort().map(async name => [name, createHash('sha256').update(await readFile(join(folder, name))).digest('hex')])))
const secrets = ['合成', '98765', '98764', '76543', '987.65', 'fixture', 'bank', '2026', 'ledger-check-books']

it('compares a daily backup and leaves no trace', async () => {
  const folder = join(root, 'copies')
  const copy = await backup(file, folder)
  const before = await state(folder)
  const { code, out } = await run(copy)
  expect(out).toMatch(/^Home Ledger [\d.]+\nRead: 1 payments, 2 accounts, 1 balances, 0 holdings\nEntries: opening 1, transfer 1\nOther sides: opening 1\nNot zero: none\nTime: .*\nFigures compared: \d+\nExpected differences: 0\nOther differences: 0\n$/)
  expect(code).toBe(0)
  expect(await state(folder)).toEqual(before)
  for (const secret of secrets) expect([secret, out.includes(secret)]).toEqual([secret, false])
})

it('compares the books without their loans, and says how many it left out', async () => {
  const before = (await run(await backup(file, join(root, 'without')))).out
  const db = await connect('file:' + file)
  try {
    await db.account.createMany({ data: [{ id: 'made', name: '合成房贷', kind: 'liability', dashboardGroup: 'loan', mode: 'manual' }, { id: 'kept', name: '合成旧房贷', kind: 'liability', dashboardGroup: 'loan', mode: 'manual' }] })
    await db.balanceSnapshot.createMany({ data: ['made', 'kept'].map(accountId => ({ id: accountId, accountId, effectiveAt: '2026-01-05 23:59:59.999', balanceCents: -98765n })) })
    await db.loan.createMany({ data: [{ accountId: 'made', converted: false }, { accountId: 'kept', converted: true, previousGroup: 'credit' }] })
    await db.loanRate.create({ data: { loanId: 'made', from: '', rate: 3600 } })
    await db.loanPayment.create({ data: { id: 'outside', loanId: 'made', date: '2026-01-20', amountCents: 98764n } })
  } finally { await db.$disconnect() }
  const { code, out } = await run(await backup(file, join(root, 'copies')))
  expect(code).toBe(0)
  expect(out).toContain('Left out: 2 loans\n')
  expect(out).toMatch(/Other differences: 0\n$/)
  expect(before).not.toContain('Left out')
  for (const secret of secrets) expect([secret, out.includes(secret)]).toEqual([secret, false])
})

it('compares a backup from before the loans on a copy of it, and leaves the file as it was', async () => {
  const folder = join(root, 'copies')
  const copy = await backup(file, folder)
  const now = (await run(copy)).out
  const db = new Database(copy)
  db.exec(`DROP TABLE loans; DROP TABLE loan_rates; DROP TABLE loan_rules; DROP TABLE loan_choices; DROP TABLE loan_payments;
    DELETE FROM _prisma_migrations WHERE migration_name = '20270101000000_loans'`)
  db.close()
  const before = await state(folder)
  const { code, out } = await run(copy)
  const time = /Time: .*/
  expect(out.replace(time, '')).toBe(now.replace(time, '').replace('\nRead:', '\nNew tables, on a temporary copy only: 1 step\nRead:'))
  expect(code).toBe(0)
  expect(await state(folder)).toEqual(before)
  expect(await readdir(temporary)).toEqual([])
})

it('refuses a running ledger and a copy of one, and does not touch them', async () => {
  const db = await connect('file:' + file)
  try {
    await pay(db, 'fixture-late', 98765n)
    await cp(file, join(root, 'copy.db'))
    const before = await state(root)
    for (const name of ['ledger.db', 'copy.db']) expect(await run(join(root, name))).toEqual({ code: 2, out: 'This is the file of a running ledger, or was copied from one. Take a daily backup\n' })
    expect(await state(root)).toEqual(before)
  } finally { await db.$disconnect() }
})

it('says the kind and the number of differences only', async () => {
  const db = await connect('file:' + file)
  try { await pay(db, 'fixture-bad', 98764n) } finally { await db.$disconnect() }
  const { code, out } = await run(await backup(file, join(root, 'copies')))
  expect(code).toBe(1)
  expect(out).toContain('Not zero: transfer 1\n')
  expect(out).toMatch(/Other differences: 2 \(.*entry 1.*\)/)
  for (const secret of secrets) expect([secret, out.includes(secret)]).toEqual([secret, false])
})

it('refuses what it cannot read without telling what is in it', async () => {
  expect(await run()).toEqual({ code: 2, out: 'Usage: check-books FILE\n' })
  expect(await run(join(root, 'none.db'))).toEqual({ code: 2, out: 'The books cannot be compared (ENOENT)\n' })
  expect(await readdir(root)).not.toContain('none.db')
  await writeFile(join(root, 'text.db'), '合成商户 98765'.repeat(500))
  const broken = await run(join(root, 'text.db'))
  expect(broken.code).toBe(2)
  for (const secret of secrets) expect([secret, broken.out.includes(secret)]).toEqual([secret, false])
  const db = new Database(file)
  db.exec("INSERT INTO _prisma_migrations (id, checksum, migration_name, finished_at, applied_steps_count) VALUES ('later', '', '20990101000000_later', 4070908800000, 1)")
  db.pragma('journal_mode = DELETE')
  db.close()
  expect(await run(file)).toEqual({ code: 2, out: 'Unexpected ledger schema version\n' })
})
