import { utils, write } from 'xlsx'
import { unpack } from '../../archive'
import sample from './sample.test-helper'

const read = async (name: string, bytes: Buffer) => (await unpack(name, bytes))[0].statement
const whole = sample.cells()

test('a row without the empty cells at its end is the same', async () => {
  const short = whole.map(row => !row.some(Boolean) ? [] : row.slice(0, row.length - [...row].reverse().findIndex(Boolean)))
  expect(await read(sample.file, sample.write(short))).toEqual(await read(sample.file, sample.write(whole)))
})

test('reads the same rows from an old workbook', async () => {
  const book = utils.book_new()
  utils.book_append_sheet(book, utils.aoa_to_sheet(whole), 'Sheet1')
  expect(await read('兴业银行交易明细.xls', write(book, { type: 'buffer', bookType: 'biff8' }) as Buffer)).toEqual(await read(sample.file, sample.write(whole)))
})

test('keeps the name of the owner out, and knows a transfer to another account of the owner', async () => {
  const { rows } = await read(sample.file, sample.write(whole))
  expect(JSON.stringify(rows)).not.toContain('测试甲')
  expect(rows.filter(row => row.role === 'own-transfer').map(row => [row.type, row.counterparty, row.peer])).toEqual([['转账转出', '本人', '3333'], ['购汇', '本人', undefined]])
})

test('a payment that is taken back gives the money back', async () => {
  const { rows } = await read(sample.file, sample.write(whole))
  const [sent, back] = rows.filter(row => row.cents === 30_000)
  expect([sent.direction, back.direction, back.role, back.balance]).toEqual(['支出', '收入', 'refund', sent.balance! + 30_000])
  expect([sent.private, back.private]).toEqual([true, false])
  expect(JSON.stringify(back)).not.toContain('测试乙')
})

test('a file without an account number, period or day of the download is read', async () => {
  const { rows, provider } = await read(sample.file, sample.write(whole.filter(row => !/^(?:账户账号|..日期)$/.test(row[0]))))
  expect(rows.length).toBe(18)
  expect(rows[0].method).toBe('')
  expect(provider!.spans).toMatchObject([{ from: '2026-01-02', to: '2026-01-28' }])
})

test('without the name of the owner, a row without a partner is not one of the owner', async () => {
  const { rows } = await read(sample.file, sample.write(whole.filter(row => row[0] !== '账户户名')))
  expect(rows.find(row => row.type === '理财申购')!.counterparty).toBe('')
  expect(rows.some(row => row.counterparty === '本人')).toBe(false)
})

test('the whole printed period is complete, because the file was made later', async () => {
  const { provider } = await read(sample.file, sample.write(whole))
  expect(provider!.spans).toMatchObject([{ wholeFrom: '2026-01-01', wholeTo: '2026-01-31' }])
})
