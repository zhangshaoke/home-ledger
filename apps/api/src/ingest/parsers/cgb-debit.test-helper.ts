// Builds invented PDFs with the layout of a CGB account statement: wrapped, centred cells, and columns shown only by the lines below them.
import { pdf, type Text } from './cmb-debit.test-helper'
import type { Protection } from './pdf-encryption.test-helper'

export interface CgbRow {
  time: string
  cents: number
  summary: string
  party?: string
  account?: string
  note?: string
}

export const cgbAccount = '9550880000000007788'
const labels = ['交易时间', '币种', '交易金额', '账户余额', '对方姓名', '对方账号', '商户名称', '摘要', '附言']
const widths = [62, 47, 62, 62, 62, 77, 56, 56, 56]
const lastWidths = [72, 47, 60, 61, 60, 77, 55, 55, 53]
const size = (text: string) => [...text].reduce((sum, c) => sum + (c.charCodeAt(0) < 128 ? 3.5 : 7), 0)

function wrap(text: string, width: number) {
  const lines = ['']
  for (const c of text) {
    if (size(lines[lines.length - 1] + c) > width - 2) lines.push('')
    lines[lines.length - 1] += c
  }
  return lines
}

/** rows are oldest first, as they happened. The statement prints them the other way round. */
export function cgbPdf(rows: CgbRow[], options: {
  opening?: number; period: [string, string]; perPage?: number; name?: string; breakRow?: number; commas?: boolean
  footer?: (page: number, count: number) => (string | number)[]; footerInOnePiece?: boolean; lostBorder?: number; headerOnce?: boolean; /** the text of a page is stored from its end */ backwards?: boolean
}, protection?: Protection) {
  const { opening = 1_000_000, period, perPage = 4, name = '测试甲', breakRow, commas, lostBorder, headerOnce } = options
  const footer = options.footer ?? ((page: number, count: number) => [page, count])
  const amount = (cents: number) => (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, useGrouping: Boolean(commas) })
  let balance = opening
  const printed = rows.map((row, i) => {
    balance += row.cents
    return [row.time, '人民币', (row.cents > 0 ? '+' : '') + amount(row.cents), amount(i === breakRow ? balance + 1 : balance),
      row.party ?? '', row.account ?? '', '', row.summary, row.note ?? '']
  }).reverse()
  const count = Math.max(1, Math.ceil(printed.length / perPage))
  const drawings: string[] = []
  const pages = Array.from({ length: count }, (_, page) => {
    const last = page > 0 && page === count - 1
    const wide = last ? lastWidths : widths
    const starts = wide.map((_, i) => 27 + page + wide.slice(0, i).reduce((a, b) => a + b, 0))
    const texts: Text[] = [[220, 800, '个人账户交易流水证明'], [27, 775, `账号: ${cgbAccount} 户名: ${name} 起止日期: ${period[0]} 至 ${period[1]}`]]
    // A stamp, which a text reader must skip.
    let drawing = 'q 60 0 0 60 400 40 cm BI /W 2 /H 2 /CS /G /BPC 8 ID abcd EI Q\n'
    let top = 760
    const draw = (cells: string[], border = true) => {
      const wrapped = cells.map((text, i) => wrap(text, wide[i]))
      const height = Math.max(...wrapped.map(lines => lines.length)) * 9 + 6
      wrapped.forEach((lines, i) => lines.forEach((text, line) => {
        if (text) texts.push([starts[i] + (wide[i] - size(text)) / 2, top - height / 2 + (lines.length / 2 - line) * 9 - 7, text])
      }))
      top -= height
      if (!border) return
      // Every second page draws a whole row as one path, with the origin at the top.
      drawing += page % 2 ? `q 1 0 0 -1 0 842 cm ${starts.map((x, i) => `${x} ${841.5 - top} ${wide[i]} 0.5 re`).join(' ')} f Q\n`
        : starts.map((x, i) => `${x} ${top} ${wide[i]} 0.5 re f\n`).join('')
    }
    if (!page || !headerOnce) draw(labels)
    printed.slice(page * perPage, (page + 1) * perPage).forEach((cells, i) => draw(cells, page * perPage + i !== lostBorder))
    const [number, total] = footer(page + 1, count).map(String)
    // On the last page the footer stands directly below the table.
    const y = last ? top - 9 : 20
    if (options.footerInOnePiece) texts.push([27, y, `日期：${period[1]}  第${number}页，共${total}页  广发银行股份有限公司`])
    // Otherwise the numbers are a second layer, printed into the gaps of the first.
    else texts.push([36, y, `日期：${period[1]}`], [275, y, '第 页，共 页'], [484, y, '广发银行股份有限公司'], [282, y, number], [306.5, y, total])
    drawings.push(drawing)
    return options.backwards ? texts.reverse() : texts
  })
  return pdf(pages, protection, drawings)
}
