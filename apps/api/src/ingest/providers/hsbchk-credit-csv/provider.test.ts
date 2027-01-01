import { read } from '../engine'
import provider from './provider'
import sample from './sample.test-helper'

test('a payment with the name of a shop is no repayment', () => {
  const rolesOf = (shop: string) => read(provider, { kind: 'table', rows: sample.cells().map(row => /^PAYMENT\b/.test(row[2]) ? row.map((cell, i) => i === 6 ? shop : cell) : row) }, '5500').rows
    .filter(row => row.type.startsWith('PAYMENT')).map(row => row.role)
  expect(rolesOf('')).toEqual(['other-repayment', 'other-repayment'])
  expect(rolesOf('EXAMPLE SHOP')).toEqual(['unknown', 'unknown'])
})
