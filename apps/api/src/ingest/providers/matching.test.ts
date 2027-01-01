import { execFileSync } from 'node:child_process'
import { copyFile, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../database'
import { transactionViews } from '../../modules/categories/transaction-view'
import { MetricsService } from '../../modules/metrics/metrics.service'
import { unpack } from '../archive'
import { csv, row } from '../fixtures.test-helper'
import { Imports } from '../imports'
import { createIntake } from '../intake'
import citic from './citic-credit-xls/sample.test-helper'
import icbc from './icbc-debit-csv-2/sample.test-helper'

jest.setTimeout(60_000)

let root: string
let db: Awaited<ReturnType<typeof connect>>
beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'ledger-new-banks-'))
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: `file:${join(root, 'template.db')}` } })
  await copyFile(join(root, 'template.db'), join(root, 'ledger.db'))
  db = await connect('file:' + join(root, 'ledger.db'))
})
afterEach(async () => {
  await db.$disconnect()
  await rm(root, { recursive: true, force: true })
})

const wechat = csv([
  row({ id: 'w1', date: '2026-01-03 08:10:00', label: '示例面包店', amount: '23.50', method: '工商银行储蓄卡(9876)' }),
  row({ id: 'w2', date: '2026-01-03 18:10:00', label: '示例面包店', amount: '23.50', method: '工商银行储蓄卡(9876)' }),
  row({ id: 'w3', date: '2026-01-04 09:00:00', label: '示例咖啡店', amount: '28.00', method: '中信银行信用卡(4321)' }),
  row({ id: 'w4', date: '2026-01-04 15:00:00', label: '示例咖啡店', amount: '28.00', method: '中信银行信用卡(4321)' }),
  row({ id: 'w5', date: '2026-01-20 12:00:00', kind: '零钱提现', label: '工商银行', detail: '/', direction: '/', amount: '300.00', method: '工商银行(9876)', status: '提现已到账' }),
  // Paid on the same days, for the same amount, with another card.
  row({ id: 'w6', date: '2026-01-06 12:00:00', label: '示例书店', amount: '66.00', method: '工商银行储蓄卡(1111)' }),
])

test.each([['the banks first', [0, 1, 2]], ['the wallet first', [2, 1, 0]]])('a payment of a wallet and its row of a new bank are one, %s', async (_, order) => {
  const { pipeline } = createIntake(db, root)
  const imports = new Imports(db, root, async (name, bytes) => ({ files: await unpack(name, bytes) }), pipeline)
  const files: [string, Buffer][] = [[icbc.file, icbc.write(icbc.cells())], [citic.file, citic.write(citic.cells()) as Buffer], ['wechat.csv', wechat]]
  for (const i of order) expect(await imports.upload(...files[i])).toMatchObject({ status: 'completed', error: null })

  const merged = await db.transaction.findMany({ where: { mergedIntoId: { not: null } }, include: { sourceRecord: true, mergedInto: { include: { sourceRecord: true, postings: true } } } })
  expect(merged.map(item => [item.sourceRecord!.source, item.mergedInto!.sourceRecord!.providerId, Number(item.amountCents)]).sort((a, b) => String(a[1]).localeCompare(String(b[1]))))
    .toEqual([['icbc_debit', 'w1', 2350], ['icbc_debit', 'w2', 2350], ['citic_credit', 'w3', 2800], ['citic_credit', 'w4', 2800], ['icbc_debit', 'w5', 30000]])

  const state = await new MetricsService(db).read()
  // What the two banks say, and nothing twice.
  const account = async (id: string) => state.accountSummary(state.accounts.find(item => item.id === id)!, '2026-01-31')
  expect((await account('bank:工商银行:9876')).balance.cents).toBe(1_482_457)
  expect(state.totals({ from: '2026-01-01', to: '2026-01-31' }).expense.cents)
    .toBe(2350 * 2 + 12_800 + 6_600 + 50_000 + 7_210 + 900 - 12_800 + 2800 * 2 + 4_350 + 7_255 - 4_350 + 30_000 + 1_200 + 6_600)

  // The page shows the bank by name, and every answer knows the channel.
  const views = await transactionViews(db, await db.transaction.findMany({ where: { mergedIntoId: null }, select: { id: true } }).then(rows => rows.map(item => item.id)))
  expect(new Set(views.map(view => view.channel))).toEqual(new Set(['wechat', 'icbc_debit', 'citic_credit']))
  const batches = await imports.list(1)
  const coverage = batches.flatMap(batch => batch.coverage)
  expect(coverage.find(item => item.source === 'icbc_debit')).toMatchObject({ name: '工商银行储蓄卡', unconfirmed: true, unproven: false })
  expect(coverage.find(item => item.source === 'citic_credit')).toMatchObject({ name: '中信银行信用卡', unconfirmed: true, unproven: true })
  // The formats of version 1.0 were read from real files long ago, so they have no mark.
  const { name, unconfirmed, unproven } = coverage.find(item => item.source === 'wechat')!
  expect([name, unconfirmed, unproven]).toEqual(['微信', undefined, undefined])
  expect(JSON.stringify(coverage)).not.toContain('spans')
})
