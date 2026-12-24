// Builds invented PDFs with the layout of a CMB debit statement: a text layer without embedded fonts.
import { protect, type Protection } from './pdf-encryption.test-helper'

export type Text = [x: number, y: number, text: string]

const hex = (code: number) => code.toString(16).padStart(4, '0')

/** drawings holds raw page operators, printed before the text of the page. */
export function pdf(pages: Text[][], protection?: Protection, drawings: string[] = []) {
  const lock = protection && protect(protection)
  const seal = (object: number, bytes: Buffer) => lock ? lock.seal(object, bytes) : bytes
  const characters = [...new Set(pages.flat().flatMap(([, , text]) => [...text]))].map(c => c.charCodeAt(0)).sort((a, b) => a - b)
  const blocks = []
  for (let i = 0; i < characters.length; i += 100) {
    const block = characters.slice(i, i + 100)
    blocks.push(`${block.length} beginbfchar\n${block.map(code => `<${hex(code)}> <${hex(code)}>`).join('\n')}\nendbfchar`)
  }
  // Files are assembled as latin1 text, where one character is one byte.
  const stream = (object: number, body: string) => {
    const bytes = seal(object, Buffer.from(body, 'latin1'))
    return `<< /Length ${bytes.length} >>\nstream\n${bytes.toString('latin1')}\nendstream`
  }
  const string = (object: number, text: string) => `<${seal(object, Buffer.from(text)).toString('hex')}>`
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${7 + i * 2} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type0 /BaseFont /Synthetic /Encoding /Identity-H /DescendantFonts [4 0 R] /ToUnicode 6 0 R >>',
    `<< /Type /Font /Subtype /CIDFontType2 /BaseFont /Synthetic /CIDSystemInfo << /Registry ${string(4, 'Adobe')} /Ordering ${string(4, 'Identity')} /Supplement 0 >> ` +
      '/FontDescriptor 5 0 R /DW 1000 /W [32 126 500] >>',
    '<< /Type /FontDescriptor /FontName /Synthetic /Flags 4 /FontBBox [0 -200 1000 900] /ItalicAngle 0 /Ascent 880 /Descent -120 /CapHeight 700 /StemV 80 >>',
    stream(6, '/CIDInit /ProcSet findresource begin 12 dict begin begincmap /CMapName /Synthetic def /CMapType 2 def\n' +
      `1 begincodespacerange <0000> <ffff> endcodespacerange\n${blocks.join('\n')}\nendcmap end end`),
    ...pages.flatMap((texts, i) => [
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F 3 0 R >> >> /Contents ${8 + i * 2} 0 R >>`,
      stream(8 + i * 2, (drawings[i] ?? '') + texts.map(([x, y, text]) => `BT /F 7 Tf ${x} ${y} Td <${[...text].map(c => hex(c.charCodeAt(0))).join('')}> Tj ET`).join('\n')),
    ]),
    ...lock ? [lock.dictionary] : [],
  ]
  let body = '%PDF-1.7\n'
  const offsets = objects.map((object, i) => {
    const offset = body.length
    body += `${i + 1} 0 obj\n${object}\nendobj\n`
    return offset
  })
  const start = body.length
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map(o => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`
  return Buffer.from(`${body}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R${lock ? ` /Encrypt ${objects.length} 0 R /ID [<${lock.id}> <${lock.id}>]` : ''} >>\nstartxref\n${start}\n%%EOF\n`, 'latin1')
}

export interface DebitRow {
  date: string
  cents: number
  /** an array is a wrapped cell, printed above and below the baseline of the date */
  summary: string | string[]
  party: string | string[]
}

export const holder = '测试甲'
const columns = [36, 98, 156, 234, 307, 417]
export const money = (cents: number) => (cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })

function header(y: number): Text[] {
  const lines = [
    ['记账日期', '货币', '交易金额', '联机余额', '交易摘要', '对手信息'],
    ['Date', 'Currency', 'Transaction', 'Balance', 'Transaction Type', 'Counter Party'],
    ['', '', 'Amount', '', '', ''],
  ]
  // Cells with fewer lines sit lower, as vertically centred header cells do.
  const lift = (i: number) => i === 2 ? 6 : 0
  return lines.flatMap((line, row) => line.flatMap((text, i): Text[] => text ? [[columns[i], y - row * 9 + lift(i), text]] : []))
}

export function debitPages(rows: DebitRow[], options: {
  opening: number; period?: [string, string]; perPage?: number; last4?: string; breakRow?: number; name?: string
}) {
  const { opening, perPage = 5, last4 = '5500', breakRow, name = holder } = options
  const period = options.period ?? [rows[0].date, rows[rows.length - 1].date]
  const count = Math.max(1, Math.ceil(rows.length / perPage))
  let balance = opening
  return Array.from({ length: count }, (_, page) => {
    const top = page ? 800 : 640
    const texts: Text[] = page ? [] : [
      [230, 800, '招商银行交易流水'], [230, 786, 'Transaction Statement of China Merchants Bank'],
      [240, 772, `${period[0]} -- ${period[1]}`],
      [36, 750, `户\u3000名：${name}`], [36, 741, 'Name'],
      [36, 728, `账号：6214********${last4}`], [36, 719, 'Account No'],
      [36, 706, '账户类型：ALL/全币种'], [36, 697, 'Account Type'],
      [36, 684, '开 户 行：示例支行'], [36, 675, 'Sub Branch'],
      [36, 668, '申请时间：2026-12-01 10:00:00'], [36, 661, 'Date'],
      [300, 668, '验 证 码：ABCD1234'], [300, 661, 'Verification Code'],
    ]
    texts.push(...header(top))
    const slice = rows.slice(page * perPage, (page + 1) * perPage)
    slice.forEach((row, i) => {
      const y = top - 40 - i * 26
      balance += row.cents
      const shown = page * perPage + i === breakRow ? balance + 1 : balance
      texts.push([columns[0], y, row.date], [columns[1], y, '人民币'], [columns[2], y, money(row.cents)], [columns[3], y, money(shown)])
      for (const [column, value] of [[columns[4], row.summary], [columns[5], row.party]] as const) {
        const parts = [value].flat()
        parts.forEach((part, line) => texts.push([column, parts.length === 1 ? y : y + 5 - line * 10, part]))
      }
    })
    if (page === count - 1) {
      const y = top - 40 - slice.length * 26
      texts.push([36, y, '温馨提示：'], [36, y - 12, '1.本流水仅作参考，2026-12-01 之后的交易金额 1.00 不在其中。'])
    }
    texts.push([285, 30, `${page + 1}/${count}`])
    return texts
  })
}

/** Cuts every word into touching pieces and swaps in radical code points, as embedded fonts do. */
export const fragmented = (pages: Text[][]) => pages.map(texts => texts.flatMap(([x, y, text]): Text[] => {
  let at = x
  return text.replace(/[行金水人支示工手日]/g, c => `\u0000${radicals[c]}\u0000`).split('\u0000').filter(Boolean).map(part => {
    const piece: Text = [at, y, part]
    at += [...part].reduce((width, c) => width + (c.charCodeAt(0) < 127 ? 3.5 : 7), 0)
    return piece
  })
}))
const radicals: Record<string, string> = { 行: '⾏', 金: '⾦', 水: '⽔', 人: '⼈', 支: '⽀', 示: '⽰', 工: '⼯', 手: '⼿', 日: '⽇' }

export const debitPdf = (rows: DebitRow[], options: Parameters<typeof debitPages>[1], protection?: Protection) =>
  pdf(debitPages(rows, options), protection)
