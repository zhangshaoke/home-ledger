import { execFileSync, spawn, type ChildProcess } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { InboxItem, Overview } from '@ledger/shared'
import { connect } from '../database'
import { MetricsService } from '../modules/metrics/metrics.service'
import { csv, row, zip } from './fixtures.test-helper'
import { cardRow, mail, section } from './parsers/cmb-credit.test-helper'
import { debitPages, debitPdf, fragmented, holder, pdf, type DebitRow } from './parsers/cmb-debit.test-helper'
import { freePort } from '../port.test-helper'

jest.setTimeout(60_000)

const card = '招商银行储蓄卡(5500)'
const cardAccount = 'bank:招商银行:5500'
const opening = 5_000_000
const day = (n: number) => `2026-03-${String(n).padStart(2, '0')}`
const line = (date: number, cents: number, summary: DebitRow['summary'], party: DebitRow['party']) => ({ date: day(date), cents, summary, party })

const rows: DebitRow[] = [
  line(1, -700, '快捷支付', '示例超市有限公司'),
  line(2, 1_000_000, '代发工资', '示例科技有限公司'),
  line(2, 123, '账户结息', '批量结息'),
  line(6, -5000, '快捷支付', ['支付宝（中国）网络', '技术有限公司']),
  line(6, -2500, '银联快捷支付', '示例便利店有限公司'),
  line(6, -3000, '一网通支付', '示例出行有限公司'),
  line(7, -80_000, '快捷支付', '示例消费金融有限公司'),
  line(8, -100_000, '快捷支付', ['示例基金销售', '有限公司']),
  line(9, 1000, '快捷退款', '示例超市有限公司'),
  line(10, -20_000, '实时代收业务付款', '示例人寿保险股份有限公司'),
  line(10, -30_000, ['集中代收（提回定借）', '业务付款'], '示例人寿保险股份有限公司'),
  line(11, -1500, '代扣保险费', '示例财产保险股份有限公司'),
  line(12, -10_000, '信用卡自动还款', holder),
  line(13, -40_000, '转账汇款', holder),
  line(14, 7000, '汇入汇款', holder),
  line(14, -30_000, '转账汇款', holder),
  line(15, 800, '汇入汇款', '测试乙 6214000012349876'),
  line(15, -600, '转账汇款', '测试丙'),
  line(16, 500_000, '大额存单还本', holder),
  line(17, -900, '朝朝宝转入', '示例代销'),
  line(17, 50, '他行实时汇入', ['SAMPLE HOLDINGS', 'LIMITED']),
  line(18, -200, '快捷支付', '示例停车有限公司'),
  line(18, -200, '快捷支付', '示例停车有限公司'),
]
const closing = rows.reduce((balance, item) => balance + item.cents, opening)
const statement = debitPdf(rows, { opening, period: [day(1), day(31)], perPage: 8 })

const alipayRow = (id: string, date: string, amount: string, category: string, description: string, direction = '支出') =>
  [date + ' 12:00:00', category, '合成商户', '', description, direction, amount, card, '交易成功', id, '', '']
const alipay = csv([
  alipayRow('a1', '2026-02-28', '7.00', '日用百货', '合成商品'),
  alipayRow('a2', day(4), '50.00', '餐饮美食', '合成午餐'),
  alipayRow('a3', day(7), '800.00', '信用借还', '花呗主动还款', '不计收支'),
  alipayRow('a4', day(8), '1000.00', '投资理财', '蚂蚁财富-示例基金-买入', '不计收支'),
], { alipay: true })
const wechat = csv([row({ id: 'w1', date: day(6) + ' 08:00:00', amount: '25.00', method: card })])
const creditMail = mail(section([cardRow({ date: '0313', posted: '0313', name: '自动还款', amount: '¥-100.00' })]), '2026年3月信用卡账单')

let root: string
let seed: string
let data: string
let db: Awaited<ReturnType<typeof connect>>
let logs = ''
let child: ChildProcess | undefined
let origin = ''
let cookie = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-debit-test-'))
  seed = join(root, 'migrated.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${seed}` } })
})
afterAll(async () => { if (root) await rm(root, { recursive: true, force: true }) })
afterEach(async () => {
  if (child && child.exitCode === null && child.signalCode === null) {
    child.kill()
    await once(child, 'exit')
  }
  await db?.$disconnect()
})

