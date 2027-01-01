import ExcelJS from 'exceljs'
import { parse as parseCsv } from 'csv-parse/sync'
import iconv from 'iconv-lite'
import { IntakeError } from './parser'

export const rowLimit = 20_000
// Lines above and below the rows of a statement.
const frameLimit = 200

function decode(bytes: Buffer) {
  let text: string
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    text = iconv.decode(bytes, 'gb18030')
  }
  if (text.includes('\0') || text.includes('\uFFFD')) throw new IntakeError('Invalid CSV encoding')
  return text
}

const split = (text: string, delimiter = ',') => parseCsv(text, {
  delimiter, bom: true, relax_column_count: true, relax_quotes: true, record_delimiter: ['\r\n', '\n', '\r'], max_record_size: 65536, trim: true,
}) as string[][]
const trimmed = (rows: string[][]) => rows.map(row => Array.from(row, cell => cell?.trim() ?? ''))

export const readCsv = (bytes: Buffer) => trimmed(split(decode(bytes)))

export async function readXlsx(bytes: Buffer) {
  const workbook = new ExcelJS.Workbook()
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer)
  if (workbook.worksheets.length !== 1) throw new IntakeError('Expected one worksheet')
  const rows: string[][] = []
  workbook.worksheets[0].eachRow({ includeEmpty: true }, row => {
    const cells: string[] = []
    row.eachCell({ includeEmpty: true }, (cell, i) => {
      const value = cell.value
      cells[i - 1] = value == null ? '' : value instanceof Date
        ? value.toISOString().slice(0, 19).replace('T', ' ')
        : cell.text.trim()
    })
    rows.push(cells)
  })
  return trimmed(rows)
}

const isOldWorkbook = (bytes: Buffer) => bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'))

/** An .xls is an old workbook or, from many banks, a text with tabs or commas. */
export async function readXls(bytes: Buffer) {
  if (isOldWorkbook(bytes)) return readOldWorkbook(bytes)
  const text = decode(bytes)
  if (/^\uFEFF?\s*</.test(text)) throw new IntakeError('这个 XLS 里其实是网页，暂不支持。请在银行网站选别的格式。')
  const start = text.split(/\r\n|\n|\r/, 20).join('\n')
  return trimmed(split(text, start.split('\t').length > start.split(',').length ? '\t' : ','))
}

async function readOldWorkbook(bytes: Buffer) {
  const { read, SSF } = await import('xlsx')
  let workbook
  try {
    workbook = read(bytes, { type: 'buffer', dense: true, cellNF: true, cellFormula: false, cellHTML: false, sheetRows: rowLimit + frameLimit + 1 })
  } catch (error) {
    throw new IntakeError(/password|encrypt/i.test(String(error)) ? '暂不支持有密码的 XLS。' : 'XLS 文件损坏或无法读取。')
  }
  // Old workbooks come with empty sheets.
  const sheets = workbook.SheetNames.map(name => workbook.Sheets[name]['!data'] ?? []).filter(rows => rows.some(row => row?.some(cell => cell?.v != null && cell.v !== '')))
  if (sheets.length !== 1) throw new IntakeError('Expected one worksheet')
  const [data] = sheets
  if (data.length > rowLimit + frameLimit) throw new IntakeError('Statement row limit exceeded')
  return trimmed(Array.from(data, row => Array.from(row ?? [], cell => {
    if (cell?.v == null || cell.t === 'z') return ''
    if (cell.t === 'e') throw new IntakeError('XLS 里有错误的单元格。')
    if (cell.t !== 'n') return String(cell.v)
    const value = cell.v as number
    if (SSF.is_date(String(cell.z ?? ''))) {
      const { y, m, d, H, M, S } = SSF.parse_date_code(value, { date1904: Boolean(workbook.Workbook?.WBProps?.date1904) })
      const [month, day, hour, minute, second] = [m, d, H, M, Math.floor(S)].map(part => String(part).padStart(2, '0'))
      return `${y}-${month}-${day} ${hour}:${minute}:${second}`
    }
    // Excel keeps fifteen digits of a number. A longer one has lost its end.
    if (Math.abs(value) >= 1e15) throw new IntakeError('XLS 里有被截断的长数字。')
    return String(value)
  })))
}
