import { pdf } from '../../parsers/cmb-debit.test-helper'
import csv from '../abc-debit-csv/sample.test-helper'
import sample, { columns, draw } from './sample.test-helper'
import { twoFormats } from './two-formats.test-helper'

jest.setTimeout(60_000)
const { unpack, read, rowsOf } = twoFormats(sample, csv, '9876', { early: '2026-01-09', late: '2026-01-20' })

test('both formats give every payment the same identity, balance, role and other card', async () => {
  const [printed, exported] = [await rowsOf(sample), await rowsOf(csv)]
  const shared = (rows: typeof printed) => rows.map(({ providerId, date, direction, cents, balance, method, role, peer, private: hidden }) => ({ providerId, date, direction, cents, balance, method, role, peer, private: hidden }))
  // Only the PDF prints the name of the owner. Without it, a transfer between two own accounts looks like one to a person.
  const named = exported.map((row, i) => printed[i].role === 'own-transfer' ? { ...row, role: 'own-transfer' as const } : row)
  expect(exported.filter((row, i) => row.role !== named[i].role)).toMatchObject([{ role: 'person', counterparty: '测试甲', private: true }])
  expect(shared(named)).toEqual(shared(printed))
})

test('characters that the font reports as radicals give the same rows', async () => {
  const { statement } = await read(sample)
  const [{ statement: radicals }] = await unpack('a.pdf', pdf(draw(sample.cells(), { radicals: true })))
  expect(radicals).toEqual(statement)
})

test('a protected file opens with its password', async () => {
  const bytes = pdf(draw(sample.cells()), { scheme: 'aes-128', user: 'synthetic-secret' })
  await expect(unpack('a.pdf', bytes)).rejects.toThrow()
  await expect(unpack('a.pdf', bytes, 'wrong')).rejects.toThrow()
  expect((await unpack('a.pdf', bytes, 'synthetic-secret'))[0].statement).toEqual((await read(sample)).statement)
})

test('a name that is as wide as its column does not swallow the number behind it', async () => {
  const [first] = (await read(sample)).statement.rows
  expect(first.counterparty).toBe('示例科技有限公司')
  const without = sample.cells().map(row => row[0] === '20260107' ? row.map((cell, i) => i === columns.indexOf('日 志 号') ? '' : cell) : row)
  await expect(read(sample, without)).rejects.toThrow('第 5 行：没有日志号')
})

test('another list of the same bank is not taken for this one', async () => {
  await expect(unpack('a.pdf', pdf(draw(sample.cells(), { title: '中国农业银行信用卡交易明细清单' })))).rejects.toThrow('暂不支持这种 PDF')
})
