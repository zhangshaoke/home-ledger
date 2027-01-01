import { twoFormats } from '../abc-debit-pdf/two-formats.test-helper'
import { wide } from '../boc-debit-pdf/sample.test-helper'
import csv from '../bocom-debit-csv/sample.test-helper'
import sample, { draw } from './sample.test-helper'

jest.setTimeout(60_000)
const { unpack, read, rowsOf } = twoFormats(sample, csv, '9876', { early: '2026-01-09', late: '2026-01-19' })
const statementOf = async (...given: Parameters<typeof draw>) => (await unpack('a.pdf', wide(draw(...given))))[0].statement

test('both formats give every payment the same identity, balance, role and other card', async () => {
  const [printed, exported] = [await rowsOf(sample), await rowsOf(csv)]
  const shared = (rows: typeof printed) => rows.map(({ providerId, date, direction, cents, balance, method, role, peer, private: hidden }) => ({ providerId, date, direction, cents, balance, method, role, peer, hidden }))
  // Only the PDF prints the name of the owner. Without it, a transfer between two own accounts looks like one to a person.
  const named = exported.map((row, i) => printed[i].role === 'own-transfer' ? { ...row, role: 'own-transfer' as const } : row)
  expect(exported.filter((row, i) => row.role !== named[i].role)).toMatchObject([{ role: 'person', counterparty: '测试甲' }])
  expect(shared(named)).toEqual(shared(printed))
  // Behind the repayment of a card, the name of a person is not kept.
  expect(exported.find(row => row.role === 'other-repayment')).toMatchObject({ counterparty: '' })
})

test('the same rows on any number of pages, and behind a password', async () => {
  const { statement } = await read(sample)
  for (const perPage of [1, 4, 11]) expect(await statementOf(sample.cells(), { perPage })).toEqual(statement)
  const bytes = wide(draw(sample.cells()), { scheme: 'aes-128', user: 'synthetic-secret' })
  await expect(unpack('a.pdf', bytes)).rejects.toThrow()
  await expect(unpack('a.pdf', bytes, 'wrong')).rejects.toThrow()
  expect((await unpack('a.pdf', bytes, 'synthetic-secret'))[0].statement).toEqual(statement)
})

test('a file without its end, or without one of its pages, is refused', async () => {
  await expect(statementOf(sample.cells(), { noEnd: true })).rejects.toThrow('没有找到账单的结尾')
  const pages = draw(sample.cells(), { perPage: 4 })
  for (const some of [pages.slice(1), [pages[0], pages[2]], pages.slice(0, 2), [pages[1], pages[0], pages[2]], [...pages, pages[2]]]) {
    await expect(unpack('a.pdf', wide(some))).rejects.toThrow()
  }
})

test('another list of the same bank is not taken for this one', async () => {
  await expect(statementOf(sample.cells(), { title: '交通银行理财产品交易清单' })).rejects.toThrow('暂不支持这种 PDF')
})
