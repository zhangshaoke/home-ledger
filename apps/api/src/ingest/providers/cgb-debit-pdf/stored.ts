// Written for version 1.0 of this ledger.
import { IntakeError, type Statement } from '../../parser'
import { debitStatement, isAmount, realDate, signedCents, type DebitLine } from '../../parsers/debit'
import { cell, compact, inOrder, joinTouching, lineAt, type Item, type Segment } from '../../parsers/pdf'
import type { StoredProvider } from '../stored'

const labels = ['交易时间', '币种', '交易金额', '账户余额', '对方姓名', '对方账号', '商户名称', '摘要', '附言']
const again = '整个文件未导入。请从广发银行重新导出流水。'
const unreadable = `广发流水的版式无法完整识别，${again}`
const incomplete = `广发流水缺页或页码不连续，${again}`
const heading = /账号[:：](\d{12,19})户名[:：](.+?)起止日期[:：](\d{4}-\d{2}-\d{2})至(\d{4}-\d{2}-\d{2})/
const pageNumber = /第(\d+)页[,，]?共(\d+)页/
const timePattern = /^(\d{4}-\d{2}-\d{2})(\d{2}:\d{2}:\d{2})$/
const looksLikeRow = (text: string) => /^[-+]\d[\d,]*\.\d{2}$/.test(text) || /^\d{4}-\d{2}-\d{2}\d{2}:/.test(text)

function isCgbDebit(first: Item[]) {
  const items = joinTouching(first)
  return items.some(item => compact(item.text) === '个人账户交易流水证明') && items.some(item => compact(item.text).includes('广发银行'))
}

type Border = { y: number; cells: Segment[] }

// Every cell draws its own bottom border, so nine borders side by side are the end of a row and show the columns.
function rowBorders(segments: Segment[]) {
  const lines: Border[] = []
  for (const segment of [...segments].sort((a, b) => b.y - a.y || a.x - b.x)) {
    const line = lines.find(line => Math.abs(line.y - segment.y) <= 1)
    if (!line) lines.push({ y: segment.y, cells: [segment] })
    else if (!line.cells.some(cell => Math.abs(cell.x - segment.x) <= 1)) line.cells.push(segment)
  }
  for (const { cells } of lines) cells.sort((a, b) => a.x - b.x)
  const borders = lines.filter(({ cells }) => cells.length === labels.length &&
    cells.every((cell, i) => !i || Math.abs(cells[i - 1].x + cells[i - 1].width - cell.x) <= 2))
  if (borders.some(({ cells }) => cells.some((cell, i) => Math.abs(cell.x - borders[0].cells[i].x) > 1))) throw new IntakeError(unreadable)
  return borders
}

// The words of an item, each at its own place. A Han character is twice as wide as a digit or a space.
function words(item: Item) {
  const weight = (text: string) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 1 : 2), 0)
  const unit = item.width / weight(item.text)
  let x = item.x
  return item.text.split(/( )/).flatMap(text => {
    const piece = { ...item, text, x, width: weight(text) * unit }
    x += piece.width
    return text.trim() ? [piece] : []
  })
}

// The footer can be two layers, where the page numbers stand in the gaps of 第 页，共 页.
function footerNumbers(items: Item[]) {
  for (const { y } of items) {
    const line = items.filter(item => Math.abs(item.y - y) <= 1).flatMap(words).sort((a, b) => a.x - b.x)
    const match = pageNumber.exec(line.map(word => word.text).join(''))
    if (match) return { page: Number(match[1]), count: Number(match[2]) }
  }
  return undefined
}

// Text of neighbouring cells can arrive as one piece with a space between them.
function placed(item: Item, columns: Segment[]) {
  const column = (x: number) => columns.findIndex(cell => x >= cell.x && x < cell.x + cell.width)
  const end = item.x + item.width
  if (column(item.x + 1) === column(end - 1)) return [{ item, column: column(item.x + item.width / 2) }]
  return words(item).map(piece => ({ item: piece, column: column(piece.x + piece.width / 2) }))
}

