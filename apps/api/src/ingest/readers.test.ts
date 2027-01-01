import iconv from 'iconv-lite'
import { utils, write, type BookType, type WorkSheet } from 'xlsx'
import { unpack } from './archive'
import { wechatHeader, row, xlsx, zip } from './fixtures.test-helper'
import { readCsv, readXls, readXlsx } from './readers'

const book = (bookType: BookType, ...sheets: (WorkSheet | (string | number | Date | null)[][])[]) => {
  const book = utils.book_new()
  sheets.forEach((sheet, i) => utils.book_append_sheet(book, Array.isArray(sheet) ? utils.aoa_to_sheet(sheet, { UTC: true }) : sheet, `示例${i}`))
  return write(book, { type: 'buffer', bookType }) as Buffer
}
const fails = (bytes: Buffer, name = 'a.xls') => unpack(name, bytes).then(() => '', (error: Error) => error.message)

test('reads an old workbook', async () => {
  const bytes = book('biff8', [['日期', '金额', '', '编号'], [' 2026-01-02 ', 1234.5, null, '0012'], [], ['x', -0.1, 12, 0]])
  expect(bytes.subarray(0, 4).toString('hex')).toBe('d0cf11e0')
  expect(await readXls(bytes)).toEqual([['日期', '金额', '', '编号'], ['2026-01-02', '1234.5', '', '0012'], [], ['x', '-0.1', '12', '0']])
})

test('reads the Chinese text of a workbook from before Unicode', async () => {
  const bytes = book('biff5', [['AAAA', 'x'], ['BBBBBBBB', 1.5]])
  const replace = (from: Buffer, to: Buffer) => {
    const at = bytes.indexOf(from)
    expect(at).toBeGreaterThan(0)
    to.copy(bytes, at)
  }
  replace(Buffer.from('AAAA'), iconv.encode('日期', 'gbk'))
  replace(Buffer.from('BBBBBBBB'), iconv.encode('示例商户', 'gbk'))
  // The record that names the code page: 936 instead of what was written.
  const at = bytes.indexOf(Buffer.from([0x42, 0, 2, 0]))
  bytes.writeUInt16LE(936, at + 4)
  expect(await readXls(bytes)).toEqual([['日期', 'x'], ['示例商户', '1.5']])
})

test('writes the days of an old workbook as text, whatever the time zone', async () => {
  const sheet = utils.aoa_to_sheet([['a']])
  sheet.A1 = { t: 'n', v: 46054, z: 'yyyy/m/d' }
  sheet.B1 = { t: 'n', v: 46054.75, z: 'm/d/yy h:mm' }
  sheet.C1 = { t: 'n', v: 46054, z: '0.00' }
  sheet['!ref'] = 'A1:C1'
  expect(await readXls(book('biff8', sheet))).toEqual([['2026-02-01 00:00:00', '2026-02-01 18:00:00', '46054']])
})

test('leaves out empty sheets, and refuses two with content', async () => {
  expect(await readXls(book('biff8', [], [['a']], [['']]))).toEqual([['a']])
  await expect(readXls(book('biff8', [['a']], [['b']]))).rejects.toThrow('Expected one worksheet')
})

test('a number that Excel has cut is not read as a card number', async () => {
  await expect(readXls(book('biff8', [[6225000011112222]]))).rejects.toThrow('被截断')
})

test('reads a text with the ending of a workbook, in both encodings and with both separators', async () => {
  for (const encoding of ['utf8', 'gb18030']) for (const separator of ['\t', ',']) {
    const text = [['交易日期', '摘要', '金额'], ['2026-01-02', '示例,商户'.replace(',', separator === ',' ? '' : ','), '1.00']].map(cells => cells.join(separator)).join('\r\n')
    expect(await readXls(iconv.encode(text, encoding))).toEqual([['交易日期', '摘要', '金额'], ['2026-01-02', separator === ',' ? '示例商户' : '示例,商户', '1.00']])
  }
})

test('says what is wrong with other files of this ending', async () => {
  expect(await fails(Buffer.from('<html><table><tr><td>a</td></tr></table></html>'))).toMatch('其实是网页')
  expect(await fails(Buffer.from('\uFEFF  <table></table>'))).toMatch('其实是网页')
  const whole = book('biff8', [['a', 'b']])
  for (const bytes of [whole.subarray(0, 600), Buffer.concat([whole.subarray(0, 8), Buffer.alloc(4000, 7)])]) expect(await fails(bytes)).toMatch(/损坏|Expected one worksheet|Unrecognized/)
  expect(await fails(Buffer.from([0, 1, 2, 3]))).toBe('Invalid CSV encoding')
})

test('keeps the limits for the new ending', async () => {
  const rows = Array.from({ length: 20_300 }, () => ['a'])
  expect(await fails(book('biff8', rows))).toBe('Statement row limit exceeded')
  const nested = await zip([{ name: 'b.csv', bytes: Buffer.from('a') }])
  expect(await fails(nested)).toMatch('Unsupported archive entry')
  expect(await fails(Buffer.alloc(8 * 1024 * 1024 + 1, 65))).toBe('Upload size limit exceeded')
})

test('a new workbook under the old ending is checked and read like one', async () => {
  const bytes = await xlsx([row()])
  expect((await unpack('a.xls', bytes))[0].statement).toEqual((await unpack('a.xlsx', bytes))[0].statement)
  expect((await unpack('b.zip', await zip([{ name: 'a.xls', bytes }])))[0].statement.parsed).toBe(1)
})

test('every reader gives rows without holes', async () => {
  for (const rows of [await readXlsx(await xlsx([row()])), readCsv(Buffer.from('a,,b\n,,c')), await readXls(book('biff8', [['a', null, 'b'], [null, null, 'c']]))]) {
    for (const cells of rows) expect(Object.keys(cells)).toHaveLength(cells.length)
  }
  expect((await readXlsx(await xlsx([row()])))[2]).toEqual(wechatHeader)
})
