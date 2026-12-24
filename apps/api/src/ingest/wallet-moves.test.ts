import Database from 'better-sqlite3'
import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { connect } from '../database'
import { MatchingContributor } from '../modules/inbox/matching-contributor'
import { matchWrite } from '../modules/matching/matching'
import { MetricsService } from '../modules/metrics/metrics.service'
import { csv, row } from './fixtures.test-helper'
import { Imports, type parseInWorker } from './imports'
import { createIntake } from './intake'
import { debitPdf, holder, type DebitRow } from './parsers/cmb-debit.test-helper'
import { walletMove } from './parsers/debit'
import { prepareLedger } from './startup'

jest.setTimeout(60_000)

type File = [string, Buffer]
const card = '招商银行储蓄卡(5500)'
const cardAccount = 'bank:招商银行:5500'
const alipayCompany = '支付宝（中国）网络技术有限公司'
const wechatCompany = '财付通支付科技有限公司'
const date = (n: number) => `2026-03-${String(n).padStart(2, '0')}`
const bank = (n: number, cents: number, party: string, summary = cents > 0 ? '汇入汇款' : '转账汇款'): DebitRow => ({ date: date(n), cents, summary, party })
const debit = (...rows: DebitRow[]): File => ['debit.pdf', debitPdf(rows, { opening: 1_000_000 })]
const moves: Record<string, [string, string]> = {
  withdraw: ['账户存取', '提现-实时提现'], topUp: ['账户存取', '充值-普通充值'],
  fundOut: ['投资理财', '余额宝-转出到银行卡'], fundIn: ['投资理财', '余额宝-单次转入'],
}
const ali = (id: string, n: number, amount: string, move: keyof typeof moves, time = '12:00:00') =>
  [`${date(n)} ${time}`, moves[move][0], '合成账户', '', moves[move][1], '不计收支', amount, card, '交易成功', id, '', '']
const alipay = (...rows: string[][]): File => ['alipay.csv', csv(rows, { alipay: true })]
const wechat = (...rows: string[][]): File => ['wechat.csv', csv(rows)]
const wx = (id: string, n: number, amount: string, kind: string, status: string, fee = '') =>
  row({ id, date: `${date(n)} 12:00:00`, amount, kind, status, fee, direction: '/', method: card })

