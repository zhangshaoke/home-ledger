import { Uint8ArrayWriter, Uint8ArrayReader, ZipWriter } from '@zip.js/zip.js'
import { unpack } from './archive'
import { cents } from './parser'
import { csv, row, xlsx, zip } from './fixtures.test-helper'

const parse = async (bytes: Buffer, format: 'csv' | 'xlsx') => (await unpack(`file.${format}`, bytes))[0].statement
const alipay = ['2026-01-23 19:30:00', '日用百货', '合成商品𠀀', '', '测试说明', '支出', '12.34', '余额', '交易成功', '12345', '', '']

it.each(['utf8', 'gb18030', 'gbk'])('parses Alipay %s and locates columns after preamble', async encoding => {
  const values = encoding === 'gbk' ? alipay.map(value => value.replace('𠀀', '')) : alipay
  const statement = await parse(csv([values], { alipay: true, encoding, wrap: true }), 'csv')
  expect(statement).toMatchObject({ source: 'alipay', parsed: 1, skipped: 0, rejected: 0, coverageNote: null })
  expect(statement.rows[0]).toMatchObject({ cents: 1234, providerId: '12345', counterparty: values[2] })
})

it('compares exact coverage including invalid and explicit unpaid rows', async () => {
  const data = csv([row(), row({ amount: '1.234' }), row({ status: '未支付', id: 'unpaid' })], { count: 5 })
  const statement = await parse(data, 'csv')
  expect(statement).toMatchObject({ parsed: 1, skipped: 1, rejected: 1, coverageNote: 'Header states 5 rows, found 3' })
  expect(cents('90071992547409.91')).toBe(Number.MAX_SAFE_INTEGER)
  expect(() => cents('90071992547409.92')).toThrow('safe integer')
})

it('parses WeChat XLSX as a standalone file and inside a ZIP', async () => {
  const sheet = await xlsx([row({ id: '98765432109876543210987' })])
  const plain = await unpack('statement.xlsx', sheet)
  const packed = await unpack('statement.zip', await zip([{ name: 'sheet.xlsx', bytes: sheet }]))
  expect(plain).toEqual(packed)
  expect(plain[0].statement.rows[0].providerId).toBe('98765432109876543210987')
})

it('rejects compressed and expanded size, nested and mislabelled archives', async () => {
  await expect(unpack('big.csv', Buffer.alloc(8 * 1024 * 1024 + 1))).rejects.toThrow('Upload size')
  const big = await zip([{ name: 'big.csv', bytes: Buffer.alloc(33 * 1024 * 1024, 65) }])
  await expect(unpack('big.zip', big)).rejects.toThrow('expanded size')
  const nested = await zip([{ name: 'inside.zip', bytes: big }])
  await expect(unpack('nested.zip', nested)).rejects.toThrow('nested archive')
  await expect(unpack('fake.csv', big)).rejects.toThrow('nested archive')
  await expect(unpack('fake.xlsx', await zip([{ name: 'data.csv', bytes: csv([row()]) }]))).rejects.toThrow('Unsupported archive')
  await expect(unpack('fake.zip', csv([row()]))).rejects.toThrow('does not match ZIP')
})

it('rejects archive links and entry count overflow', async () => {
  const writer = new ZipWriter(new Uint8ArrayWriter())
  await writer.add('link.csv', new Uint8ArrayReader(csv([row()])), { unixMode: 0o120777 })
  await expect(unpack('links.zip', Buffer.from(await writer.close()))).rejects.toThrow('link')
  const many = await zip(Array.from({ length: 129 }, (_, index) => ({ name: `${index}.csv`, bytes: csv([]) })))
  await expect(unpack('many.zip', many)).rejects.toThrow('entry limit')
})

it('asks for the App export when the header identifies Alipay web', async () => {
  await expect(parse(Buffer.from('导出\n交易号,商家订单号,交易创建时间,付款时间,服务费（元）'), 'csv'))
    .rejects.toThrow('支付宝 App')
})

it('reads a blank merged XLSX cell', async () => {
  const { Workbook } = jest.requireActual<typeof import('exceljs')>('exceljs')
  const book = new Workbook()
  const sheet = book.addWorksheet('合成账单')
  const { wechatHeader } = jest.requireActual<typeof import('./fixtures.test-helper')>('./fixtures.test-helper')
  sheet.mergeCells('A1:B1')
  sheet.addRow(wechatHeader)
  sheet.addRow(row())
  const statement = await parse(Buffer.from(await book.xlsx.writeBuffer()), 'xlsx')
  expect(statement.parsed).toBe(1)
})

it('classifies a supplied-password integrity error on an encrypted entry as retryable', async () => {
  const lib = jest.requireActual<typeof import('@zip.js/zip.js')>('@zip.js/zip.js')
  const bytes = await zip([{ name: 'ledger.csv', bytes: csv([row()]) }], 'synthetic-correct', true)
  const getEntries = lib.ZipReader.prototype.getEntriesGenerator
  const stub = jest.spyOn(lib.ZipReader.prototype, 'getEntriesGenerator').mockImplementation(async function* (this: InstanceType<typeof lib.ZipReader>) {
    for await (const entry of getEntries.call(this)) {
      if (!entry.directory) {
        const decode = entry.getData.bind(entry)
        entry.getData = (writer, options) => {
          if (options?.password === 'synthetic-wrong') return Promise.reject(new Error('Invalid signature'))
          return decode(writer, options)
        }
      }
      yield entry
    }
    return true
  })
  try {
    await expect(unpack('encrypted.zip', bytes, 'synthetic-wrong')).rejects.toHaveProperty('constructor.name', 'PasswordRequired')
    await expect(unpack('encrypted.zip', bytes, 'synthetic-correct')).resolves.toHaveLength(1)
  } finally {
    stub.mockRestore()
  }
})
