import { execFileSync } from 'node:child_process'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { connect } from '../../../database'
import { unpack } from '../../archive'
import { csv, row } from '../../fixtures.test-helper'
import { Imports } from '../../imports'
import { createIntake } from '../../intake'
import { csvBytes } from '../sample.test-helper'
import sample from './sample.test-helper'

jest.setTimeout(60_000)

const read = async (name: string, bytes: Buffer) => (await unpack(name, bytes))[0].statement
const whole = sample.cells()

test('reads the same rows from a CSV', async () => {
  expect(await read('交易明细.csv', csvBytes(whole))).toEqual(await read(sample.file, sample.write(whole)))
})

test('a row without the empty cells at its end is the same', async () => {
  const short = whole.map(row => !row.some(Boolean) ? [] : row.slice(0, row.length - [...row].reverse().findIndex(Boolean)))
  expect(await read(sample.file, sample.write(short))).toEqual(await read(sample.file, sample.write(whole)))
})

test('a file without the column of the time has the same payments', async () => {
  const at = whole.find(row => row.includes('交易时间'))!.indexOf('交易时间')
  const without = await read('交易明细.csv', csvBytes(whole.map(row => row.length > at + 1 ? row.filter((_, i) => i !== at) : row)))
  const { rows } = await read(sample.file, sample.write(whole))
  const untimed = (text: string) => text.replace(/(交易日期 \S+) [\d:]+$/, '$1')
  expect(without.rows).toEqual(rows.map(row => ({ ...row, date: row.date.slice(0, 10), description: untimed(row.description) })))
})

test('without a card number the row says so', async () => {
  const cells = whole
  for (const silent of [cells.filter(row => !row[0].startsWith('账')), cells.map(row => row[0].startsWith('账') ? ['账　　号：'] : row)]) {
    const { rows } = await read(sample.file, sample.write(silent))
    expect(rows.length).toBe(19)
    expect(new Set(rows.map(row => row.method))).toEqual(new Set(['']))
  }
})

test('a row without an amount is counted and not booked', async () => {
  const statement = await read(sample.file, sample.write(whole))
  expect([statement.parsed, statement.skipped]).toEqual([19, 1])
})

test('the text at the end can take two lines', async () => {
  const ends = ['以上数据仅供参考', '具体内容请以柜台为准'].map(text => [text])
  expect(await read(sample.file, sample.write([...whole.slice(0, -1), ...ends]))).toEqual(await read(sample.file, sample.write(whole)))
})

test('the printed balances stand at the end of the day on which the bank booked', async () => {
  // Paid on the 7th and booked on the 8th.
  const { balances, rows } = await read(sample.file, sample.write(whole))
  const row = rows.find(row => row.counterparty === '示例超市')!
  expect(row.date).toBe('2026-01-08')
  expect(row.description).toBe('消费 交易日期 2026年1月7日 23:59:10')
  expect(balances!.closing.find(day => day.date === '2026-01-08')!.cents).toBe(row.balance)
  expect(balances!.closing.map(day => day.date)).not.toContain('2026-01-07')
})

test.each([['the bank first', [0, 1]], ['the wallet first', [1, 0]]])('a wallet payment that the bank booked one or two days later is one payment, %s', async (_, order) => {
  const root = await mkdtemp(join(tmpdir(), 'ledger-ccb-'))
  const url = 'file:' + join(root, 'ledger.db')
  execFileSync('pnpm', ['migrate'], { env: { ...process.env, DATABASE_URL: url } })
  const db = await connect(url)
  try {
    const wechat = csv([
      row({ id: 'one', date: '2026-01-22 23:50:00', label: '示例茶馆', amount: '21.00', method: '建设银行储蓄卡(2468)' }),
      row({ id: 'two', date: '2026-01-22 20:00:00', label: '示例书店', amount: '33.00', method: '建设银行储蓄卡(2468)' }),
    ])
    const imports = new Imports(db, root, async (name, bytes) => ({ files: await unpack(name, bytes) }), createIntake(db, root).pipeline)
    const files: [string, Buffer][] = [[sample.file, sample.write(whole)], ['wechat.csv', wechat]]
    for (const i of order) expect(await imports.upload(...files[i])).toMatchObject({ status: 'completed', error: null })
    const merged = await db.transaction.findMany({ where: { mergedIntoId: { not: null } }, include: { sourceRecord: true, mergedInto: { include: { sourceRecord: true, postings: true } } } })
    // Shown on the day of the payment, and moved on the account on the day of booking, as the balances say.
    expect(merged.map(({ sourceRecord, mergedInto }) => [sourceRecord!.source, mergedInto!.sourceRecord!.providerId, mergedInto!.effectiveAt.slice(0, 10),
      mergedInto!.postings.map(leg => [leg.accountId, Number(leg.amountCents), leg.effectiveAt.slice(0, 10)])]).sort((a, b) => String(a[1]).localeCompare(String(b[1])))).toEqual([
      ['ccb_debit', 'one', '2026-01-22', [['bank:建设银行:2468', -2_100, '2026-01-23']]],
      ['ccb_debit', 'two', '2026-01-22', [['bank:建设银行:2468', -3_300, '2026-01-24']]],
    ])
  } finally {
    await db.$disconnect()
    await rm(root, { recursive: true, force: true })
  }
})
