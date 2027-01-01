import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { performance } from 'node:perf_hooks'
import { connect } from '../../database'
import { unpack } from '../../ingest/archive'
import { csv, row, zip } from '../../ingest/fixtures.test-helper'
import { Imports } from '../../ingest/imports'
import { cardRow, mail, section } from '../../ingest/parsers/cmb-credit.test-helper'
import { createPipeline } from '../../ingest/pipeline'
import { MatchingContributor } from '../inbox/matching-contributor'
import { expectSameBooks } from '../journal/compare.test-helper'
import { saveCorrection } from './corrections'
import { localViews } from './local-views'
import { Matching, matchWrite } from './matching'

jest.setTimeout(60_000)

const matching = new Matching()
const pipeline = createPipeline([matching])
let root: string
let template: string
let data: string
let db: Awaited<ReturnType<typeof connect>>
let importer: Imports
let inbox: MatchingContributor
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-m3-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
})
beforeEach(async () => {
  data = await mkdtemp(join(root, 'case-'))
  const filename = join(data, 'ledger.db')
  await copyFile(template, filename)
  db = await connect(`file:${filename}`)
  importer = new Imports(db, data, async (name, bytes) => ({ files: await unpack(name, bytes) }), pipeline)
  inbox = new MatchingContributor(db, matching, pipeline, localViews(db))
})
afterEach(async () => {
  try { await expectSameBooks(db) } finally { await db.$disconnect() }
})
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

const wallet = (input: Parameters<typeof row>[0] = {}) => csv([row({ amount: '100.00', ...input })])
const card = (input: Parameters<typeof cardRow>[0] = {}) => mail(section([cardRow(input)]))
const files = [
  ['pay-a.csv', wallet({ id: 'A' })],
  ['card.eml', card()],
  ['pay-c.csv', wallet({ id: 'C' })],
] as const
const expense = () => db.transaction.findMany({ where: { kind: 'expense', state: 'posted', mergedIntoId: null }, include: { postings: true }, orderBy: { id: 'asc' } })
const ledger = async () => (await expense()).map(({ id, effectiveAt, reason, postings }) => ({
  id, effectiveAt, reason, postings: postings.map(({ accountId, amountCents }) => [accountId, amountCents]),
}))
const upload = (index: number) => {
  const [name, bytes] = files[index]
  return importer.upload(name, bytes)
}

it.each([[0, 1], [1, 0]])('imports one card expense in order %s %s', async (a, b) => {
  await upload(a)
  await upload(b)
  const [entry, ...copies] = await expense()
  expect(copies).toHaveLength(0)
  expect(entry.effectiveAt).toBe('2026-01-23 19:30:00')
  expect(entry.postings).toEqual([expect.objectContaining({ accountId: 'bank:招商银行:8848', amountCents: -10000n })])
})

it.each([[0, 1, 2], [0, 2, 1], [1, 0, 2], [1, 2, 0], [2, 0, 1], [2, 1, 0]])(
  'dissolves or avoids an ambiguous match in order %s %s %s', async (a, b, c) => {
    await upload(a)
    await upload(b)
    await upload(c)
    const [issue, ...rest] = await inbox.list()
    expect(rest).toEqual([])
    expect(issue).toMatchObject({ type: 'match', month: '2026-01' })
    const before = await ledger()
    expect(before).toHaveLength(3)
    expect(new Set(before.map(entry => entry.reason))).toEqual(new Set(['unmatched_candidates']))
    expect(await db.matchDecision.count()).toBe(0)
    const togetherFile = join(data, 'together.db')
    await copyFile(template, togetherFile)
    const together = await connect(`file:${togetherFile}`)
    try {
      const packed = await zip(files.map(([name, bytes]) => ({ name, bytes })))
      const batch = new Imports(together, join(data, 'together'), async (name, bytes) => ({ files: await unpack(name, bytes) }), pipeline)
      await batch.upload('all.zip', packed)
      const rows = await together.transaction.findMany({ orderBy: { id: 'asc' }, include: { postings: true } })
      expect(rows.map(({ id, effectiveAt, reason, postings }) => ({
        id, effectiveAt, reason, postings: postings.map(({ accountId, amountCents }) => [accountId, amountCents]),
      }))).toEqual(before)
    } finally { await together.$disconnect() }
    const anchor = issue.actions[0].id.slice(8)
    await inbox.act(issue.id, { action: issue.actions[0].id, value: issue.transactions.find(entry => entry.id !== anchor)!.id })
    expect(await expense()).toHaveLength(2)
    expect(await inbox.list()).toHaveLength(0)
  },
)

