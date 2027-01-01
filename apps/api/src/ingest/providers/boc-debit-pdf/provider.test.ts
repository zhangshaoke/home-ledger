import { twoFormats } from '../abc-debit-pdf/two-formats.test-helper'
import csvProvider from '../boc-debit-csv/provider'
import csv from '../boc-debit-csv/sample.test-helper'
import sample, { draw, wide } from './sample.test-helper'

jest.setTimeout(60_000)
const { unpack, read, rowsOf } = twoFormats(sample, csv, '9876', { early: '2026-01-09', late: '2026-01-21' })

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

test('a protected file opens with its password', async () => {
  const bytes = wide(draw(sample.cells()), { scheme: 'aes-128', user: 'synthetic-secret' })
  await expect(unpack('a.pdf', bytes)).rejects.toThrow()
  await expect(unpack('a.pdf', bytes, 'wrong')).rejects.toThrow()
  expect((await unpack('a.pdf', bytes, 'synthetic-secret'))[0].statement).toEqual((await read(sample)).statement)
})

test('a currency other than yuan is the one that is printed, and refused', async () => {
  const inCurrency = (name: string) => csv.cells().map(row => row.map(cell => cell === '人民币' ? name : cell))
  for (const [name, code] of [['美元', 'USD'], ['港币', 'HKD'], ['欧元', 'EUR']]) {
    expect(new Set(csvProvider.parse({ kind: 'table', rows: inCurrency(name) }).rows.map(row => row.currency))).toEqual(new Set([code]))
    await expect(read(csv, inCurrency(name))).rejects.toThrow('暂不支持这种币种的账户')
    await expect(read(sample, sample.cells().map(row => row.map(cell => cell === '人民币' ? name : cell)))).rejects.toThrow('暂不支持这种币种的账户')
  }
})

test('every page has to fit to its own head', async () => {
  const changed = (from: RegExp, to: string, only: number) => unpack('a.pdf', wide(draw(sample.cells(), {
    change: (head, page) => page === only ? head.map(row => row.map(cell => cell.replace(from, to))) : head,
  })))
  await expect(changed(/^借记卡号.+/, '借记卡号： 9000******1111', 1)).rejects.toThrow('各页的卡号或日期不一样')
  await expect(changed(/^至 .+/, '至 2026-01-30', 1)).rejects.toThrow('各页的卡号或日期不一样')
  await expect(changed(/^贷方发生数.+/, '贷方发生数： 1.00', 1)).rejects.toThrow()
  await expect(changed(/^全部$/, '收入', 1)).rejects.toThrow('只有收入或支出')
  await expect(changed(/^页数:$/, '示例:', 0)).rejects.toThrow('第 1 页没有印页数')
  await expect(changed(/^2$/, '1', 1)).rejects.toThrow('页码不连续')
})

test('another list of the same bank is not taken for this one', async () => {
  await expect(unpack('a.pdf', wide(draw(sample.cells(), { title: '中国银行理财产品明细清单' })))).rejects.toThrow('暂不支持这种 PDF')
})
