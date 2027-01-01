import { twoFormats } from '../abc-debit-pdf/two-formats.test-helper'
import csv from '../boc-debit-csv/sample.test-helper'
import type { Sample } from '../sample.test-helper'
import sample, { draw, wide } from './sample.test-helper'

jest.setTimeout(60_000)
const { unpack, read, rowsOf, books } = twoFormats(sample, csv, '9876', { early: '2026-01-09', late: '2026-01-21' })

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

const inCurrency = ({ cells }: typeof sample | typeof csv, name: string, from?: string, to?: string) => cells(from, to).map(row => row.map(cell => cell === '人民币' ? name : cell))

test('a currency other than yuan is the one that is printed, in both formats', async () => {
  const yuan = (await read(sample)).statement
  const ids = new Set(yuan.rows.map(row => row.providerId))
  for (const [name, code] of [['美元', 'USD'], ['港币', 'HKD'], ['欧元', 'EUR']]) {
    const [printed, exported] = [(await read(sample, inCurrency(sample, name))).statement, (await read(csv, inCurrency(csv, name))).statement]
    for (const { rows, balances, foreignBalances } of [printed, exported]) {
      expect(new Set(rows.map(row => row.card?.currency))).toEqual(new Set([code]))
      expect([balances, foreignBalances?.map(item => [item.currency, item.last4])]).toEqual([undefined, [[code, '9876']]])
      expect(rows.some(row => ids.has(row.providerId))).toBe(false)
    }
    expect(exported.rows.map(row => row.providerId)).toEqual(printed.rows.map(row => row.providerId))
    expect(printed.foreignBalances![0].closing).toEqual(yuan.balances!.closing)
  }
  await expect(read(sample, inCurrency(sample, '韩元'))).rejects.toThrow('暂不支持这种币种的账户')
  await expect(read(csv, inCurrency(csv, '韩元'))).rejects.toThrow('暂不支持这种币种的账户')
})

test('the same month of an account in Hong Kong dollars is in the books once in both formats, beside the one in yuan', async () => {
  const other = ({ write, ...rest }: typeof sample | typeof csv) => ({ ...rest, write, cells: (from?: string, to?: string) => inCurrency({ cells: rest.cells } as typeof csv, '港币', from, to) })
  const [pdf, table] = [other(sample), other(csv)]
  const [hkd, yuan] = [await books([pdf]), await books([sample])]
  expect(hkd.moved).toHaveLength(yuan.moved.length)
  expect(hkd.moved.every(row => row.includes(':9876:HKD'))).toBe(true)
  for (const files of [[pdf, table], [table, pdf], [table]]) expect((await books(...files.map(file => [file] as [Sample]))).moved).toEqual(hkd.moved)
  expect((await books([sample], [table], [csv], [pdf])).moved).toEqual([...hkd.moved, ...yuan.moved].sort())
})

test('an exchange is a transfer, never income or spending', async () => {
  for (const word of ['个人购汇', '个人结汇', '结售汇']) for (const format of [sample, csv]) {
    // The transfer prints another card, which is not the other side of an exchange.
    const cells = format.cells().map(row => row.map(cell => cell === '转账支出' || cell === '结息' ? word : cell))
    expect((await read(format, cells)).statement.rows.filter(row => row.type === word).map(row => [row.role, row.peer])).toEqual([['own-transfer', undefined], ['own-transfer', undefined]])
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
