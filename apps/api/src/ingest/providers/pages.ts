import { cell, compact, joinTouching, labelled } from '../parsers/pdf'
import { Reject, type Doc, type Pages, type Parsed, type Row } from './contract'
import type { Cell } from './table'

export type Item = Pages['pages'][number]['items'][number]
type Piece = Item & { at: number }

/** How a bank draws its table. */
export interface Layout {
  /** The names of all columns, from left to right, without spaces. */
  columns: string[]
  /** left: every cell begins below the beginning of its name. centre: every cell stands below the middle of its name. */
  align: 'left' | 'centre'
  /** middle: a cell with several lines stands around the line of the row. top: it begins there. */
  lines: 'middle' | 'top'
  /** What the first cell of every row looks like. Each piece of text after it belongs to this row, up to the next one. */
  first: RegExp
  /** Other words in the heading of the table, such as the names in English. */
  heading?: RegExp
  /** How far the heading reaches above and below the names of the columns. */
  reach?: number
  /** What is printed on a page without being a part of the table, wherever it stands. */
  outside(text: string, item: Item): boolean
}

export interface Drawn {
  /** The cells of every row, by column. A cell with several lines is one text. */
  rows: string[][]
  /** What stands above the heading. */
  top: Item[]
  /** What the layout calls outside. */
  outside: Item[]
  /** The names of the columns, for a page that goes on without them. */
  names?: Item[]
}

const unreadable = () => new Reject('版式无法完整识别，整个文件未导入')
// A cell that is aligned on the left can begin a little before its name.
const slack = 6
// The middle of a cell with several lines is never exactly on the line of its row.
const offLine = 5
// The lines of one cell are closer than this.
const nextLine = 15

// Embedded fonts can report a character as a radical. These have no other form in Unicode, or only the traditional one.
const radicals: Record<string, string> = { '⺠': '民', '⻄': '西', '⻅': '见', '⻆': '角', '⻉': '贝', '⻋': '车', '⻓': '长', '⻔': '门', '⻘': '青', '⻙': '韦', '⻚': '页',
  '⻛': '风', '⻜': '飞', '⻝': '食', '⻢': '马', '⻥': '鱼', '⻦': '鸟', '⻨': '麦', '⻩': '黄', '⻬': '齐', '⻮': '齿', '⻰': '龙', '戶': '户' }
const plain = (text: string) => text.replace(/[\u2e80-\u2eff戶]/g, c => radicals[c] ?? c)

/**
 * The pieces of text of one page, or of a part of it, in the order in which they are drawn. Pieces of one word that touch
 * are joined.
 */
export const piecesOf = (items: Item[]): Item[] => (joinTouching(items.map((item, at) => ({ ...item, text: plain(item.text), at }))) as Piece[])
  .sort((a, b) => a.at - b.at).map(({ text, x, y, width }) => ({ text, x, y, width }))

/** The words of a piece, each at its own place, and where it begins in the text. A Han character is twice as wide as a digit or a space. */
function wordsOf(item: Item) {
  const weight = (text: string) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 1 : 2), 0)
  const unit = item.width / weight(item.text)
  let [x, from] = [item.x, 0]
  return item.text.split(/( )/).flatMap(text => {
    const word = { ...item, text, x, width: weight(text) * unit, from }
    x += word.width
    from += text.length
    return text.trim() ? [word] : []
  })
}

/** What a line prints behind a label, without spaces. The pattern has one group. */
export const printedAt = (items: Item[], label: RegExp) => labelled(items, label)

/**
 * Reads the table in the pieces of one page. Everything that is neither above the table, nor outside of it, nor in a row
 * and a column of it, rejects the file. names are those of the page before, for a page that prints none.
 */