function pageRows(raw: Item[], segments: Segment[], first: boolean) {
  const borders = rowBorders(segments)
  const columns = borders[0]?.cells ?? []
  const items = raw.flatMap(item => columns.length && item.x > columns[0].x - 1 ? placed(item, columns) : [{ item, column: -1 }])
  const joined = joinTouching(raw)
  const account = joined.find(item => heading.test(lineAt(joined, item.y)))!
  // A baseline can touch the border below it, never the one above.
  const above = (y: number) => items.filter(({ item }) => item.y > y - 0.5)
  const header = labels.map((label, i) =>
    items.find(({ item, column }) => column === i && compact(item.text) === label && item.y < account.y - 3)?.item.y)
  if (header[0] === undefined ? first || header.some(y => y !== undefined) : header.includes(undefined)) throw new IntakeError(unreadable)
  let top = account.y - 3
  let bottoms = borders.map(border => border.y).filter(y => y < top)
  if (header[0] !== undefined) {
    const lowest = Math.min(...header.map(y => y!))
    const headerEnd = bottoms.find(y => y < lowest + 0.5)
    if (headerEnd === undefined) throw new IntakeError(unreadable)
    top = headerEnd
    bottoms = bottoms.filter(y => y < top)
  }
  const used = new Set(above(top).map(({ item }) => item))
  const rows: string[][] = []
  for (const bottom of bottoms) {
    const inside = above(bottom).filter(({ item }) => !used.has(item))
    for (const { item } of inside) used.add(item)
    // The upper border of the table has nothing above it.
    if (!inside.length && !rows.length) continue
    if (inside.some(({ column }) => column < 0)) throw new IntakeError(unreadable)
    rows.push(labels.map((_, i) => cell(joinTouching(inside.filter(({ column }) => column === i).map(({ item }) => item)))))
  }
  // A line that looks like a row but has no border below it would be lost unnoticed.
  if (joinTouching(items.filter(({ item }) => !used.has(item)).map(({ item }) => item)).some(item => looksLikeRow(compact(item.text)))) {
    throw new IntakeError(unreadable)
  }
  return rows
}

/** Reads the account statement of China Guangfa Bank. The newest row is printed first. */
function read(pages: Item[][], segments: Segment[][]): Statement {
  const printed: string[][] = []
  let head: string | undefined
  for (const [index, page] of pages.entries()) {
    const raw = inOrder(page)
    const items = joinTouching(raw)
    const line = items.map(item => heading.exec(lineAt(items, item.y))).find(Boolean)
    if (!line || head !== undefined && line[0] !== head) throw new IntakeError(unreadable)
    head = line[0]
    const footer = footerNumbers(raw)
    if (footer?.page !== index + 1 || footer.count !== pages.length) throw new IntakeError(incomplete)
    printed.push(...pageRows(raw, segments[index], index === 0))
  }
  const [, account, name, from, to] = heading.exec(head!)!
  if (!realDate(from) || !realDate(to) || from > to) throw new IntakeError(unreadable)
  if (!printed.length) throw new IntakeError('这份广发流水里没有任何交易。')

  let newer = ''
  const lines = printed.map(([time, currency, amount, balance, party, account, merchant, summary], index): DebitLine => {
    const [, day, clock] = timePattern.exec(compact(time)) ?? []
    const texts = [compact(amount), compact(balance)]
    if (!day || !realDate(day) || clock > '23:59:59' || compact(currency) !== '人民币' || !texts.every(isAmount) || !summary) {
      throw new IntakeError(unreadable)
    }
    if (day < from || day > to) throw new IntakeError(`广发流水第 ${index + 1} 条的日期不在起止日期之内，${again}`)
    const date = `${day} ${clock}`
    if (newer && date > newer) throw new IntakeError(unreadable)
    newer = date
    return { date, amount: signedCents(texts[0]), balance: signedCents(texts[1]), summary: compact(summary), party: party || merchant, account }
  })
  return debitStatement({
    source: 'cgb_debit', last4: account.slice(-4), holder: name.normalize('NFKC'), from, to, lines: lines.reverse(),
    broken: index => `广发流水第 ${lines.length - index} 条的余额与上一笔交易对不上，${again}`,
  })
}

export default {
  id: 'cgb-debit-pdf', source: 'cgb_debit', bank: '广发银行', product: 'debit', name: '广发储蓄卡', kind: 'pages',
  detect: ({ pages }) => isCgbDebit(pages[0] ?? []),
  read: async ({ pages, lines }) => read(pages, await lines()),
} satisfies StoredProvider<'pages'>
