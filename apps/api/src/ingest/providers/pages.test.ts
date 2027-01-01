import { Reject, type Pages, type Row } from './contract'
import { type Layout, piecesOf, printedAt, readTable, readTables, rowsOf, titled } from './pages'

type Item = Pages['pages'][number]['items'][number]
const wide = (text: string) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 4 : 8), 0)
const at = (x: number, y: number, text: string, width = wide(text)): Item => ({ x, y, text, width })

const columns = ['日期', '金额', '说明']
const left: Layout = { columns, align: 'left', lines: 'middle', first: /^\d{8}$/, outside: text => /^第\d页$/.test(text) }
const centre: Layout = { ...left, align: 'centre', lines: 'top' }
const names = [at(20, 700, '日期'), at(100, 700, '金额'), at(200, 700, '说 明')]
const row = (y: number, day: string, amount: string, text: string) => [at(20, y, day), at(100, y, amount), at(200, y, text)]
const two = [...names, ...row(680, '20260102', '1.00', '甲'), ...row(660, '20260103', '2.00', '乙')]
const fails = (items: Item[], layout = left, before?: Item[]) => expect(() => readTable(items, layout, before)).toThrow('版式无法完整识别')

test('reads rows, and keeps apart what stands above and around the table', () => {
  const { rows, top, outside } = readTable([at(20, 30, '第1页'), at(20, 740, '户名：测试甲'), ...two], left)
  expect(rows).toEqual([['20260102', '1.00', '甲'], ['20260103', '2.00', '乙']])
  expect(top.map(item => item.text)).toEqual(['户名：测试甲'])
  expect(outside.map(item => item.text)).toEqual(['第1页'])
  expect(printedAt(top, /户名：(.+)/)).toBe('测试甲')
})

test('joins touching pieces and keeps the order in which they were drawn', () => {
  // The heading is drawn last, and the day is cut in two.
  const cut = [at(20, 680, '2026'), at(36, 680, '0102'), at(100, 680, '1.00'), at(200, 680, '⺠生戶'), ...names]
  expect(readTable(piecesOf(cut), left).rows).toEqual([['20260102', '1.00', '民生户']])
  expect(piecesOf(cut).map(item => item.text)).toEqual(['20260102', '1.00', '民生户', '日期', '金额', '说 明'])
})

test('a cell with several lines stands around the line of its row, or begins there', () => {
  const around = [...names, at(20, 660, '20260102'), at(100, 660, '1.00'), at(200, 672, '一'), at(200, 664, '二'), at(200, 656, '三'), at(200, 648, '四'), ...row(630, '20260103', '2.00', '乙')]
  expect(readTable(around, left).rows[0][2]).toBe('一二三四')
  fails(around, { ...left, lines: 'top' })
  const below = [...names, ...row(680, '20260102', '1.00', '一'), at(200, 670, '二'), ...row(650, '20260103', '2.00', '乙')]
  expect(readTable(below, { ...left, lines: 'top' }).rows[0][2]).toBe('一二')
  fails([...names, ...row(680, '20260102', '1.00', '一'), at(200, 655, '二')], { ...left, lines: 'top' })
})

test('a page without names goes on with those of the page before', () => {
  const { names: before } = readTable(two, left)
  const next = row(780, '20260104', '3.00', '丙')
  expect(readTable(next, left, before).rows).toEqual([['20260104', '3.00', '丙']])
  fails(next)
  fails([at(20, 800, '示例文字'), ...next], left, before)
})

test('places the cells by the middle of the name, or by its beginning', () => {
  const right = [...names, at(4, 680, '20260102', 48), at(70, 680, '1,234,567.00', 60), at(150, 680, '一二三四五六七八九十一二三四', 116)]
  expect(readTable(right, centre).rows).toEqual([['20260102', '1,234,567.00', '一二三四五六七八九十一二三四']])
  fails(right)
})

test('two cells in one piece are taken apart when it crosses the border of its column', () => {
  const glued = [...names, at(16, 680, '20260102', 32), at(100, 680, '------- 示例附言', 120), at(20, 660, '20260103'), at(100, 660, '2.00'), at(185, 660, '甲 乙')]
  expect(readTable(glued, centre).rows).toEqual([['20260102', '-------', '示例附言'], ['20260103', '2.00', '甲 乙']])
})