it('undo preserves the exact stored rows and a subsequent edit, then blocks re-import matching', async () => {
  await upload(0)
  const [winner] = await expense()
  const earlierPostings = winner.postings
  await importer.upload('foreign.eml', card({ original: 'USD 14.00' }))
  const match = await db.matchDecision.findFirstOrThrow()
  expect((await expense())[0].originalAmountCents).toBe(1400n)
  await matchWrite(db, pipeline, tx => matching.confirm(tx, match.winnerId, match.loserId))
  await db.transaction.update({ where: { id: winner.id }, data: { category: 'owner category', originalCurrency: 'EUR' } })
  await matchWrite(db, pipeline, tx => matching.undo(tx, match.loserId))
  expect((await expense()).find(entry => entry.id === winner.id)).toMatchObject({
    category: 'owner category', originalCurrency: 'EUR', originalAmountCents: null, postings: earlierPostings,
  })
  await importer.upload('reexport.csv', csv([row({ id: 'A', amount: '100.00' })], { exportAt: '2026-02-03 12:00:00' }))
  expect(await expense()).toHaveLength(2)
  expect(await db.matchDecision.findUnique({ where: { id: match.id } })).toMatchObject({ status: 'undone' })
})

it.each([false, true])('keeps cross-month repayment balanced and withdrawal fee distinct (reverse=%s)', async reverse => {
  const repayment = ['repay.csv', wallet({
    id: 'repay', date: '2026-01-31 18:00:00', kind: '信用卡还款', method: '招商银行储蓄卡(5500)', status: '还款成功', direction: '/',
  })] as const
  const bill = ['feb.eml', mail(section([cardRow({ date: '', posted: '0201', name: '网上还款', amount: '¥-100.00' })]), '2026年2月信用卡账单')] as const
  for (const [name, bytes] of reverse ? [bill, repayment] : [repayment, bill]) await importer.upload(name, bytes)
  const match = await db.matchDecision.findFirstOrThrow()
  const legs = await db.posting.findMany({ where: { transactionId: match.winnerId } })
  expect(legs.map(p => [p.accountId, p.amountCents]).sort()).toEqual([
    ['bank:招商银行:5500', -10000n], ['bank:招商银行:8848', 10000n], ['in-transit', -10000n], ['in-transit', 10000n],
  ])
  for (const cutoff of ['2026-01-31', '2026-02-28']) {
    expect(legs.filter(p => p.effectiveAt.slice(0, 10) <= cutoff).reduce((total, p) => total + p.amountCents, 0n)).toBe(0n)
  }
  const withdrawal = () => importer.upload('withdraw.csv', wallet({
    id: 'withdraw', date: '2026-01-10 12:00:00', kind: '零钱提现', method: '招商银行储蓄卡(5500)',
    status: '提现已到账', direction: '/', fee: '服务费¥0.10',
  }))
  // No statement here has such a row. Inject a bank-source observation at the event-stage boundary.
  const bankCredit = () => matchWrite(db, pipeline, async tx => {
    const id = 'synthetic-bank-credit'
    await tx.account.upsert({ where: { id: 'bank:招商银行:5500' }, update: {}, create: { id: 'bank:招商银行:5500', name: '合成储蓄卡', kind: 'bank' } })
    await tx.sourceRecord.create({ data: { id, source: 'bank', sourceAccount: 'synthetic-checking', contentHash: id, occurrence: 1 } })
    await tx.transaction.create({ data: {
      id, sourceRecordId: id, kind: 'transfer', state: 'posted', effectiveAt: '2026-01-11', currency: 'CNY',
      amountCents: 9990n, counterparty: '', description: '提现到账', postings: { create: {
        accountId: 'bank:招商银行:5500', effectiveAt: '2026-01-11', currency: 'CNY', amountCents: 9990n,
      } },
    } })
    return [id]
  })
  if (reverse) { await bankCredit(); await withdrawal() } else { await withdrawal(); await bankCredit() }
  const withdrawalMatch = await db.matchDecision.findFirstOrThrow({ where: { loserId: 'synthetic-bank-credit' } })
  const fees = await db.posting.findMany({ where: { transactionId: { in: [withdrawalMatch.winnerId, `${withdrawalMatch.winnerId}:fee`] } } })
  expect(fees.reduce((total, p) => total + p.amountCents, 0n)).toBe(-10n)
  expect(fees.find(p => p.transactionId.endsWith(':fee'))?.amountCents).toBe(-10n)
})

