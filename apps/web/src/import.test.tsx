import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import type { DailyImports } from '@ledger/shared'
import type { ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { batches, dailyImports, inbox, replacement, rows } from '../dev/fixtures'
import { AmountNotice } from './display'
import { ImportsPage } from './pages/import'
import { Inbox } from './pages/inbox'
import { ReplacementEffect } from './replace-format'
import { TransactionRow } from './transaction-row'

const render = (content: ReactNode, dailies: DailyImports = dailyImports) => {
  const client = new QueryClient()
  client.setQueryData(['imports', 1], batches)
  client.setQueryData(['imports', 'daily'], dailies)
  return renderToStaticMarkup(<QueryClientProvider client={client}>{content}</QueryClientProvider>)
}

it('lists all daily mails as one entry with their days beside the other imports', () => {
  const html = render(<ImportsPage />)
  expect(html).not.toContain('cmb-daily.eml')
  expect(html.match(/招行每日邮件/g)).toHaveLength(1)
  expect(html).toContain('共 28 封 · 最近 2026-12-21')
  expect(html).toContain('1 封未导入')
  expect(html).toContain('一笔都没有导入')
  expect(html).toContain('2026-12-19')
  for (const batch of batches) expect(html).toContain(batch.filename)
  expect(render(<ImportsPage />, { ...dailyImports, total: 0, failed: 0, batches: [] })).not.toContain('招行每日邮件')
})

it('shows the card and the way of payment at the row, and why the yuan amount is missing', () => {
  const row = render(<table><tbody><TransactionRow entry={rows.find(row => row.card)!} /></tbody></table>)
  expect(row).toContain('尾号 9999 · Apple Pay')
  expect(row).toContain('MYR 12.00')
  expect(row).toContain('人民币金额以月账单为准')
  expect(render(<AmountNotice values={[{ cents: 100, partial: true, reasons: ['foreign_unbilled'] }]} />)).toContain('外币交易的人民币金额以月账单为准')
})

it('marks the statements of a new bank, and says what another format already covered', () => {
  const html = render(<ImportsPage />).replace(/<[^>]*>/g, '')
  expect(html).toContain('中信银行信用卡 · 解析 31')
  expect(html.match(/还没用真账单核对过。/g)).toHaveLength(2)
  expect(html.match(/这种账单不印余额和合计/g)).toHaveLength(1)
  expect(html).toContain('有 6 笔所在的日子，另一种格式的账单已经记过，没有再记。')
  expect(html).toContain('其中 1 笔在账本里找不到同样的，请核对。')
  expect(html).toContain('有 2 笔可能和账本里的是同一笔')
})

it('offers a file in place of the other format, and names every payment and note that would go', () => {
  // Only for a file with rows that were left out.
  expect(render(<ImportsPage />).match(/改用这份账单/g)).toHaveLength(1)
  const html = render(<ReplacementEffect effect={replacement} />).replace(/<[^>]*>/g, '')
  expect(html).toContain('5 笔两份都有')
  expect(html).toContain('1 笔只有这份账单有')
  expect(html).toContain('2 笔这份账单没有，会从账本里去掉，你写过的内容也会一起删掉')
  expect(html).toContain('2026-12-09 · 示例书店 · ¥7.00 · 会丢失：分类、备注')
  expect(html).toContain('2026-12-11 · 示例药店 · ¥12.00另外有 1 笔隐藏的流水')
  const nothing = render(<ReplacementEffect effect={{ ...replacement, removed: [], hidden: 0, once: [], onceHidden: 0 }} />)
  expect(nothing).not.toMatch(/去掉|丢失|另一笔/)
})

it('names every answer 是另一笔 that the file shows to be one payment', () => {
  const show = (effect: object) => render(<ReplacementEffect effect={{ ...replacement, ...effect }} />).replace(/<[^>]*>/g, '')
  expect(show({})).toContain('下面 2 笔，你回答过「是另一笔」。这份账单印了卡号，能看出账本里其实把同一笔记了两次。改用后这个回答不再算数，每笔只记一次：')
  expect(show({})).toContain('2026-12-05 · 示例面馆 · ¥30.00 · 尾号 54322026-12-08 · 示例超市 · ¥128.50 · 尾号 5432 · 会丢失：备注另外有 1 笔隐藏的流水，你也回答过')
  const sameCard = show({ once: [{ ...replacement.once[0], card: null }], onceHidden: 0 })
  expect(sameCard).toContain('示例面馆 · ¥30.00')
  expect(sameCard).not.toMatch(/卡号|尾号|隐藏的流水，你也/)
})

it('says what is wrong with the sums of a mail, which prints no number of rows', () => {
  const note = (coverageNote: string) => {
    const client = new QueryClient()
    const [batch] = batches
    client.setQueryData(['imports', 1], [{ ...batch, coverage: [{ ...batch.coverage[0], headerTotal: null, coverageNote }] }])
    return renderToStaticMarkup(<QueryClientProvider client={client}><ImportsPage /></QueryClientProvider>).replace(/<[^>]*>/g, '')
  }
  // The words of cmb-credit-mail/stored.ts.
  for (const [text, shown] of [['CNY details or balance disagree with printed account summary. 1 unreadable CMB detail rows', '和账单上的合计对不上'],
    ['1 unreadable CMB detail rows', '有几笔明细读不出来'], ['CMB summary-only mail', '只有合计，没有明细'], ['CMB account summary not printed', '没有读到账单上的合计'],
    ['Unreadable CMB account summary', '没有读到账单上的合计']]) {
    expect(note(text)).toContain(shown)
    expect(note(text)).not.toContain('账单标注')
  }
  expect(render(<ImportsPage />).replace(/<[^>]*>/g, '')).toContain('账单标注 58 条，实际读取 56 条。')
})

it('says whose file it is, and which account of two a row belongs to', () => {
  const html = render(<ImportsPage />)
  expect(html.replace(/<[^>]*>/g, '')).toContain('支付宝 小林 · 解析 21')
  expect(html).toContain('支付宝（还不知道是谁的） · 解析 22')
  expect(html).toContain('等待确认是谁的')
  const table = render(<table><tbody>{rows.map(row => <TransactionRow key={row.id} entry={row} />)}</tbody></table>)
  const text = table.replace(/<[^>]*>/g, '|')
  expect(text).toMatch(/余额宝\|* \|*我\|/)
  // A transfer between the two names both, although their accounts have one name.
  expect(table.replace(/<[^>]*>/g, '')).toContain('余额宝 我 → 余额宝 小林')
  expect(table).toContain('由别人付款，付款人的账单里还没有这笔')
})

it('says that a file without a card number waits, and asks for four digits', () => {
  expect(render(<ImportsPage />).replace(/<[^>]*>/g, '')).toContain('等待确认是哪张卡')
  expect(render(<ImportsPage />)).toContain('在这之前一笔都不计入账本')
  const client = new QueryClient()
  client.setQueryData(['inbox'], inbox)
  const html = renderToStaticMarkup(<QueryClientProvider client={client}><Inbox /></QueryClientProvider>)
  expect(html).toContain('账单是哪张卡的')
  expect(html).toMatch(/卡号后四位<input[^>]*maxLength="4"/i)
})
