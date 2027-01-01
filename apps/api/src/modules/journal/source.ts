import { randomUUID } from 'node:crypto'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import type { FigureSource } from '@ledger/shared'
import { replaceFile } from '../../files'

const fileOf = (dataDir = process.env.LEDGER_DATA_DIR ?? './data') => join(dataDir, 'figures.json')

/** Where the figures of the page come from. Web and worker read the same file. Only the choice of the owner makes it the old sums. */
export async function figureSource(dataDir?: string): Promise<FigureSource> {
  try {
    return (JSON.parse(await readFile(fileOf(dataDir), 'utf8')) as { source?: unknown }).source === 'sums' ? 'sums' : 'journal'
  } catch {
    return 'journal'
  }
}

export async function chooseFigures(source: FigureSource, dataDir = process.env.LEDGER_DATA_DIR ?? './data') {
  const path = fileOf(dataDir)
  const temp = `${path}.${randomUUID()}.tmp`
  await mkdir(dataDir, { recursive: true })
  try {
    await writeFile(temp, JSON.stringify({ source }), { mode: 0o600, flag: 'wx' })
    await replaceFile(temp, path)
  } finally {
    await rm(temp, { force: true })
  }
}
