import { unpack } from '../../archive'
import { csvBytes } from '../sample.test-helper'
import sample from './sample.test-helper'

const read = async (name: string, bytes: Buffer) => (await unpack(name, bytes))[0].statement
const whole = sample.cells()

test('reads the same rows from a CSV', async () => {
  expect(await read('交易明细.csv', csvBytes(whole))).toEqual(await read(sample.file, sample.write(whole)))
})

test('a file without the column of the time has the same payments', async () => {
  const at = whole.find(row => row.includes('交易时间'))!.indexOf('交易时间')
  const without = await read('交易明细.csv', csvBytes(whole.map(row => row.length > at + 1 ? row.filter((_, i) => i !== at) : row)))
  const { rows } = await read(sample.file, sample.write(whole))
  expect(without.rows).toEqual(rows.map(row => ({ ...row, date: row.date.slice(0, 10) })))
})

test('without a card number the row says so', async () => {
  const cells = whole
  for (const silent of [cells.filter(row => !row[0].startsWith('账')), cells.map(row => row[0].startsWith('账') ? ['账　　号：'] : row)]) {
    const { rows } = await read(sample.file, sample.write(silent))
    expect(rows.length).toBe(17)
    expect(new Set(rows.map(row => row.method))).toEqual(new Set(['']))
  }
})

test('a row without an amount is counted and not booked', async () => {
  const statement = await read(sample.file, sample.write(whole))
  expect([statement.parsed, statement.skipped]).toEqual([17, 1])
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
  expect(balances!.closing.find(day => day.date === '2026-01-08')!.cents).toBe(row.balance)
  expect(balances!.closing.map(day => day.date)).not.toContain('2026-01-07')
})
