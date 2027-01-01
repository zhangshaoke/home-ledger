import { utils, write } from 'xlsx'
import { unpack } from '../archive'
import { alipayHeader, csv, row, xlsx } from '../fixtures.test-helper'
import { cgbPdf } from '../parsers/cgb-debit.test-helper'
import { joinTouching } from '../parsers/pdf'
import { builtUnpack } from '../unpack.test-helper'
import { bookedKind } from './booking'
import { bankOf, dailyPrefix, oneBill, sourceName } from './index'

const built = builtUnpack()
afterAll(() => built.close())

test('looking at a page does not change it', () => {
  const items = Object.freeze([{ text: '乙', x: 20, y: 10, width: 10 }, { text: '甲', x: 10, y: 10, width: 10 }, { text: '丙', x: 10, y: 30, width: 10 }])
  expect(joinTouching(items as never).map(item => item.text)).toEqual(['丙', '甲乙'])
})

test('a CGB statement gives the same rows in whatever order a page stores its text', async () => {
  const rows = [
    { time: '2026-01-05 09:08:07', cents: -12_345, summary: '消费', party: '示例商户 EXAMPLE SHOP NAME', account: '1234567890128888' },
    { time: '2026-01-06 10:00:00', cents: 500_000, summary: '汇入汇款', party: '示例公司', note: '示例附言很长需要换行才能写完' },
    { time: '2026-01-07 10:00:00', cents: -800, summary: '转账支出', party: '测试乙' },
  ]
  const read = async (backwards: boolean) => (await built.unpack('a.pdf', cgbPdf(rows, { period: ['2026-01-01', '2026-01-31'], perPage: 2, backwards })))[0].statement
  const plain = await read(false)
  expect(plain.rows).toHaveLength(3)
  expect(await read(true)).toEqual(plain)
})

test('Alipay is read from its CSV only, and its web export is refused with advice', async () => {
  const alipay = ['2026-01-23 19:30:00', '日用百货', '示例商户', '', '说明', '支出', '12.34', '余额', '交易成功', '12345_R99', '', '']
  const [{ statement }] = await unpack('a.csv', csv([alipay.map((cell, i) => i === 8 ? '退款成功' : cell)], { alipay: true }))
  expect(statement).toMatchObject({ source: 'alipay', rows: [{ originalId: '12345' }] })
  await expect(unpack('a.csv', Buffer.from('交易号,交易创建时间\n1,2\n'))).rejects.toThrow('网页账单暂不支持')
  const book = utils.book_new(utils.aoa_to_sheet([alipayHeader, alipay]))
  await expect(unpack('a.xlsx', write(book, { type: 'buffer', bookType: 'xlsx' }) as Buffer)).rejects.toThrow('Unrecognized WeChat or Alipay statement header')
  expect((await unpack('a.xlsx', await xlsx([row()])))[0].statement.source).toBe('wechat')
})

test('a booked row of an older importer is known by its words, and one of another format by its category', () => {
  const kind = (description: string, category: string | null, booked = 'transfer') =>
    bookedKind({ source: 'cmb_debit', kind: booked, category, description, counterparty: '测试甲', out: true })
  // The owner said that this payment to a person is a transfer. It is still no move between two accounts of the same holder.
  expect(kind('转账汇款', '转账汇款')).toBe('person')
  expect(kind('一网通支付', null, 'expense')).toBe('quick')
  // Another format can print more words.
  expect(kind('转账汇款 示例附言', '转账汇款')).toBe('self')
  expect(kind('转账汇款 示例附言', '转账汇款', 'expense')).toBe('person')
  expect(kind('示例', null, 'expense')).toBe('other')
})

test('the names of the older sources stay', () => {
  expect(['wechat', 'alipay', 'cmb_credit', 'cmb_debit', 'cgb_debit', 'manual'].map(sourceName)).toEqual(['微信', '支付宝', '招行信用卡', '招行储蓄卡', '广发储蓄卡', undefined])
  expect(['wechat', 'alipay', 'manual'].map(bankOf)).toEqual([undefined, undefined, undefined])
  expect([oneBill, dailyPrefix]).toEqual([{ bank: '招商银行', source: 'cmb_credit' }, 'cmb_daily:'])
})