it('clears a transfer whose credit is dated before the debit', async () => {
  await importer.upload('credit-before-debit.eml', mail(section([
    cardRow({ date: '', posted: '0131', name: '网上还款', amount: '¥-100.00' }),
  ])))
  await importer.upload('later-debit.csv', wallet({
    id: 'later-repayment', date: '2026-02-01 18:00:00', kind: '信用卡还款', method: '招商银行储蓄卡(5500)',
    status: '还款成功', direction: '/',
  }))
  const match = await db.matchDecision.findFirstOrThrow()
  const legs = await db.posting.findMany({ where: { transactionId: match.winnerId } })
  expect(legs.find(leg => leg.accountId === 'in-transit' && leg.effectiveAt === '2026-01-31')?.amountCents).toBe(-10000n)
  for (const cutoff of ['2026-01-31', '2026-02-28']) {
    expect(legs.filter(p => p.effectiveAt.slice(0, 10) <= cutoff).reduce((total, p) => total + p.amountCents, 0n)).toBe(0n)
  }
})

it.each([['0126', '8848', 1], ['0127', '8848', 2], ['0123', '9999', 2]])(
  'checks the three-day window and exact card (%s, %s)', async (date, cardId, expected) => {
    await upload(0)
    await importer.upload('dated.eml', card({ date, card: cardId }))
    expect(await expense()).toHaveLength(expected)
  },
)

it('matches a refund copy and preserves the captured original', async () => {
  await importer.upload('both.csv', csv([
    row({ id: 'original', ref: 'order-001', amount: '100.00' }),
    row({ id: 'refund', ref: 'order-001', amount: '40.00', kind: '商户消费-退款', direction: '收入', status: '退款成功' }),
  ]))
  await importer.upload('refund.eml', card({ name: '退款-示例商户', amount: '¥-40.00' }))
  const refund = await db.transaction.findFirstOrThrow({ where: { kind: 'refund', mergedIntoId: null }, include: { postings: true } })
  expect(await db.transaction.count({ where: { kind: 'refund', mergedIntoId: null } })).toBe(1)
  expect(refund.parentId).toBe((await expense())[0].id)
  expect(refund.postings[0].amountCents).toBe(4000n)
})

it('uses a settled card copy as capture evidence, and retains the later refund evidence after undo', async () => {
  const original = { id: 'closed-card', ref: 'verified-ref', amount: '100.00', status: '交易关闭' }
  await importer.upload('closed.csv', csv([row(original)]))
  expect(await expense()).toHaveLength(0)
  await upload(1)
  const paired = await db.matchDecision.findFirstOrThrow()
  expect((await expense())[0]).toMatchObject({ id: paired.winnerId, reason: null, state: 'posted' })
  await matchWrite(db, pipeline, tx => matching.confirm(tx, paired.winnerId, paired.loserId))
  const refund = row({
    id: 'later-refund', ref: 'verified-ref', amount: '10.00', kind: '商户消费-退款',
    direction: '收入', status: '退款成功', date: '2026-01-30 03:00:00',
  })
  await importer.upload('refund.csv', csv([refund], { exportAt: '2026-02-04 00:00:00' }))
  await matchWrite(db, pipeline, tx => matching.undo(tx, paired.winnerId, paired.loserId))
  expect((await expense()).find(event => event.id === paired.winnerId)).toMatchObject({ state: 'posted', reason: null })
})

it('rebuilds confirmed and undone purchases, an owner correction and a linked refund together', async () => {
  const buy = { id: 'A', ref: 'parent-a', amount: '100.00' }
  const hold = { id: 'closed', amount: '16.00', status: '交易关闭', method: '' }
  const blocked = { id: 'U', amount: '80.00', label: '独立商店' }
  const bills = mail(section([cardRow(), cardRow({ amount: '¥80.00', name: '独立商店' })]))
  await importer.upload('initial.csv', csv([row(buy), row(hold), row(blocked)]))
  await importer.upload('initial.eml', bills)
  const entry = async (providerId: string) => db.transaction.findFirstOrThrow({
    where: { sourceRecord: { providerId } }, include: { postings: true },
  })
  const a = await entry('A')
  const u = await entry('U')
  const c = await entry('closed')
  const confirmed = await db.matchDecision.findFirstOrThrow({ where: { winnerId: a.id } })
  const undone = await db.matchDecision.findFirstOrThrow({ where: { winnerId: u.id } })
  await matchWrite(db, pipeline, tx => matching.confirm(tx, confirmed.winnerId, confirmed.loserId))
  await matchWrite(db, pipeline, tx => matching.undo(tx, undone.winnerId, undone.loserId))
  await inbox.act((await inbox.list()).find(item => item.type === 'unresolved' && item.transactions.some(row => row.id === c.id))!.id, { action: 'captured' })
  await inbox.act((await inbox.list()).find(item => item.type === 'unresolved' && item.transactions.some(row => row.id === c.id))!.id, { action: 'funding_account', value: 'bank:招商银行:8848' })
  const reexport = csv([
    row({ ...buy, date: '2026-01-27 18:00:00' }), row(hold), row(blocked),
    row({ ...buy, id: 'R', date: '2026-01-28 18:00:00', kind: '商户消费-退款', status: '退款成功', direction: '收入', amount: '12.00' }),
  ], { exportAt: '2026-02-03 12:00:00' })
  await importer.upload('both.zip', await zip([{ name: 'reexport.csv', bytes: reexport }, { name: 'same-mail.eml', bytes: bills }]))
  expect(await entry('A')).toMatchObject({ effectiveAt: '2026-01-27 18:00:00', state: 'posted' })
  expect(await db.transaction.findUnique({ where: { id: confirmed.loserId } })).toMatchObject({ mergedIntoId: a.id })
  expect(await db.transaction.findUnique({ where: { id: undone.loserId } })).toMatchObject({ mergedIntoId: null })
  expect(await db.matchDecision.findUnique({ where: { id: undone.id } })).toMatchObject({ status: 'undone' })
  expect(await entry('closed')).toMatchObject({
    state: 'posted', reason: null, postings: [expect.objectContaining({ accountId: 'bank:招商银行:8848', amountCents: -1600n })],
  })
  expect(await entry('R')).toMatchObject({ parentId: a.id, state: 'posted' })
})