export function readTable(items: Item[], layout: Layout, names?: Item[]): Drawn {
  const { columns, align, lines, first, heading, reach = 3, outside } = layout
  const found = headingOf(items, columns)
  const placed = found ?? names
  const result: Drawn = { rows: [], top: [], outside: [], names: placed }
  const [highest, lowest] = found ? [Math.max(...found.map(item => item.y)), Math.min(...found.map(item => item.y))] : [Infinity, Infinity]
  const middle = (item: Item) => item.x + item.width / 2
  const columnOf = (item: Item) => {
    if (align === 'left') return placed!.filter(name => item.x >= name.x - slack).length - 1
    const distances = placed!.map(name => Math.abs(middle(name) - middle(item)))
    return distances.indexOf(Math.min(...distances))
  }
  // Two cells side by side can arrive as one piece with a space between them. Then it crosses the border of its column.
  const apart = (item: Item): Item[] => {
    const at = placed ? columnOf(item) : -1
    if (at < 0 || !item.text.includes(' ')) return [item]
    if (align === 'centre') {
      const border = (i: number) => i < 0 ? -Infinity : i > columns.length - 2 ? Infinity : (middle(placed![i]) + middle(placed![i + 1])) / 2
      return item.x < border(at - 1) - slack || item.x + item.width > border(at) + slack ? wordsOf(item) : [item]
    }
    const next = placed![at + 1]
    if (!next || item.x + item.width <= next.x) return [item]
    // The next cell begins at the word that is nearest to the beginning of its name.
    const [, ...words] = wordsOf(item)
    const start = words.reduce((best, word) => Math.abs(word.x - next.x) < Math.abs(best.x - next.x) ? word : best)
    if (Math.abs(start.x - next.x) > slack) throw unreadable()
    const text = item.text.slice(start.from)
    return [{ ...item, text: item.text.slice(0, start.from).trim(), width: start.x - item.x }, ...apart({ ...item, text, x: next.x, width: item.x + item.width - start.x })]
  }
  const rows: { y: number; cells: Item[][] }[] = []
  for (const item of items) {
    const text = compact(item.text)
    if (found?.includes(item)) continue
    if (item.y > highest + reach) result.top.push(item)
    else if (outside(text, item)) result.outside.push(item)
    else if (found && heading?.test(text) && item.y > lowest - reach) continue
    else if (!placed) throw unreadable()
    else {
      for (const piece of apart(item)) {
        const column = columnOf(piece)
        if (column === 0 && first.test(compact(piece.text))) rows.push({ y: piece.y, cells: columns.map(() => []) })
        if (column < 0 || !rows.length || piece.y > lowest) throw unreadable()
        rows[rows.length - 1].cells[column].push(piece)
      }
    }
  }
  for (const { y, cells } of rows) {
    for (const items of cells) {
      if (!items.length) continue
      const places = items.map(item => item.y).sort((a, b) => b - a)
      const [up, down] = [places[0], places[places.length - 1]]
      // A piece of another row, or of no row at all, does not fit here.
      if (lines === 'top' ? Math.abs(up - y) > 1 : Math.abs((up + down) / 2 - y) > offLine) throw unreadable()
      if (places.some((place, i) => i && places[i - 1] - place > nextLine)) throw unreadable()
    }
    result.rows.push(cells.map(items => cell(items)))
  }
  return result
}

/** Whether a piece of text on the first page is this title, without spaces. */
export const titled = (doc: Doc, title: RegExp): doc is Pages =>
  doc.kind === 'pages' && piecesOf(doc.pages[0]?.items ?? []).some(item => title.test(compact(item.text)))

/** One table that goes on over all pages, page by page. */
export function readTables({ pages }: Pages, layout: Layout) {
  let names: Item[] | undefined
  return pages.map(({ items }) => {
    const drawn = readTable(piecesOf(items), layout, names)
    names = drawn.names
    return drawn
  })
}

/** Turns the cells into rows, numbered from 1. row works as in tableProvider: a text is the reason why it is no payment. */
export function rowsOf(table: string[][], { columns }: Layout, row: (cell: Cell, line: number) => Row | string): Parsed {
  const result: Parsed = { rows: [], excluded: [], frame: [] }
  for (const [i, cells] of table.entries()) {
    const line = i + 1
    const cell: Cell = name => {
      const column = columns.indexOf(name)
      if (column < 0) throw new Error(`The provider reads ${name}, which is not one of its columns`)
      return cells[column]
    }
    try {
      const read = row(cell, line)
      if (typeof read === 'string') result.excluded.push({ line, reason: read })
      else result.rows.push(read)
    } catch (error) {
      if (!(error instanceof Reject)) throw error
      throw new Reject(`第 ${line} 行：${error.message}`)
    }
  }
  return result
}

/** The names of the columns. All of them have to be there, or none. */
function headingOf(items: Item[], columns: string[]) {
  const start = items.find(item => compact(item.text) === columns[0])
  const found = columns.map(name => items.find(item => compact(item.text) === name && (!start || Math.abs(item.y - start.y) <= 20)))
  const names = found.filter(item => item !== undefined)
  if (!names.length || !start && names.length < 2) return
  if (names.length < columns.length || names.some((item, i) => i && item.x <= names[i - 1].x)) throw unreadable()
  return names
}
