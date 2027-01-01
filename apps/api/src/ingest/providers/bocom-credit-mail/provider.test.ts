import { twoFormats } from '../abc-debit-pdf/two-formats.test-helper'
import type { Sample } from '../sample.test-helper'
import csv from '../bocom-credit-csv/sample.test-helper'
import sample from './sample.test-helper'

jest.setTimeout(60_000)
const { read, rowsOf, books } = twoFormats(sample, csv, '9876', { early: '2026-01-11', late: '2026-01-20' })
const changed = (from: string | RegExp, to: string) => sample.cells().map(row => row.map(cell => cell.replace(from, to)))

test('both formats give every payment the same', async () => {
  const shared = (rows: Awaited<ReturnType<typeof rowsOf>>) => rows.map(row => ({ ...row, origin: undefined }))
  expect(shared(await rowsOf(csv))).toEqual(shared(await rowsOf(sample)))
})

test('the names behind a repayment are not kept', async () => {
  for (const format of [sample, csv]) expect(JSON.stringify((await read(format)).statement)).not.toMatch(/测试甲|9001/)
})

test('rows below another card belong to it', async () => {
  const cells = sample.cells()
  const at = cells.findIndex(row => row[2] === '消费 示例超市有限公司')
  const { rows } = (await read(sample, [...cells.slice(0, at), ['附属卡 卡号末四位 5432'], ...cells.slice(at)])).statement
  // The next account begins with a line of its own for the card.
  expect(rows.filter(row => row.method === '5432').map(row => row.counterparty)).toEqual(['示例超市有限公司'])
})

test.each([['mail'], ['CSV']])('a payment of the supplementary card is asked and not booked twice, first the %s', async first => {
  // The CSV has the rows of both cards and prints neither.
  const mail: Sample = { ...sample, cells: () => {
    const cells = sample.cells()
    const at = cells.findIndex(row => row[2] === '消费 示例超市有限公司')
    return [...cells.slice(0, at), ['附属卡 卡号末四位 5432'], ...cells.slice(at)]
  } }
  const alone = await books([mail])
  const { moved, records, open } = await books(...first === 'mail' ? [[mail], [csv]] as [Sample][] : [[csv], [mail]] as [Sample][])
  expect({ records, open }).toEqual({ records: alone.records + 1, open: 1 })
  expect(moved.filter(row => row.includes('"-30000"')).map(row => /交通银行:(\d{4})/.exec(row)![1])).toEqual(['5432', '9876'])
})

test('a kind of payment that nobody knows has the sign of its table in the mail, and is refused in the CSV', async () => {
  const { rows } = (await read(sample, changed(/^分期扣款 /, '示例交易 '))).statement
  expect(rows.find(row => row.type === '示例交易')).toMatchObject({ direction: '支出', role: 'unknown' })
  await expect(read(csv, csv.cells().map(row => row.map(cell => cell.replace(/^分期扣款 /, '示例交易 '))))).rejects.toThrow('不认识这种交易')
})

test('a payment moved to the other table is noticed', async () => {
  const cells = changed(/^分期扣款 /, '示例交易 ')
  const at = cells.findIndex(row => row[2] === '示例交易 示例分期')
  const back = cells.findIndex(row => row[2] === '刷卡金返还')
  await expect(read(sample, [...cells.slice(0, back), cells[at], ...cells.slice(back, at), ...cells.slice(at + 1)])).rejects.toThrow()
})