it('reapplies a manual refund link and a not-charged correction on re-import', async () => {
  await upload(0)
  const [original] = await expense()
  const refund = section([cardRow({ name: '退货示例商户', amount: '¥-33.00' })])
  await importer.upload('unlinked.eml', mail(refund))
  expect(await inbox.list()).toEqual([])
  const unlinked = await db.transaction.findFirstOrThrow({ where: { kind: 'refund', reason: 'unlinked_refund' } })
  await matchWrite(db, pipeline, async tx => {
    await saveCorrection(tx, unlinked.id, { action: 'link_refund', value: original.id })
    return [unlinked.id]
  })
  const uncertain = row({ id: 'declined', status: '交易关闭', amount: '77.00' })
  await importer.upload('uncertain.csv', csv([uncertain]))
  const [closed] = await inbox.list()
  await inbox.act(closed.id, { action: 'not_charged' })
  // Re-wrap with different bytes and a newer observation for the declined payment.
  const updated = csv([uncertain], { exportAt: '2026-02-03 12:00:00' })
  await importer.upload('updated.zip', await zip([
    { name: 'refunded.eml', bytes: mail(refund, undefined, true) },
    { name: 'uncertain.csv', bytes: updated },
  ]))
  expect(await db.transaction.findFirst({ where: { kind: 'refund' } })).toMatchObject({ parentId: original.id, reason: null })
  expect(await db.transaction.findFirst({ where: { sourceRecord: { providerId: 'declined' } } })).toMatchObject({ state: 'voided', reason: null })
  expect(await inbox.list()).toEqual([])
})

it('rolls back an interrupted stage and serializes concurrent confirmation', async () => {
  await upload(0)
  const interrupted = new Imports(db, data, async (name, bytes) => ({ files: await unpack(name, bytes) }),
    createPipeline([matching, { run: async () => { throw new Error('synthetic interruption') } }]))
  await expect(interrupted.upload(...files[1])).rejects.toThrow('synthetic interruption')
  expect(await db.transaction.count()).toBe(1)
  expect(await db.matchDecision.count()).toBe(0)
  await upload(1)
  const pair = await db.matchDecision.findFirstOrThrow()
  const second = await connect(`file:${join(data, 'ledger.db')}`)
  try {
    const results = await Promise.allSettled([db, second].map(connection =>
      matchWrite(connection, pipeline, tx => matching.confirm(tx, pair.winnerId, pair.loserId))))
    expect(results.some(result => result.status === 'fulfilled')).toBe(true)
    expect(await db.matchDecision.count({ where: { status: 'confirmed' } })).toBe(1)
    expect(await expense()).toHaveLength(1)
  } finally { await second.$disconnect() }
})

it('processes a small new statement against 20,000 stored events well within the write timeout', async () => {
  // Seed through a single synthetic CSV, then time the incremental transaction path.
  const rows = Array.from({ length: 20_000 }, (_, i) => row({ id: `stored-${i}`, amount: i === 1 ? '100.00' : '12.34' }))
  await importer.upload('20k.csv', csv(rows))
  expect(await db.transaction.count()).toBe(20_000)
  const start = performance.now()
  await upload(1)
  const elapsed = performance.now() - start
  console.info(`Incremental import with 20,000 stored events: ${Math.round(elapsed)} ms`)
  expect(elapsed).toBeLessThan(10_000)
  expect(await db.matchDecision.count()).toBe(1)
})
