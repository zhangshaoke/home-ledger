import { basename, extname } from 'node:path'
import { createHash } from 'node:crypto'
import { ERR_ENCRYPTED, ERR_INVALID_PASSWORD, Uint8ArrayReader, ZipReader, type FileEntry } from '@zip.js/zip.js'
import { IntakeError, PasswordRequired, type Statement } from './parser'
import { parseDebitPdf } from './parsers/debit-pdf'
import { find, findStored, read, readStored } from './providers/engine'
import { readMail } from './providers/mail'
import { readCsv, readXls, readXlsx, rowLimit } from './readers'

export const compressedLimit = 8 * 1024 * 1024
export const expandedLimit = 32 * 1024 * 1024
const entryLimit = 128
export const parseTimeoutMs = 15_000

export const digest = (bytes: string | Uint8Array) => createHash('sha256').update(bytes).digest('hex')
const isZip = (bytes: Buffer) => bytes[0] === 0x50 && bytes[1] === 0x4b && (
  bytes[2] === 3 && bytes[3] === 4 || bytes[2] === 5 && bytes[3] === 6
)
const statementTypes = ['.csv', '.xlsx', '.xls', '.eml', '.pdf']
const extension = (name: string) => extname(name).toLowerCase()

export interface ParsedFile {
  hash: string
  statement: Statement
}

/** A PDF in an archive that the archive's password does not open. Its bytes are still encrypted. */
export interface LockedPdf {
  hash: string
  name: string
  bytes: Uint8Array
}

async function readZip(bytes: Buffer, workbook: boolean, password: string | undefined, budget: { remaining: number; entries: number }) {
  if (!isZip(bytes)) throw new IntakeError('File extension does not match ZIP content')
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { strictness: 'strict', useWebWorkers: false })
  const names = new Set<string>()
  const files: FileEntry[] = []
  let declaredSize = 0
  try {
    for await (const entry of reader.getEntriesGenerator()) {
      if (++budget.entries > entryLimit) throw new IntakeError('Archive entry limit exceeded')
      const name = entry.filename
      if (name.length > 512 || /[\\:\p{Cc}]/u.test(name) || name.startsWith('/') || name.split('/').includes('..') ||
          name.split('/').length > 12 || names.has(name) || entry.symlink ||
          (entry.externalFileAttributes >>> 16 & 0xf000) === 0xa000) {
        throw new IntakeError('Unsafe archive path, link or duplicate entry')
      }
      names.add(name)
      if (entry.directory) continue
      if (!Number.isSafeInteger(entry.uncompressedSize) || (declaredSize += entry.uncompressedSize) > budget.remaining) {
        throw new IntakeError('Archive expanded size limit exceeded')
      }
      const allowed = workbook ? /\.(xml|rels)$/i.test(name) : statementTypes.includes(extension(name))
      if (!allowed) throw new IntakeError('Unsupported archive entry or nested archive')
      if (workbook && entry.encrypted) throw new IntakeError('Encrypted XLSX internals are unsupported')
      files.push(entry)
    }
    if (workbook && (!names.has('[Content_Types].xml') || !names.has('xl/workbook.xml'))) {
      throw new IntakeError('File is not an XLSX workbook')
    }
    if (!files.length) throw new IntakeError('Archive contains no statements')
    if (!password && files.some(entry => entry.encrypted)) throw new PasswordRequired()
    const results: { name: string; bytes: Buffer }[] = []
    for (const entry of files) {
      const chunks: Buffer[] = []
      try {
        await entry.getData(new WritableStream<Uint8Array>({
          write(chunk) {
            budget.remaining -= chunk.byteLength
            if (budget.remaining < 0) throw new IntakeError('Archive expanded size limit exceeded')
            if (!workbook) chunks.push(Buffer.from(chunk))
          },
        }), { password, checkSignature: true })
      } catch (error) {
        if (entry.encrypted && password && !(error instanceof IntakeError)) throw new PasswordRequired()
        throw error
      }
      if (!workbook) results.push({ name: entry.filename, bytes: Buffer.concat(chunks) })
    }
    return results
  } catch (error) {
    if (error instanceof IntakeError || error instanceof PasswordRequired) throw error
    if (error instanceof Error && [ERR_INVALID_PASSWORD, ERR_ENCRYPTED].includes(error.message)) throw new PasswordRequired()
    throw new IntakeError('Invalid or corrupted ZIP archive')
  } finally {
    await reader.close()
  }
}

async function readTable(rows: string[][], csv: boolean, card?: string) {
  const doc = { kind: 'table' as const, rows }
  const provider = find(doc)
  if (provider) return read(provider, doc, card)
  const known = findStored({ ...doc, csv })
  if (!known) throw new IntakeError('Unrecognized WeChat or Alipay statement header')
  return readStored(known, { ...doc, csv })
}

/** The last four digits of the cards that the owner named, by the hash of the file. */
export type Cards = Record<string, string>

export async function unpack(filename: string, bytes: Buffer, password?: string, locked: LockedPdf[] = [], cards: Cards = {}): Promise<ParsedFile[]> {
  if (!bytes.length || bytes.length > compressedLimit) throw new IntakeError('Upload size limit exceeded')
  const budget = { remaining: expandedLimit, entries: 0 }
  const archive = extension(filename) === '.zip'
  const files = archive
    ? await readZip(bytes, false, password, budget)
    : [{ name: basename(filename), bytes }]
  const result: ParsedFile[] = []
  const seen = new Set<string>()
  let rowCount = 0
  for (const file of files) {
    const ext = extension(file.name)
    if (!statementTypes.includes(ext)) throw new IntakeError('Only CSV, XLSX, XLS, EML, PDF and ZIP are supported')
    // Some banks give a new workbook the old ending.
    const workbook = ext === '.xlsx' || ext === '.xls' && isZip(file.bytes)
    if (workbook) await readZip(file.bytes, true, undefined, budget)
    if (ext === '.csv' && isZip(file.bytes)) throw new IntakeError('CSV entry contains a nested archive')
    const hash = digest(file.bytes)
    if (seen.has(hash)) continue
    seen.add(hash)
    let statement: Statement
    try {
      if (ext === '.pdf') statement = await parseDebitPdf(file.bytes, password, cards[hash])
      else if (ext === '.eml') statement = await readMail(file.name, file.bytes, budget, cards[hash])
      else {
        const rows = workbook ? await readXlsx(file.bytes) : ext === '.csv' ? readCsv(file.bytes) : await readXls(file.bytes)
        statement = await readTable(rows, ext === '.csv', cards[hash])
      }
    } catch (error) {
      if (!archive || !(error instanceof PasswordRequired)) throw error
      if (file.bytes.length > compressedLimit) throw new IntakeError('Upload size limit exceeded')
      locked.push({ hash, name: basename(file.name), bytes: file.bytes })
      continue
    }
    rowCount += statement.parsed + statement.skipped + statement.rejected
    if (rowCount > rowLimit) throw new IntakeError('Statement row limit exceeded')
    result.push({ hash, statement })
  }
  return result
}
