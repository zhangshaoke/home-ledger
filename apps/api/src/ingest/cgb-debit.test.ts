import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { transactionViews } from '../modules/categories/transaction-view'
import { MatchingContributor } from '../modules/inbox/matching-contributor'
import { matchWrite } from '../modules/matching/matching'
import { MetricsService } from '../modules/metrics/metrics.service'
import { csv, zip } from './fixtures.test-helper'
import { Imports, type parseInWorker } from './imports'
import { createIntake } from './intake'
import { cgbAccount, cgbPdf, type CgbRow } from './parsers/cgb-debit.test-helper'
import { debitPdf, holder, type DebitRow } from './parsers/cmb-debit.test-helper'

jest.setTimeout(60_000)

type File = [string, Buffer]
const secret = 'synthetic-pdf-secret'
const cgbId = 'bank:广发银行:7788'
const cmbId = 'bank:招商银行:5500'
const ownCard = '6214000012345500'
const date = (n: number) => `2026-03-${String(n).padStart(2, '0')}`
const at = (n: number, cents: number, summary: string, party = '', time = '08:15:30'): CgbRow =>
  ({ time: `${date(n)} ${time}`, cents, summary, party, account: party === holder ? ownCard : '' })
const period: [string, string] = [date(1), date(31)]
const cgb = (...rows: CgbRow[]): File => ['cgb.pdf', cgbPdf(rows, { period })]
const cmbRow = (n: number, cents: number, party = holder, summary = cents > 0 ? '汇入汇款' : '转账汇款'): DebitRow => ({ date: date(n), cents, summary, party })
const cmb = (...rows: DebitRow[]): File => ['cmb.pdf', debitPdf(rows, { opening: 2_000_000 })]

const rows: CgbRow[] = [
  at(2, 300_000, '网银入账', holder),
  at(3, -250_000, '贷款还款', holder),
  at(4, -50_000, '贷款还款', '示例银行客户零售贷款专户'),
  at(5, 120_000, '普通汇兑', '示例市住房公积金管理中心'),
  at(6, 80_000, '部分提取', '示例市住房基金管理中心'),
  at(7, 123, '结息转入'),
  at(8, -40_000, '转账支出', holder),
  at(9, 9_900, '网银入账', '测试乙'),
  { ...at(10, -1_200, '转账支出', '测试丙'), account: '6225000011112222', note: '示例附言' },
  at(11, -700, '快捷支付', '示例网络技术服务有限公司'),
  at(11, 200, '快捷退款', '示例网络技术服务有限公司'),
  at(12, -500, '转账支出', 'SAMPLE HOLDINGS LIMITED'),
  at(13, -300_500, '转账支出', holder),
]
const closing = rows.reduce((sum, row) => sum + row.cents, 1_000_000)

let root: string
let template: string
let parse: typeof parseInWorker
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-cgb-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
  parse = (jest.requireActual(resolve('dist/ingest/imports.js')) as { parseInWorker: typeof parseInWorker }).parseInWorker
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function ledger(...files: File[]) {
  const data = await mkdtemp(join(root, 'case-'))
  await copyFile(template, join(data, 'ledger.db'))
  const db = await connect('file:' + join(data, 'ledger.db'))
  open.push(db)
  const { matching, categories, pipeline } = createIntake(db, data)
  const imports = new Imports(db, data, parse, pipeline)
  const upload = async (...list: File[]) => {
    for (const [name, bytes] of list) expect(await imports.upload(name, bytes)).toMatchObject({ status: 'completed', error: null })
  }
  await upload(...files)
  const metrics = new MetricsService(db)
  return {
    db, imports, upload, inbox: new MatchingContributor(db, matching, pipeline, categories),
    undo: (id: string) => matchWrite(db, pipeline, tx => matching.undo(tx, id)),
    confirm: (id: string, other: string) => matchWrite(db, pipeline, tx => matching.confirm(tx, id, other)),
    merged: () => db.transaction.findMany({
      where: { mergedIntoId: { not: null } }, orderBy: { effectiveAt: 'asc' }, include: { mergedInto: { include: { postings: true } } },
    }),
    view: async (n: number, cents: number) => {
      const { id } = await db.transaction.findFirstOrThrow({ where: {
        effectiveAt: { startsWith: date(n) }, postings: { some: { accountId: cgbId, amountCents: cents } }, sourceRecord: { source: 'cgb_debit' },
      } })
      return (await transactionViews(db, [id]))[0]
    },
    totals: async () => {
      const totals = (await metrics.read()).totals({ from: date(1), to: date(31) })
      return [totals.income.cents, totals.expense.cents]
    },
    snapshots: async (id = cgbId) => {
      const state = await metrics.read()
      const account = state.accounts.find(item => item.id === id)!
      return (state.snapshots.get(id) ?? []).map(item =>
        [item.effectiveAt.slice(0, 10), Number(item.balanceCents), state.snapshotCheck(account, item).differenceCents])
    },
    state: async () => ({
      rows: await db.transaction.findMany({ orderBy: { id: 'asc' }, include: { postings: {
        orderBy: [{ accountId: 'asc' }, { effectiveAt: 'asc' }], select: { accountId: true, amountCents: true, effectiveAt: true } } } }),
      decisions: await db.matchDecision.findMany({ orderBy: { id: 'asc' }, select: { id: true, winnerId: true, loserId: true, status: true } }),
    }),
  }
}
const permutations = <T>(items: T[]): T[][] => items.length < 2 ? [items]
  : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]))

