import { describe, expect, test } from 'vitest'
import { money, percent } from './display'
import { cents } from './forms'

describe('display and input precision', () => {
  test('leaves missing money and ratios unknown and keeps the original currency', () => {
    expect(money(null)).toBe('待补充')
    expect(percent(null)).toBe('待补充')
    expect(money(0)).toBe('¥0.00')
    expect(money(-1028600)).toBe('−¥10,286.00')
    expect(money(2000, 'USD')).toBe('USD 20.00')
  })
  test('parses large amounts and rejects invalid, excessive, or unsafe precision', () => {
    expect(cents('12345678.99')).toBe(1234567899)
    expect(cents('-12.34', true)).toBe(-1234)
    expect(cents('-0.00', true)).toBe(0)
    for (const input of ['1.001', '1e3', '-2', '90071992547409.92']) expect(() => cents(input)).toThrow()
  })
})