test('on the left, the next cell begins at the word that stands at the beginning of its name', () => {
  // 说明 begins at 200. The first piece has the amount, a word and the text, the second only a text with a space.
  const glued = [...names, at(20, 680, '20260102'), at(100, 680, '一二 三四五六七八九十 示例附言', 136), at(20, 660, '20260103'), at(100, 660, '2.00'), at(200, 660, '甲 乙')]
  expect(readTable(glued, left).rows).toEqual([['20260102', '一二 三四五六七八九十', '示例附言'], ['20260103', '2.00', '甲 乙']])
  // All three cells in one piece.
  expect(readTable([...names, at(20, 680, '20260102            1.00                     甲', 188)], left).rows).toEqual([['20260102', '1.00', '甲']])
  // No word begins there, so nobody knows where the cell ends.
  fails([...names, at(20, 680, '20260102'), at(100, 680, '一二三四五六七八九十一二 三四五六', 140)])
})

test('words of the heading belong to it only near the names', () => {
  const english = { ...left, heading: /^(?:Date|Amount)$/, reach: 12 }
  expect(readTable([...two, at(20, 708, 'Date'), at(100, 692, 'Amount')], english).rows).toHaveLength(2)
  fails([...two, at(100, 640, 'Amount')], english)
  fails([...two, at(300, 692, 'Else')], english)
})

test.each([
  ['a name is missing', two.filter(item => item.text !== '金额')],
  ['the first name is missing', two.filter(item => item.text !== '日期')],
  ['the names have another order', [at(20, 700, '日期'), at(200, 700, '金额'), at(100, 700, '说明'), ...two.slice(3)]],
  ['there is one name more', [at(300, 700, '示例列'), ...two]],
  ['something stands between the names and the rows', [...names, at(200, 690, '示例文字'), ...two.slice(3)]],
  ['something stands below the rows', [...two, at(100, 600, '9.00')]],
  ['something stands left of the table', [...two, at(2, 660, '9')]],
  ['a cell is drawn in the turn of another row', [...names, at(20, 680, '20260102'), at(100, 680, '1.00'), at(200, 660, '乙'), at(20, 660, '20260103'), at(100, 660, '2.00'), at(200, 680, '甲')]],
  ['the first cell of a row is no day', two.map(item => item.text === '20260103' ? { ...item, text: '示例' } : item)],
])('rejects a page where %s', (_, items) => fails(items))

test('goes on over the pages of a file that has the title', () => {
  const doc: Pages = { kind: 'pages', pages: [[at(20, 760, '示例银行'), at(52, 760, '流水'), ...two], row(780, '20260104', '3.00', '丙')].map(items => ({ items, lines: [] })) }
  expect(readTables(doc, left).flatMap(page => page.rows).map(cells => cells[2])).toEqual(['甲', '乙', '丙'])
  expect(titled(doc, /^示例银行流水$/)).toBe(true)
  expect(titled(doc, /^示例银行$/)).toBe(false)
  expect(titled({ kind: 'table', rows: [['示例银行流水']] }, /^示例银行流水$/)).toBe(false)
  expect(titled({ kind: 'pages', pages: [] }, /./)).toBe(false)
})

test('numbers the rows, also those that are no payment, and names the line of an error', () => {
  const read = (table: string[][]) => rowsOf(table, left, (cell, line) => {
    if (cell('金额') === '0') return '金额为零'
    if (!cell('金额')) throw new Reject('没有金额')
    return { line, date: cell('日期') } as Row
  })
  expect(read([['a', '1', ''], ['b', '0', ''], ['c', '1', '']])).toEqual({ rows: [{ line: 1, date: 'a' }, { line: 3, date: 'c' }], excluded: [{ line: 2, reason: '金额为零' }], frame: [] })
  expect(() => read([['a', '1', ''], ['b', '', '']])).toThrow('第 2 行：没有金额')
  expect(() => rowsOf([['a']], left, cell => cell('余额'))).toThrow('not one of its columns')
})
