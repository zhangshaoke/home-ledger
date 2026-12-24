import { unpack } from '../archive'
import { cardRow, mail, section, summary } from './cmb-credit.test-helper'

it('reads the two billing currencies and reconciles the printed balances', async () => {
  const body = summary(['85.00', '50.00', '40.00', '100.00', '25.00', '0.00']) +
    summary(['14.03', '0.00', '0.00', '14.03', '0.00', '0.00'], '$') +
    section([
      cardRow({ original: 'USD 14.03', country: 'US' }), cardRow({ date: '', posted: '0103', name: '网上还款', amount: '¥ - 40.00' }),
      cardRow({ name: '退款-示例商户', amount: '¥-25.00' }),
    ]) + section([cardRow({ amount: '$14.03' })], 'USD')
  const [{ statement }] = await unpack('synthetic.eml', mail(body, undefined, true))
  expect(statement).toMatchObject({ parsed: 4, rejected: 0, coverageNote: null })
  expect(statement.rows.map(row => [row.date, row.type, row.card?.currency, row.cents])).toEqual([
    ['2026-01-23', 'purchase', 'CNY', 10000], ['2026-01-03', 'repayment', 'CNY', 4000],
    ['2026-01-23', 'refund', 'CNY', 2500], ['2026-01-23', 'purchase', 'USD', 1403],
  ])
  expect(statement.rows[0].card).toMatchObject({ originalCurrency: 'USD', originalCents: 1403 })
})

it('uses the legacy image columns and billing cycle and reports disagreeing amounts', async () => {
  const body = summary(['101.00', '0.00', '0.00', '101.00', '0.00', '0.00']) +
    section([cardRow({ date: '1231', posted: '0101', original: '73.01', country: 'HK' })], 'CNY', true)
  const [{ statement }] = await unpack('synthetic.eml', mail(body, '2025/12/05 - 2026/01/04', true))
  expect(statement.rows[0]).toMatchObject({ date: '2025-12-31', card: { postedAt: '2026-01-01', originalCents: 7301 } })
  expect(statement.rows[0].card?.originalCurrency).toBeUndefined()
  expect(statement.coverageNote).toContain('disagree')
})

it('records a summary-only mail and rejects unrecognized detail visibly', async () => {
  const [{ statement }] = await unpack('no-details.eml', mail('<p>本期应还款</p>', '信用卡账单'))
  expect(statement).toMatchObject({ parsed: 0, rejected: 0, coverageNote: 'CMB summary-only mail' })
  const [bad] = await unpack('bad.eml', mail(section([cardRow({ amount: '¥11.234' })])))
  expect(bad.statement).toMatchObject({ parsed: 0, rejected: 1 })
})
