// Written for version 1.0 of this ledger.
import { IntakeError, type Statement } from '../../parser'
import { debitStatement, isAmount, realDate, signedCents } from '../../parsers/debit'
import { cell, compact, joinTouching, labelled, type Item } from '../../parsers/pdf'
import type { StoredProvider } from '../stored'

const headerLabels = ['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息']
const headerEnglish = /^(?:(?:Transaction|Amount|Date|Currency|Balance|Type|Counter|Party|CounterParty)\s*)+$/i
const datePattern = /^\d{4}-\d{2}-\d{2}$/
const again = '整个文件未导入。请从招商银行 App 重新导出流水。'
const unreadable = `招行流水的版式无法完整识别，${again}`

type Line = { date: string; cells: string[] }

function tableLines(pages: Item[][]) {
  const lines: Line[] = []
  for (const [index, items] of pages.entries()) {
    const label = items.find(item => compact(item.text) === headerLabels[0])
    // Header cells are centred vertically, so their first lines need not share a baseline.
    const found = headerLabels.map(name =>
      label && items.find(item => compact(item.text) === name && Math.abs(item.y - label.y) <= 20))
    if (label ? found.includes(undefined) : index === 0) throw new IntakeError(unreadable)
    const columns = found.map(item => item?.x)
    const headerBottom = label ? Math.min(...found.map(item => item!.y)) : 0
    const notes = items.find(item => compact(item.text).startsWith('温馨提示'))
    const body = items.filter(item => (!label || item.y < headerBottom - 3) && (!notes || item.y > notes.y + 3))
    const column = (item: Item) => columns.reduce<number>((found, left, i) => item.x + item.width / 2 >= left! - 4 ? i : found, -1)
    const anchors = label ? body.filter(item => datePattern.test(item.text) && column(item) === 0).sort((a, b) => b.y - a.y) : []
    const rows = anchors.map(() => [[], [], [], [], [], []] as Item[][])
    for (const item of body) {
      let nearest = -1
      for (const [i, anchor] of anchors.entries()) {
        if (nearest < 0 || Math.abs(item.y - anchor.y) < Math.abs(item.y - anchors[nearest].y)) nearest = i
      }
      const inside = nearest >= 0 && Math.abs(item.y - anchors[nearest].y) <= 16
      const heading = headerEnglish.test(item.text) && (!anchors.length || item.y > anchors[0].y)
      const place = inside && !heading ? column(item) : -1
      if (place >= 0) rows[nearest][place].push(item)
      // Anything that looks like part of a row must belong to one, or a row could be lost unnoticed.
      else if (isAmount(item.text) || datePattern.test(item.text)) throw new IntakeError(unreadable)
    }
    for (const row of rows) {
      const cells = row.map(cell)
      lines.push({ date: cells[0], cells })
    }
    // Nothing after the notes belongs to the table.
    if (notes) break
  }
  return lines
}

const signed = (text: string) => {
  if (!isAmount(text)) throw new IntakeError(unreadable)
  return signedCents(text)
}

const isCmbDebit = (first: Item[]) => joinTouching(first).some(item => compact(item.text) === '招商银行交易流水')

function read(raw: Item[][]): Statement {
  const pages = raw.map(joinTouching)
  const first = pages[0]
  const headerY = first.find(item => compact(item.text) === headerLabels[0])?.y ?? 0
  const top = first.filter(item => item.y > headerY + 3)
  const period = top.map(item => /^(\d{4}-\d{2}-\d{2})\s*--\s*(\d{4}-\d{2}-\d{2})$/.exec(item.text)).find(Boolean)
  const last4 = labelled(top, /账号[：:]\d*\*+(\d{4})/)
  const holder = labelled(top, /户名[：:](.+?)(?:账号|账户类型|开户行|$)/)?.normalize('NFKC')
  if (!period || !realDate(period[1]) || !realDate(period[2]) || !last4 || !holder) throw new IntakeError(unreadable)
  const lines = tableLines(pages)
  if (!lines.length) throw new IntakeError('这份招行流水里没有任何交易。')

  let previousDate = period[1]
  return debitStatement({
    source: 'cmb_debit', last4, holder, from: period[1], to: period[2],
    broken: index => `招行流水第 ${index + 1} 条的余额与前一条对不上，${again}`,
    lines: lines.map(({ date, cells: [, currency, amount, balance, summary, party] }) => {
      if (!realDate(date) || date < previousDate || date > period[2] || !['人民币', 'CNY'].includes(currency) || !summary) {
        throw new IntakeError(unreadable)
      }
      previousDate = date
      return { date, amount: signed(amount), balance: signed(balance), summary, party }
    }),
  })
}

export default {
  id: 'cmb-debit-pdf', source: 'cmb_debit', bank: '招商银行', product: 'debit', name: '招行储蓄卡', kind: 'pages',
  detect: ({ pages }) => isCmbDebit(pages[0] ?? []),
  read: ({ pages }) => read(pages),
} satisfies StoredProvider<'pages'>
