import { unpack } from '../../archive'
import { csvBytes } from '../sample.test-helper'
import sample from './sample.test-helper'

const read = async (cells: string[][]) => (await unpack(sample.file, csvBytes(cells)))[0].statement

/** The same payments as the second format prints them. */
const second = (cells: string[][]) => cells.map(row => {
  if (row.length < 11) return row
  const total = row[0] === '人民币合计'
  const [detail, number] = row[0] === '交易日期' ? ['交易详情', '对方账户'] : total ? ['', ''] : ['示例详情', '6225****3333']
  return [...row.slice(0, 2), detail, ...row.slice(2, 13), ...total ? [] : [number], '']
})

test('without a card number the row says so', async () => {
  const cells = sample.cells()
  for (const silent of [cells.filter(row => !row[0].startsWith('卡号')), cells.map(row => row[0].startsWith('卡号') ? ['卡号:'] : row)]) {
    const { rows } = await read(silent)
    expect(rows.length).toBe(14)
    expect(new Set(rows.map(row => row.method))).toEqual(new Set(['']))
  }
})

test('a payment is the same one in the second format', async () => {
  const [one, two] = [await read(sample.cells()), await read(second(sample.cells()))]
  expect([one.provider!.id, two.provider!.id]).toEqual(['icbc-debit-csv', 'icbc-debit-csv-2'])
  expect(one.source).toBe(two.source)
  expect(one.rows.map(row => row.providerId)).toEqual(two.rows.map(row => row.providerId))
  expect(one.rows.map(({ role, counterparty, cents, direction }) => [role, counterparty, cents, direction]))
    .toEqual(two.rows.map(({ role, counterparty, cents, direction }) => [role, counterparty, cents, direction]))
})
