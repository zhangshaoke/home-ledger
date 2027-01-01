import { unpack } from '../../archive'
import sample from './sample.test-helper'

const read = async (name: string, bytes: Buffer) => (await unpack(name, bytes))[0].statement
const whole = sample.cells()

test('a row without the empty cells at its end is the same', async () => {
  const short = whole.map(row => !row.some(Boolean) ? [] : row.slice(0, row.length - [...row].reverse().findIndex(Boolean)))
  expect(await read(sample.file, sample.write(short))).toEqual(await read(sample.file, sample.write(whole)))
})

test('a file without an account number or a period is read', async () => {
  const { rows, provider } = await read(sample.file, sample.write(whole.map((row, i) => i ? row : ['账户类型', '借记卡'])))
  expect(rows.length).toBe(15)
  expect(rows[0].method).toBe('')
  expect(provider!.spans).toMatchObject([{ from: '2026-01-02', to: '2026-01-28', wholeFrom: '2026-01-03', wholeTo: '2026-01-27' }])
})

test('a line of totals ends the table', async () => {
  const ended = await read(sample.file, sample.write([...whole, ['合计', '', '', '1.00', '2.00']]))
  expect(ended).toEqual(await read(sample.file, sample.write(whole)))
})

test('the last printed day is not complete, because the file does not say when it was made', async () => {
  const { provider } = await read(sample.file, sample.write(whole))
  expect(provider!.spans).toMatchObject([{ wholeFrom: '2026-01-01', wholeTo: '2026-01-30' }])
})