let root: string
let template: string
const open: Awaited<ReturnType<typeof connect>>[] = []
beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-moves-'))
  template = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${template}` } })
})
afterEach(async () => { for (const db of open.splice(0)) await db.$disconnect() })
afterAll(async () => { await rm(root, { recursive: true, force: true }) })

async function ledger(files: File[], prepared?: string) {
  const data = await mkdtemp(join(root, 'case-'))
  const file = join(data, 'ledger.db')
  await copyFile(prepared ?? template, file)
  const db = await connect('file:' + file)
  open.push(db)
  const intake = createIntake(db, data)
  const { matching, categories, pipeline } = intake
  const built = jest.requireActual(resolve('dist/ingest/imports.js')) as { parseInWorker: typeof parseInWorker }
  const importer = new Imports(db, data, built.parseInWorker, pipeline)
  const upload = async (...list: File[]) => {
    for (const [name, bytes] of list) expect(await importer.upload(name, bytes)).toMatchObject({ status: 'completed', error: null })
  }
  await upload(...files)
  const metrics = new MetricsService(db)
  return {
    db, intake, upload, inbox: new MatchingContributor(db, matching, pipeline, categories),
    undo: (id: string) => matchWrite(db, pipeline, tx => matching.undo(tx, id)),
    wallet: (providerId: string) => db.transaction.findFirstOrThrow({
      where: { sourceRecord: { providerId } }, include: { mergedCopies: true, postings: { orderBy: { id: 'asc' } } },
    }),
    totals: async () => {
      const totals = (await metrics.read()).totals({ from: '2026-03-01', to: '2026-03-31' })
      return [totals.income.cents, totals.expense.cents]
    },
    gaps: async () => {
      const state = await metrics.read()
      const account = state.accounts.find(item => item.id === cardAccount)!
      return state.snapshots.get(cardAccount)!.map(snapshot => state.snapshotCheck(account, snapshot).differenceCents)
    },
    state: async () => ({
      rows: await db.transaction.findMany({ orderBy: { id: 'asc' }, include: { postings: {
        orderBy: [{ accountId: 'asc' }, { effectiveAt: 'asc' }], select: { accountId: true, amountCents: true, effectiveAt: true } } } }),
      decisions: await db.matchDecision.findMany({ orderBy: { id: 'asc' }, select: { id: true, winnerId: true, status: true } }),
    }),
  }
}
type Ledger = Awaited<ReturnType<typeof ledger>>
const permutations = <T>(items: T[]): T[][] => items.length < 2 ? [items]
  : items.flatMap((item, i) => permutations([...items.slice(0, i), ...items.slice(i + 1)]).map(rest => [item, ...rest]))
const copies = async (it: Ledger, id: string) => (await it.wallet(id)).mergedCopies.map(copy => copy.effectiveAt)

it('merges withdrawals and top-ups with the bank rows in every import order', async () => {
  const files = [
    debit(bank(2, 50_000, alipayCompany), bank(4, 9_990, wechatCompany), bank(5, 20_000, holder), bank(8, 30_000, '微信零钱通提现', '他行实时汇入'),
      bank(9, -11_000, alipayCompany), bank(10, -12_000, wechatCompany, '网银支付'), bank(11, -13_000, '余额宝', '银联代扣'),
      bank(12, -14_000, wechatCompany, '快捷支付')),
    alipay(ali('a1', 2, '500.00', 'withdraw'), ali('a2', 2, '200.00', 'fundOut'), ali('a3', 9, '110.00', 'topUp'), ali('a4', 11, '130.00', 'fundIn')),
    wechat(wx('w1', 2, '100.00', '零钱提现', '提现已到账', '服务费¥0.10'), wx('w2', 7, '300.00', '零钱通转出-到招商银行储蓄卡(5500)', '支付成功'),
      wx('w3', 9, '120.00', '零钱充值', '充值完成'), wx('w4', 10, '140.00', '零钱充值', '充值完成')),
  ]
  const states = []
  for (const order of permutations(files)) {
    const it = await ledger(order)
    states.push(await it.state())
    const expected = { a1: 2, w1: 4, a2: 5, w2: 8, a3: 9, w3: 10, a4: 11, w4: 12 }
    for (const [id, day] of Object.entries(expected)) {
      expect(await copies(it, id)).toEqual([date(day)])
      const { postings, kind } = await it.wallet(id)
      expect(kind).toBe('transfer')
      const onCard = postings.filter(leg => leg.accountId === cardAccount)
      expect(onCard).toHaveLength(1)
      expect(onCard[0].effectiveAt).toBe(date(day))
      // Money on its way is neither lost nor counted twice on any day.
      for (const cutoff of Array.from({ length: 12 }, (_, i) => date(i + 1))) {
        expect(postings.filter(leg => leg.effectiveAt.slice(0, 10) <= cutoff).reduce((sum, leg) => sum + leg.amountCents, 0n)).toBe(0n)
      }
    }
    // Only the withdrawal fee is spending.
    expect(await it.totals()).toEqual([0, 10])
    expect(await it.gaps()).toEqual([null, 0])
    expect(await it.inbox.list()).toEqual([])
  }
  for (const state of states) expect(state).toEqual(states[0])
})

it('leaves salaries, other people, the other wallet and other days alone', async () => {
  const it = await ledger([
    debit(bank(2, 50_000, '示例科技有限公司', '代发工资'), bank(2, 50_000, '示例科技有限公司', '奖金发放'), bank(2, 50_000, '测试乙 6214000012349876'),
      bank(3, 50_000, '支付宝-测试丙'), bank(3, 50_000, wechatCompany), bank(3, -11_000, '测试丁'), bank(8, 20_000, alipayCompany)),
    alipay(ali('a1', 2, '500.00', 'withdraw'), ali('a2', 3, '110.00', 'topUp'), ali('a3', 4, '200.00', 'withdraw'), ali('a4', 9, '200.00', 'withdraw')),
  ])
  expect(await it.db.matchDecision.count()).toBe(0)
  expect(await it.inbox.list()).toEqual([])
  expect(await it.totals()).toEqual([270_000, 11_000])
})

it('takes the wallet row even when a salary of the same amount came first', async () => {
  const it = await ledger([
    debit(bank(2, 50_000, '示例科技有限公司', '代发工资'), bank(3, 50_000, alipayCompany)), alipay(ali('a1', 2, '500.00', 'withdraw')),
  ])
  expect(await copies(it, 'a1')).toEqual([date(3)])
  expect(await it.totals()).toEqual([50_000, 0])
  expect(await it.gaps()).toEqual([null, 0])
})

it('pairs equal numbers in order and asks about different numbers', async () => {
  const wallet = alipay(ali('a1', 2, '500.00', 'withdraw'), ali('a2', 2, '500.00', 'withdraw', '18:00:00'), ali('a3', 4, '500.00', 'fundOut'))
  const equal = await ledger([debit(bank(2, 50_000, alipayCompany), bank(3, 50_000, alipayCompany), bank(5, 50_000, holder)), wallet])
  expect([await copies(equal, 'a1'), await copies(equal, 'a2'), await copies(equal, 'a3')]).toEqual([[date(2)], [date(3)], [date(5)]])
  expect(await equal.totals()).toEqual([0, 0])

  const files = [debit(bank(3, 50_000, alipayCompany)), wallet]
  for (const order of permutations(files)) {
    const it = await ledger(order)
    expect(await it.db.matchDecision.count()).toBe(0)
    const [question, ...others] = await it.inbox.list()
    expect(others).toEqual([])
    expect(question).toMatchObject({ type: 'match' })
    expect(question.transactions).toHaveLength(3)
    await it.inbox.act(question.id, { action: question.actions[0].id, value: (await it.wallet('a2')).id })
    expect(await copies(it, 'a2')).toEqual([date(3)])
    expect(await it.inbox.list()).toEqual([])
    expect(await it.totals()).toEqual([0, 0])
    expect(await it.gaps()).toEqual([null, 0])
  }
})

it('asks when only an unknown company fits, and keeps an undone pair apart', async () => {
  const it = await ledger([debit(bank(3, 50_000, '示例清算有限公司'), bank(4, 20_000, alipayCompany)),
    alipay(ali('a1', 2, '500.00', 'withdraw'), ali('a2', 4, '200.00', 'withdraw'))])
  const [question] = await it.inbox.list()
  expect(question).toMatchObject({ type: 'match' })
  expect(question.transactions).toHaveLength(2)
  expect(await it.totals()).toEqual([50_000, 0])
  const { id, postings } = await it.wallet('a2')
  expect(postings).toHaveLength(2)
  await it.undo(id)
  await it.upload(wechat(row({ id: 'unrelated' })))
  expect(await copies(it, 'a2')).toEqual([])
  expect((await it.wallet('a2')).postings.map(leg => leg.effectiveAt)).toEqual([date(4) + ' 12:00:00', date(4) + ' 12:00:00'])
  expect(await it.totals()).toEqual([70_000, 0])
  expect(await it.inbox.list()).toHaveLength(1)
})

it('reads the text of the bank row', () => {
  const check = (type: string, counterparty: string, wallet: 'alipay' | 'wechat' = 'alipay') => walletMove({ type, counterparty, direction: '收入' }, wallet)
  for (const party of ['', '本人', '支付宝', '支付宝-提现', '支付宝(中国)网络技术有限公司客户备付金', '天弘基金管理有限公司']) expect(check('汇入汇款', party)).toBe('likely')
  expect(check('支付宝提现', '示例银行')).toBe('likely')
  expect(check('汇入汇款', '示例银行')).toBe('possible')
  for (const party of ['测试乙', '支付宝测试乙', '测试乙 ****9876', '财付通支付科技有限公司', 'SAMPLE PERSON']) expect(check('汇入汇款', party)).toBeUndefined()
  for (const type of ['代发工资', '账户结息', '大额存单还本', '快捷退款', '基金赎回']) expect(check(type, '本人')).toBeUndefined()
})

// The dump was written by commit 4fd07d3 from invented statements.
it('corrects the rows of the previous version once at startup', async () => {
  const file = join(root, 'previous.db')
  const previous = new Database(file)
  previous.exec(await readFile(resolve('src/ingest/wallet-moves.test-helper.sql'), 'utf8'))
  previous.close()
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: 'file:' + file } })
  const it = await ledger([], file)
  expect(await it.totals()).toEqual([14_990, 10])
  await prepareLedger(it.db, it.intake)
  expect(await copies(it, 'out')).toEqual([date(3)])
  expect(await it.totals()).toEqual([5_000, 10])
  expect(await it.gaps()).toEqual([null, 0])
  expect(await it.db.startupTask.count()).toBe(0)
  const settled = await it.state()
  await prepareLedger(it.db, it.intake)
  expect(await it.state()).toEqual(settled)
})
