/** What every folder gives to the common test: an invented statement of its format, built by code. */
export interface Sample {
  /** The name of the file as the bank gives it, with its ending. */
  file: string
  /**
   * The whole file as cells, with title, column names, rows and footer. from and to choose the payments of these days, and
   * balances and totals have to fit them, as in two files that somebody downloaded for two periods.
   */
  cells(from?: string, to?: string): string[][]
  /** The cells as the bytes of a file. For a PDF or a mail, it draws them. */
  write(cells: string[][]): Buffer | Promise<Buffer>
  /** The columns with the amounts and balances that the checks have to protect. */
  amounts: string[]
  /** What stands in each column of a file that prints no column names. */
  columns?: string[]
  /** Further broken files that have to be rejected, by what is wrong with them. */
  rejects?: Record<string, string[][]>
}

export const inDays = <T extends { day: string }>(rows: T[], from = '', to = '9999') => rows.filter(row => row.day >= from && row.day <= to)
export const yuan = (cents: number) => (cents / 100).toFixed(2)
export const csvBytes = (cells: string[][]) => Buffer.from(cells.map(row => row.map(cell => /[",\n]/.test(cell) ? `"${cell.replaceAll('"', '""')}"` : cell).join(',')).join('\r\n'))