async function start() {
  logs = ''
  data = await mkdtemp(join(root, 'case-'))
  const url = `file:${join(data, 'ledger.db')}`
  await copyFile(seed, join(data, 'ledger.db'))
  db = await connect(url)
  const port = await freePort()
  origin = `http://127.0.0.1:${port}`
  const salt = Buffer.alloc(16, 1)
  const password = 'synthetic-login-fixture'
  child = spawn(process.execPath, ['dist/main.js'], { env: {
    ...process.env, DATABASE_URL: url, LEDGER_DATA_DIR: data, PORT: String(port), LEDGER_ORIGIN: origin,
    LEDGER_PASSWORD_HASH: `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`,
  } })
  child.stderr?.on('data', bytes => { logs += bytes.toString() })
  child.stdout?.on('data', bytes => { logs += bytes.toString() })
  for (let i = 0; i < 100 && !(await fetch(`${origin}/api/health`).catch(() => null))?.ok; i++) {
    await new Promise(resolve => setTimeout(resolve, 50))
  }
  const login = await fetch(`${origin}/api/login`, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify({ password }),
  })
  cookie = login.headers.get('set-cookie')!.split(';')[0]
}

async function api<T>(path: string, body?: FormData | Record<string, unknown>) {
  const response = await fetch(`${origin}/api${path}`, body ? {
    method: 'POST', headers: { cookie, origin, ...(body instanceof FormData ? {} : { 'content-type': 'application/json' }) },
    body: body instanceof FormData ? body : JSON.stringify(body),
  } : { headers: { cookie } })
  expect(response.ok).toBe(true)
  return response.json() as Promise<T>
}

type Batch = { id: string; status: string; error: string | null; coverage: { source: string; parsed: number }[] }
function upload(name: string, bytes: Buffer) {
  const form = new FormData()
  form.set('file', new Blob([Uint8Array.from(bytes)]), name)
  return api<Batch>('/imports/upload', form)
}

const march = () => api<Overview>('/overview?period=month&month=2026-03')

async function balances() {
  const ledger = await new MetricsService(db).read()
  const account = ledger.accounts.find(item => item.id === cardAccount)!
  return (ledger.snapshots.get(cardAccount) ?? []).map(snapshot => ({
    date: snapshot.effectiveAt.slice(0, 10), cents: Number(snapshot.balanceCents),
    difference: ledger.snapshotCheck(account, snapshot).differenceCents,
  }))
}