describe('the layout', () => {
  const statement = (options: Partial<Parameters<typeof cgbPdf>[1]> = {}, list = rows) => cgbPdf(list, { period, ...options })
  const read = async (bytes: Buffer, name = 'a.pdf', password?: string) => {
    const result = await parse(name, bytes, password)
    if ('error' in result) throw new Error(result.error)
    return result.files[0].statement
  }

  it('reads wrapped cells on pages with different columns, alone and in a ZIP, with and without password', async () => {
    const expected = await read(statement())
    expect(expected).toMatchObject({ source: 'cgb_debit', parsed: rows.length, rejected: 0, exportedAt: date(31) })
    expect(expected.rows.map(row => [row.date, row.direction === '支出' ? -row.cents : row.cents, row.type, row.counterparty.replace(/\s/g, '')]))
      .toEqual(rows.map(row => [row.time, row.cents, row.summary, row.party === holder ? '本人' : row.party!.replace(/\s/g, '')]))
    const locked = cgbPdf(rows, { period }, { scheme: 'aes-128', user: secret })
    expect(await parse('a.pdf', locked)).toMatchObject({ passwordRequired: true })
    expect(await read(locked, 'a.pdf', secret)).toEqual(expected)
    expect(await read(await zip([{ name: 'a.pdf', bytes: statement() }]), 'a.zip')).toEqual(expected)
    expect(await read(await zip([{ name: 'a.pdf', bytes: locked }], secret, true), 'a.zip', secret)).toEqual(expected)
    // 13 rows on 4 rows a page leave one row on the last page. Other page sizes read the same.
    for (const options of [{ perPage: 3 }, { perPage: 12 }, { perPage: 20 }, { commas: true }, { headerOnce: true }, { footerInOnePiece: true }, { perPage: 1 }]) {
      const { rows } = await read(statement(options))
      expect(rows.map(row => row.providerId)).toEqual(expected.rows.map(row => row.providerId))
    }
  })

  it('rejects a broken balance, missing pages, foreign dates and an incomplete table', async () => {
    const error = async (bytes: Buffer) => (await parse('a.pdf', bytes) as { error: string }).error
    expect(await error(statement({ breakRow: 4 }))).toContain('广发流水第 9 条的余额与上一笔交易对不上')
    const footers: ((page: number, count: number) => (string | number)[])[] = [
      page => [page, 5], (page, count) => [page === 2 ? 3 : page, count], (page, count) => [page === 2 ? 1 : page, count],
      (page, count) => [page === 2 ? 3 : page === 3 ? 2 : page, count], (page, count) => [page + 1, count + 1],
      (page, count) => [page === 4 ? '' : page, count], page => [page, ''],
    ]
    for (const footer of footers) for (const footerInOnePiece of [false, true]) {
      expect(await error(statement({ footer, footerInOnePiece }))).toContain('缺页')
    }
    expect(await error(statement({ period: [date(1), date(12)] }))).toContain('广发流水第 1 条的日期不在起止日期之内')
    for (const lostBorder of [0, 1, 3, 12]) expect(await error(statement({ lostBorder }))).toContain('版式无法完整识别')
    expect(await error(statement({}, [...rows].reverse()))).toContain('版式无法完整识别')
  })
})

