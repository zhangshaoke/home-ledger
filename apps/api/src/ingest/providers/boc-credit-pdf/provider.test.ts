import { pdf } from '../../parsers/cmb-debit.test-helper'
import { twoFormats } from '../abc-debit-pdf/two-formats.test-helper'
import csv from '../boc-credit-csv/sample.test-helper'
import { csvBytes } from '../sample.test-helper'
import sample, { draw, yuanCells } from './sample.test-helper'

jest.setTimeout(60_000)
// The CSV is only read for a card without an account in another currency.
const yuan = { ...sample, cells: yuanCells }
const { unpack, read, rowsOf } = twoFormats(yuan, csv, '9876', { early: '2026-01-09', late: '2026-01-19' })
const statementOf = async (...given: Parameters<typeof draw>) => (await unpack('a.pdf', pdf(draw(...given))))[0].statement
const shared = (rows: Awaited<ReturnType<typeof rowsOf>>) => rows.map(({ providerId, date, direction, cents, card, method, role, type, counterparty }) =>
  ({ providerId, date, direction, cents, card, method, role, type, counterparty }))
const moved = (from: string | RegExp, to: string) => sample.cells().map(row => row.map(cell => cell.replace(from, to)))

test('both formats give every payment the same', async () => {
  expect(shared(await rowsOf(csv))).toEqual(shared(await rowsOf(yuan)))
  expect(shared(await rowsOf(yuan))).toEqual(shared(await rowsOf(sample)).filter(row => row.card!.currency === 'CNY'))
})

test('a CSV with rows in a foreign currency is refused as a whole, and the message says what to do', async () => {
  const [title, names, ...rows] = csv.cells()
  for (const code of ['USD', 'HKD']) {
    const at = rows.length + 3
    const cells = [title, names, ...rows, ['2026-01-09', '2026-01-11', '9876', 'EXAMPLE SHOP', '', '6.64', code]]
    await expect(unpack('a.csv', csvBytes(cells))).rejects.toThrow(`第 ${at} 行：这个 CSV 把所有外币都写成美元，看不出是哪种外币。请导入中国银行原来的 PDF 账单`)
  }
})

test('a bill that was ordered again gives the same rows, and opens with its password', async () => {
  const { statement } = await read(sample)
  expect(await statementOf(sample.cells(), { reissued: true })).toEqual(statement)
  const bytes = pdf(draw(sample.cells(), { reissued: true }), { scheme: 'aes-128', user: 'synthetic-secret' })
  await expect(unpack('a.pdf', bytes)).rejects.toThrow()
  await expect(unpack('a.pdf', bytes, 'wrong')).rejects.toThrow()
  expect((await unpack('a.pdf', bytes, 'synthetic-secret'))[0].statement).toEqual(statement)
})

test('a table goes on over pages that do not repeat the names', async () => {
  for (const rowsOnPage of [1, 3, 5]) expect(await statementOf(sample.cells(), { rowsOnPage })).toEqual((await read(sample)).statement)
})

test('a day without a year is in the year before when its month comes after that of the bill', async () => {
  const december = moved(/^2026-01-(0\d)$/, '2025-12-$1')
  const days = ['2025-12-04', '2025-12-04', '2025-12-06', '2025-12-08', '2026-01-10']
  const reissued = await statementOf(december, { reissued: true })
  expect(reissued.rows.slice(0, 5).map(row => row.date)).toEqual(days)
  // bill-parser writes the year of the bill before the first day, and none before the second.
  const exported = csv.cells().map(row => row.map((cell, i) => cell.replace(/^2026-01-(\d\d)$/, (_, day) => `${i ? '' : '2026-'}${Number(day) < 10 ? '12' : '01'}${i ? '/' : '-'}${day}`)))
  const { statement } = await read(csv, exported)
  expect(shared(statement.rows)).toEqual(shared(reissued.rows).filter(row => row.card!.currency === 'CNY'))
})

test('the currency is the one in the title of the table', async () => {
  const dollars = (await read(sample)).statement.rows
  for (const [title, reissued, code] of [['(EUR)外币', false, 'EUR'], ['欧元账户', true, 'EUR'], ['(HKD)外币', false, 'HKD'], ['港币账户', true, 'HKD']] as const) {
    // A bill ordered again prints the sums below the title, without a currency of their own.
    const { rows } = await statementOf(reissued ? sample.cells() : moved('外币/USD', `外币/${code}`), { titles: { USD: title }, reissued })
    expect(rows.map(row => [row.card!.currency, row.cents, row.direction])).toEqual(dollars.map(row => [row.card!.currency === 'USD' ? code : 'CNY', row.cents, row.direction]))
  }
  // The sums of the monthly bill name the currency a second time.
  await expect(statementOf(sample.cells(), { titles: { USD: '(EUR)外币' } })).rejects.toThrow('合计和流水的币种对不上')
  await expect(statementOf(moved('外币/USD', '外币/KRW'), { titles: { USD: '(KRW)外币' } })).rejects.toThrow('暂不支持这种币种的账户')
  for (const title of ['外币', '外币账户', '(XXX)外币']) await expect(statementOf(sample.cells(), { titles: { USD: title } })).rejects.toThrow('币种无法识别')
})

test('the name of a payer is not kept, and that of a shop is', async () => {
  const { rows } = (await read(sample)).statement
  expect(JSON.stringify(rows)).not.toContain('测试甲')
  expect(rows.filter(row => row.type === '还款').map(row => [row.cents, row.role, row.counterparty])).toEqual([[50_000, 'card-repayment', ''], [30_000, 'card-repayment', '']])
  const refund = (await read(sample, moved('测试甲', '示例商店CHN'))).statement.rows.find(row => row.cents === 50_000)
  expect(refund).toMatchObject({ role: 'refund', counterparty: '示例商店CHN' })
})

test('a bill of two cards adds their sums, and a row without a card waits for an answer', async () => {
  const second = sample.cells().map(row => row.map(cell => cell.replace('9876', '5432').replace(/^2026-01-10$/, '2026-01-11')))
  const both = [...draw(sample.cells()), ...draw(second)]
  const [{ hash, statement }] = await unpack('a.pdf', pdf(both))
  expect(statement.rows).toHaveLength(26)
  expect(new Set(statement.rows.map(row => row.method))).toEqual(new Set(['9876', '5432', '']))
  expect(statement.rows.filter(row => !row.method).map(row => row.description)).toEqual(['存款利息', '存款利息'])
  expect((await unpack('a.pdf', pdf(both), undefined, { [hash]: '9876' }))[0].statement.rows.every(row => row.method)).toBe(true)
})