it('imports the PDF and the encrypted ZIP once through the upload route', async () => {
  await start()
  const first = await upload('statement.pdf', statement)
  expect(first).toMatchObject({ status: 'completed', coverage: [{ source: 'cmb_debit', parsed: rows.length }] })
  expect(await upload('statement.pdf', statement)).toEqual(first)

  const password = 'synthetic-archive-password'
  const archive = await zip([{ name: '招商银行交易流水.pdf', bytes: statement }], password, true)
  const locked = await upload('statement.zip', archive)
  expect(locked.status).toBe('waiting_password')
  expect(await api<Batch>(`/imports/${locked.id}/password`, { password })).toMatchObject({ status: 'completed' })
  expect((await upload('statement.zip', archive)).status).toBe('completed')
  expect(await db.sourceRecord.count()).toBe(rows.length)
  expect(await db.observation.count()).toBe(rows.length)
  expect(await db.transaction.count()).toBe(rows.length)
  expect(logs).not.toContain(password)

  const events = await db.transaction.findMany({ include: { postings: true } })
  const find = (cents: number, date: number) => events.find(event =>
    event.effectiveAt === day(date) && event.postings.some(leg => leg.accountId === cardAccount && leg.amountCents === BigInt(cents)))!
  expect(find(1_000_000, 2)).toMatchObject({ kind: 'income', category: '工资', reason: null })
  expect(find(123, 2)).toMatchObject({ kind: 'income', category: '利息' })
  expect(find(-100_000, 8)).toMatchObject({ kind: 'transfer', reason: 'fund_in_transit', counterparty: '示例基金销售有限公司' })
  expect(find(1000, 9)).toMatchObject({ kind: 'refund', reason: 'unlinked_refund' })
  for (const [cents, date] of [[-20_000, 10], [-30_000, 10], [-1500, 11]]) expect(find(cents, date)).toMatchObject({ kind: 'expense', category: '保险' })
  expect(find(-30_000, 10).description).toBe('集中代收（提回定借）业务付款')
  expect(find(-10_000, 12)).toMatchObject({ kind: 'transfer', category: '信用还款', counterparty: '本人' })
  expect(find(-40_000, 13)).toMatchObject({ kind: 'transfer', counterparty: '本人', reason: 'unknown_transfer_counterpart' })
  // What was paid back without a purchase in the rows was in the deposit before.
  expect(find(500_000, 16)).toMatchObject({ kind: 'transfer', counterparty: '本人', reason: null })
  expect(find(500_000, 16).postings.map(leg => [leg.accountId, leg.amountCents])).toEqual(expect.arrayContaining([['deposit:招商银行', -500_000n]]))
  expect(find(800, 15)).toMatchObject({ kind: 'income', counterparty: '测试乙 ****9876' })
  expect(find(-600, 15)).toMatchObject({ kind: 'expense', counterparty: '测试丙' })
  expect(find(-900, 17)).toMatchObject({ kind: 'expense', reason: null })
  expect(find(50, 17)).toMatchObject({ kind: 'income', counterparty: 'SAMPLE HOLDINGS LIMITED' })

  // Neither the holder's name nor a full account number is stored.
  const stored = JSON.stringify([await db.observation.findMany(), events.map(event => [event.counterparty, event.description]),
    await db.account.findMany()])
  expect(stored).not.toContain(holder)
  expect(stored).not.toContain('6214')
  expect(logs).not.toContain(holder)
  // Rows that may name a person carry no label for the AI.
  const labels = (await db.classification.findMany()).map(item => item.label)
  for (const name of ['测试乙 ****9876', '测试丙', '示例代销', 'SAMPLE HOLDINGS LIMITED', '本人']) expect(labels).not.toContain(name)
  expect(labels).toContain('示例出行有限公司')

  expect(await balances()).toEqual([
    { date: '2026-02-28', cents: opening, difference: null },
    { date: day(18), cents: closing, difference: 0 },
  ])

  // Each transfer between the owner's own accounts is a question of its own, a row of a statement was always charged.
  const own = (await api<InboxItem[]>('/inbox')).filter(item => item.transactions[0]?.category === '转账汇款' && item.transactions[0].kind === 'transfer')
  expect(own.map(item => [item.title, item.transactions.length]).sort()).toEqual([
    ['2026-03-13 · 招商银行 5500 · 转出 ¥400.00', 1], ['2026-03-14 · 招商银行 5500 · 转入 ¥70.00', 1], ['2026-03-14 · 招商银行 5500 · 转出 ¥300.00', 1],
  ])
  for (const item of own) expect(item.actions.map(action => action.id)).toEqual(['funding_account', 'outside_account'])
  const other = await api<{ id: string }>('/accounts', { name: '他行卡', group: 'bank', mode: 'auto' })
  for (const item of own) await api(`/inbox/${encodeURIComponent(item.id)}`, { action: 'funding_account', value: other.id })
  const moved = await db.posting.findMany({ where: { accountId: other.id } })
  expect(moved.map(leg => Number(leg.amountCents)).sort((a, b) => a - b)).toEqual([-7000, 30_000, 40_000])
  expect((await balances())[1].difference).toBe(0)
})

it('reads words that a renderer cut apart and spelled with radicals', async () => {
  await start()
  await upload('plain.pdf', statement)
  const cut = pdf(fragmented(debitPages(rows, { opening, period: [day(1), day(31)], perPage: 8 })))
  expect(await upload('cut.pdf', cut)).toMatchObject({ status: 'completed', coverage: [{ parsed: rows.length }] })
  // Both exports describe the same rows.
  expect(await db.sourceRecord.count()).toBe(rows.length)
  expect(await db.transaction.count({ where: { reason: 'conflicting_export_details' } })).toBe(0)
})

it('rejects a broken balance chain, a foreign PDF and a damaged PDF', async () => {
  await start()
  const broken = await upload('broken.pdf', debitPdf(rows, { opening, breakRow: 9 }))
  expect(broken).toMatchObject({ status: 'rejected' })
  expect(broken.error).toContain('第 10 条的余额与前一条对不上')
  const foreign = await upload('invoice.pdf', pdf([[[36, 800, '示例发票'], [36, 780, '2026-03-01']]]))
  // The whole list is checked in pdf-supported.test.ts.
  expect(foreign.error).toMatch(/^暂不支持这种 PDF。目前 PDF 支持/)
  for (const name of ['广发储蓄卡', '招行储蓄卡']) expect(foreign.error).toContain(name)
  const damaged = await upload('damaged.pdf', Buffer.from('%PDF-1.7\nnot a document'))
  expect(damaged.error).toBe('PDF 文件损坏或无法读取。')
  const renamed = await upload('renamed.pdf', Buffer.from('plain text'))
  expect(renamed.error).toBe('PDF 文件损坏或无法读取。')
  expect(await db.sourceRecord.count()).toBe(0)
  expect(await db.balanceSnapshot.count()).toBe(0)
  expect(await db.account.count()).toBe(0)
})

const orders = [['debit', 'card', 'wallet'], ['debit', 'wallet', 'card'], ['card', 'debit', 'wallet'],
  ['card', 'wallet', 'debit'], ['wallet', 'debit', 'card'], ['wallet', 'card', 'debit']]

