import { expect, it } from 'vitest'
import { overview } from '../dev/fixtures'
import { bridgeLines } from './pages/overview'

const amount = (cents: number) => ({ cents, partial: false, reasons: [] })
const { bridge } = overview.netWorth
const names = (change: Partial<typeof bridge>) => bridgeLines({ ...bridge, ...change }).map(({ name }) => name)

it('names what moved net worth, and says unexplained only for what has no name', () => {
  const named = [{ key: 'timing' as const, value: amount(-500) }, { key: 'open' as const, value: amount(1) }]
  expect(names({ named })).toEqual(['期初净资产', '收入', '支出', '投资收益', '其他调整', '未记录账户往来', '跨期入账', '未平', '期末净资产'])
  expect(names({ named, unexplained: { cents: null, partial: true, reasons: ['foreign_liability'] } })).toContain('未解释差额')
  expect(names({ unexplained: amount(300) }).slice(-2)).toEqual(['未解释差额', '期末净资产'])
})
