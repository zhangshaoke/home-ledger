import { describe, expect, it } from 'vitest'
import { formatMoney } from '@ledger/shared'

describe('formatMoney', () => {
  it('preserves cents and the sign', () => {
    expect(formatMoney(-10010)).toBe('−¥100.10')
    expect(formatMoney(1)).toBe('¥0.01')
    expect(formatMoney(0)).toBe('¥0.00')
  })
  it('formats safe integer limits exactly and retains the stated currency', () => {
    expect(formatMoney(Number.MAX_SAFE_INTEGER)).toBe('¥90,071,992,547,409.91')
    expect(formatMoney(12345, 'USD')).toBe('USD 123.45')
    expect(() => formatMoney(1.001)).toThrow(RangeError)
  })
})

it('formats explicit positive income and refunds without changing zero or negative values', () => {
  expect(formatMoney(1234, 'CNY', true)).toBe('+¥12.34')
  expect(formatMoney(0, 'CNY', true)).toBe('¥0.00')
  expect(formatMoney(-1, 'CNY', true)).toBe('−¥0.01')
})
