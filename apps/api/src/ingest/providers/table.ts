import { Reject, type Doc, type Mail, type Parsed, type Provider, type Row, type Table, type Total } from './contract'

/** One cell by the name of its column. */
export type Cell = (column: string) => string
/** What stands above the table, as rows and as one text with a line for each of them. */
export interface Top { rows: string[][]; text: string }

type Options = Omit<Provider, 'kind' | 'detect' | 'parse'> & {
  kind?: 'table' | 'mail'
  /** Every column of the file, in any order. A file with one more or one less is another format. */
  columns: string[]
  /** Columns that some files of this format leave out. They read as ''. */
  optional?: string[]
  /** Has to match what stands above the table. For a mail, the whole text and the subject. */
  title?: RegExp
  /** One row, or the reason why the line is no payment. */
  row(cell: Cell, top: Top, line: number): Row | string
  /** Whether a line below the rows is the end of the table. It can print the totals. */
  footer?(cell: Cell, cells: string[]): boolean | Total
  /** What else is printed above the table. */
  printed?(top: Top): Pick<Parsed, 'count' | 'period' | 'exportedAt' | 'holder'>
}

/** A provider for a file with one table under a row of column names. Every line has to be a row, an excluded row or a part of the frame. */
export function tableProvider({ columns, optional = [], title, row, footer, printed, kind = 'table', ...rest }: Options): Provider {
  const known = new Set([...columns, ...optional])
  const header = (rows: string[][]) => rows.findIndex(cells => {
    const names = cells.filter(Boolean)
    return new Set(names).size === names.length && names.every(name => known.has(name)) && columns.every(name => names.includes(name))
  })
  const above = (doc: Table | Mail, at: number): Top => {
    const rows = doc.rows.slice(0, at)
    return { rows, text: rows.map(cells => cells.filter(Boolean).join(' ')).join('\n') }
  }
  const fits = (doc: Doc): doc is Table | Mail => {
    if (doc.kind === 'pages' || doc.kind !== kind) return false
    const at = header(doc.rows)
    return at >= 0 && (!title || title.test(doc.kind === 'mail' ? `${doc.subject}\n${doc.text}` : above(doc, at).text))
  }
  return {
    ...rest, kind, detect: fits,
    parse(doc) {
      if (!fits(doc)) throw new Reject('账单格式无法识别')
      const at = header(doc.rows)
      const names = doc.rows[at]
      const top = above(doc, at)
      const result: Parsed = { rows: [], excluded: [], frame: [], ...printed?.(top) }
      let ended = false
      for (const [i, cells] of doc.rows.entries()) {
        const line = i + 1
        if (i <= at || cells.every(cell => !cell)) { result.frame.push(line); continue }
        const cell: Cell = name => {
          const column = names.indexOf(name)
          if (column < 0) {
            if (!optional.includes(name)) throw new Error(`The provider reads ${name}, which is not one of its columns`)
            return ''
          }
          if (column >= cells.length) throw new Reject(`缺少「${name}」`)
          return cells[column]
        }
        try {
          const foot = footer?.(cell, cells)
          if (foot) {
            ended = true
            result.frame.push(line)
            if (foot !== true) (result.totals ??= []).push(foot)
            continue
          }
          if (ended) throw new Reject('合计后面还有内容')
          if (cells.some((text, column) => text && !names[column])) throw new Reject('有多出来的列')
          const read = row(cell, top, line)
          if (typeof read === 'string') result.excluded.push({ line, reason: read })
          else result.rows.push(read)
        } catch (error) {
          if (!(error instanceof Reject)) throw error
          throw new Reject(`第 ${line} 行：${error.message}`)
        }
      }
      return result
    },
  }
}