it.each(orders)('pairs repayments and wallet payments when importing %s, %s, %s', async (...order) => {
  await start()
  for (const file of order) {
    if (file === 'debit') await upload('statement.pdf', statement)
    if (file === 'card') await upload('card.eml', creditMail)
    if (file === 'wallet') {
      await upload('alipay.csv', alipay)
      await upload('wechat.csv', wechat)
    }
  }
  const merged = await db.transaction.findMany({
    where: { mergedIntoId: { not: null } }, include: { sourceRecord: true, mergedInto: { include: { sourceRecord: true } } },
  })
  expect(merged.map(item => `${item.sourceRecord!.source}>${item.mergedInto!.sourceRecord!.source} ${item.amountCents}`).sort()).toEqual([
    'cmb_debit>alipay 100000', 'cmb_debit>alipay 5000', 'cmb_debit>alipay 700', 'cmb_debit>alipay 80000',
    'cmb_debit>cmb_credit 10000', 'cmb_debit>wechat 2500',
  ])
  const overview = await march()
  // 700 of the first bank row was bought in February.
  expect(overview.expense.value.cents).toBe(2500 + 5000 + 3000 + 20_000 + 30_000 + 1500 + 600 + 900 + 400 - 1000)
  expect(overview.income.value.cents).toBe(1_000_000 + 123 + 800 + 50)
  expect(await balances()).toEqual([
    { date: '2026-02-28', cents: opening, difference: null },
    { date: day(18), cents: closing, difference: 0 },
  ])
})

it('keeps a booking the owner confirmed, on the bank date', async () => {
  await start()
  await upload('alipay.csv', alipay)
  await upload('statement.pdf', statement)
  const winner = await db.transaction.findFirstOrThrow({
    where: { amountCents: 80_000n, mergedIntoId: null }, include: { mergedCopies: true, postings: true },
  })
  const other = winner.mergedCopies[0].id
  await api(`/transactions/${winner.id}/merge`, { otherId: other })
  // A later rebuild of the pair projects the confirmed decision again.
  await upload('again.csv', csv([row({ id: 'unrelated' })]))
  await api(`/transactions/${winner.id}/merge`, { otherId: other })
  const merged = await db.transaction.findUniqueOrThrow({ where: { id: other } })
  expect(merged.mergedIntoId).toBe(winner.id)
  const leg = await db.posting.findFirstOrThrow({ where: { transactionId: winner.id, accountId: cardAccount } })
  expect(leg.effectiveAt).toBe(day(7))
  expect(await db.transaction.count({ where: { reason: 'confirmed_transfer_conflict' } })).toBe(0)
  await api(`/transactions/${winner.id}/unmerge`, { otherId: other })
  expect((await db.posting.findFirstOrThrow({ where: { transactionId: winner.id, accountId: cardAccount } })).effectiveAt).toBe(day(7) + ' 12:00:00')
})

it('keeps newer and typed balances when statements overlap', async () => {
  await start()
  const later = rows.filter(item => item.date >= day(10))
  const start10 = rows.filter(item => item.date < day(10)).reduce((balance, item) => balance + item.cents, opening)
  await upload('later.pdf', debitPdf(later, { opening: start10, period: [day(10), day(31)] }))
  await upload('whole.pdf', statement)
  expect(await db.transaction.count()).toBe(rows.length)
  expect((await balances()).map(item => [item.date, item.cents, item.difference])).toEqual([
    ['2026-02-28', opening, null], [day(9), start10, 0], [day(18), closing, 0],
  ])
  await api(`/accounts/${encodeURIComponent(cardAccount)}/snapshots`, { date: day(18) + 'T21:00', balanceCents: 1 })
  await api(`/accounts/${encodeURIComponent(cardAccount)}/snapshots`, { date: '2026-02-28', balanceCents: 2 })
  await upload('again.pdf', debitPdf(rows, { opening, period: [day(1), day(30)] }))
  expect((await balances()).map(item => [item.date, item.cents])).toEqual([['2026-02-28', 2], [day(9), start10], [day(18), 1]])
})

it('updates a statement balance that a later export shows was read mid-day', async () => {
  await start()
  await upload('early.pdf', debitPdf(rows.slice(0, 4), { opening, period: [day(1), day(6)] }))
  await upload('whole.pdf', statement)
  const sixth = rows.filter(item => item.date <= day(6)).reduce((balance, item) => balance + item.cents, opening)
  expect((await balances()).map(item => [item.date, item.cents])).toEqual([['2026-02-28', opening], [day(6), sixth], [day(18), closing]])
  expect((await balances()).every(item => !item.difference)).toBe(true)
})

