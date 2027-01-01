import { unpack } from '../../archive'
import sample from './sample.test-helper'

test('keeps the name of a person out of a repayment', async () => {
  const text = JSON.stringify(await unpack(sample.file, sample.write(sample.cells())))
  expect(text).toContain('云闪付 银联入账')
  expect(text).not.toContain('测试甲')
})

test('a row of zero is counted and not booked', async () => {
  const [{ statement }] = await unpack(sample.file, sample.write(sample.cells()))
  expect([statement.parsed, statement.skipped]).toEqual([11, 1])
})