it('books every kind of row and keeps names and numbers private', async () => {
  const it = await ledger(cgb(...rows))
  const expected: [number, number, string, string | null][] = [
    [2, 300_000, 'transfer', 'transfer'], [3, -250_000, 'expense', '房租房贷'], [4, -50_000, 'expense', '房租房贷'],
    [5, 120_000, 'income', '公积金'], [6, 80_000, 'income', '公积金'], [7, 123, 'income', '利息'],
    [8, -40_000, 'transfer', 'transfer'], [9, 9_900, 'income', null], [10, -1_200, 'expense', null],
  ]
  for (const [n, cents, kind, category] of expected) {
    const view = await it.view(n, cents)
    expect(view).toMatchObject({ kind, channel: 'cgb_debit', state: 'posted' })
    if (kind === 'transfer') expect(view.reason).toBe('unknown_transfer_counterpart')
    else expect(view.categoryName).toBe(category)
  }
  expect((await it.view(3, -250_000)).parentCategoryName).toBe('居住缴费')
  expect((await it.view(5, 120_000)).parentCategoryName).toBe('其他收入')
  expect((await it.view(11, 200)).kind).toBe('refund')
  expect(await it.totals()).toEqual([120_000 + 80_000 + 123 + 9_900, 250_000 + 50_000 + 1_200 + 700 - 200 + 500])
  expect(await it.db.account.findUnique({ where: { id: cgbId } })).toMatchObject({ name: '广发银行 7788', kind: 'bank' })
  expect(await it.snapshots()).toEqual([[date(1), 1_000_000, null], [date(13), closing, 0]])

  const labels = (await it.db.classification.findMany()).flatMap(item => item.label ?? [])
  expect(labels).toEqual(['示例网络技术服务有限公司'])
  const stored = JSON.stringify([await it.db.observation.findMany(), await it.db.sourceRecord.findMany(), await it.db.transaction.findMany(),
    await it.db.account.findMany(), await it.db.importBatch.findMany(), await it.db.balanceSnapshot.findMany()],
    (_, value) => typeof value === 'bigint' ? String(value) : value)
  for (const text of [holder, cgbAccount, ownCard, '6225000011112222']) expect(stored).not.toContain(text)
})

it('adds nothing twice for a second upload or an overlapping period', async () => {
  const early = rows.slice(0, 7)
  const it = await ledger(['early.pdf', cgbPdf(early, { period: [date(1), date(8)] })])
  await it.upload(cgb(...rows), cgb(...rows), ['again.pdf', cgbPdf(rows, { period, perPage: 5 })])
  const opening = rows.slice(0, 5).reduce((sum, row) => sum + row.cents, 1_000_000)
  await it.upload(['late.pdf', cgbPdf(rows.slice(5), { period: [date(7), date(31)], opening })])
  expect(await it.db.transaction.count()).toBe(rows.length)
  expect(await it.db.transaction.count({ where: { reason: { startsWith: 'conflicting' } } })).toBe(0)
  expect((await it.snapshots()).every(([, , difference]) => !difference)).toBe(true)
  expect((await it.snapshots()).at(-1)).toEqual([date(13), closing, 0])
})

