import Database from 'better-sqlite3'
import { ConflictException } from '@nestjs/common'
import { mkdir } from 'node:fs/promises'
import { join } from 'node:path'

// This connection locks a separate file so parsing never holds a ledger write transaction.
export async function withImportLock<T>(directory: string, processImport: () => Promise<T>): Promise<T> {
  await mkdir(directory, { mode: 0o700, recursive: true })
  const lock = new Database(join(directory, '.ledger-import-lock.db'), { timeout: 0 })
  try {
    try {
      lock.exec('BEGIN IMMEDIATE')
    } catch (error) {
      if ((error as { code?: string }).code === 'SQLITE_BUSY') {
        throw new ConflictException('An import is running. Retry shortly.')
      }
      throw error
    }
    return await processImport()
  } finally {
    lock.close()
  }
}
