import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import type { TransactionHiding } from '@ledger/shared'
import { HidingEffect } from './hide-transaction'

const text = (effect: Partial<TransactionHiding>, hidden = false) =>
  renderToStaticMarkup(<HidingEffect hidden={hidden} effect={{ along: 0, merchant: '示例商场', others: 0, automatic: false, ...effect }} />)

it('says that figures stay and offers the merchant unticked, with the number of rows', () => {
  const page = text({ others: 3, along: 1 })
  for (const part of ['这笔流水不再显示，余额和统计保持不变。', '1 笔退款或手续费会一起隐藏', '以后同一商户也自动隐藏', '另外 3 笔']) expect(page).toContain(part)
  expect(page).not.toContain('checked')
  expect(text({})).not.toMatch(/另外|手续费/)
  expect(text({ merchant: null })).not.toContain('checkbox')
})

it('offers to end the automatic hiding only when there is one', () => {
  expect(text({ automatic: true }, true)).toContain('不再自动隐藏「示例商场」的新流水')
  expect(text({}, true)).not.toContain('checkbox')
})