it('merges transfers between the two cards in every import order', async () => {
  const wallet: File = ['alipay.csv', csv([
    [`${date(20)} 12:00:00`, '账户存取', '合成账户', '', '提现-实时提现', '不计收支', '600.00', '招商银行储蓄卡(5500)', '交易成功', 'a1', '', ''],
  ], { alipay: true })]
  const files = [
    cgb(at(2, 300_000, '网银入账', holder), at(5, -100_000, '转账支出', holder), at(6, -100_000, '转账支出', holder),
      at(9, -250_000, '贷款还款', holder), at(12, 70_000, '网银入账', holder), at(15, -20_000, '转账支出', holder), at(20, -60_000, '转账支出', holder)),
    // The loan has an equal opposite row, one transfer is four days away, and one has no other side.
    cmb(cmbRow(1, -300_000), cmbRow(6, 100_000), cmbRow(9, 100_000), cmbRow(9, 250_000), cmbRow(12, -70_000), cmbRow(19, 20_000),
      cmbRow(20, 60_000), cmbRow(21, 60_000)),
    wallet,
  ]
  const states = []
  for (const order of permutations(files)) {
    const it = await ledger(...order)
    states.push(await it.state())
    const merged = await it.merged()
    // The closest days alone would leave the rows of day 5 and day 9 without a partner.
    expect(merged.filter(row => row.amountCents !== 60_000n)
      .map(row => [row.amountCents, row.mergedInto!.effectiveAt.slice(0, 10), row.effectiveAt.slice(0, 10)])).toEqual([
      [300_000n, date(1), date(2)], [100_000n, date(5), date(6)], [100_000n, date(6), date(9)], [70_000n, date(12), date(12)],
    ])
    // The wallet takes one of the two equal rows, the other card takes the other.
    expect(merged.filter(row => row.amountCents === 60_000n)).toHaveLength(2)
    expect(merged).toHaveLength(6)
    for (const { mergedInto } of merged) {
      expect(mergedInto).toMatchObject({ kind: 'transfer', reason: null })
      expect(mergedInto!.postings.reduce((sum, leg) => sum + leg.amountCents, 0n)).toBe(0n)
    }
    expect(await it.totals()).toEqual([0, 250_000])
    expect((await it.view(9, -250_000)).kind).toBe('expense')
    expect((await it.view(15, -20_000)).reason).toBe('unknown_transfer_counterpart')
    for (const id of [cgbId, cmbId]) expect((await it.snapshots(id)).every(([, , difference]) => !difference)).toBe(true)
    expect((await it.inbox.list()).every(item => item.type === 'unresolved')).toBe(true)
  }
  for (const state of states) expect(state).toEqual(states[0])
})

it('keeps an undone pair apart and a confirmed one together', async () => {
  const it = await ledger(cmb(cmbRow(2, -300_000)), cgb(at(3, 300_000, '网银入账', holder)))
  const [{ id, mergedInto }] = await it.merged()
  await it.confirm(mergedInto!.id, id)
  const other = cgbPdf([at(25, 5, '结息转入')], { period: [date(20), date(31)], opening: 1 })
  await it.upload(['other.pdf', other])
  expect(await it.merged()).toMatchObject([{ id, mergedInto: { reason: null } }])
  await it.undo(mergedInto!.id)
  await it.upload(['more.pdf', cgbPdf([at(26, 5, '结息转入')], { period: [date(20), date(31)], opening: 6 })])
  expect(await it.merged()).toEqual([])
  expect(await it.totals()).toEqual([10, 0])
})

it('respects the counterpart the owner chose before the second statement came', async () => {
  const it = await ledger(cmb(cmbRow(2, -300_000), cmbRow(3, 100_000)))
  const [question] = await it.inbox.list()
  await it.db.account.create({ data: { id: cgbId, name: '广发银行 7788', kind: 'bank' } })
  await it.inbox.act(question.id, { action: 'funding_account', value: cgbId })
  await it.upload(cgb(at(2, 300_000, '网银入账', holder), at(3, -100_000, '转账支出', holder)))
  expect(await it.merged()).toHaveLength(2)
  expect((await it.snapshots()).every(([, , difference]) => !difference)).toBe(true)

  const elsewhere = await ledger(cmb(cmbRow(2, -300_000)))
  await elsewhere.db.account.create({ data: { id: 'third', name: '示例第三张卡', kind: 'bank' } })
  await elsewhere.inbox.act((await elsewhere.inbox.list())[0].id, { action: 'funding_account', value: 'third' })
  await elsewhere.upload(cgb(at(2, 300_000, '网银入账', holder)))
  expect(await elsewhere.merged()).toEqual([])
})

it('merges wallet payments and withdrawals with the Guangfa rows', async () => {
  const card = '广发银行储蓄卡(7788)'
  const line = (id: string, n: number, type: string, text: string, direction: string, amount: string) =>
    [`${date(n)} 07:00:00`, type, '合成商户', '', text, direction, amount, card, '交易成功', id, '', '']
  const files: File[] = [
    cgb(at(3, -700, '快捷支付', '支付宝（中国）网络技术有限公司'), at(5, 50_000, '网银入账', '支付宝（中国）网络技术有限公司')),
    ['alipay.csv', csv([line('a1', 2, '餐饮美食', '合成午餐', '支出', '7.00'), line('a2', 5, '账户存取', '提现-实时提现', '不计收支', '500.00')], { alipay: true })],
  ]
  for (const order of permutations(files)) {
    const it = await ledger(...order)
    expect(await it.merged()).toHaveLength(2)
    expect(await it.totals()).toEqual([0, 700])
    expect((await it.snapshots()).every(([, , difference]) => !difference)).toBe(true)
  }
})
