import { open, rename, stat } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

const windows = process.platform === 'win32'

/** Windows flushes only files that are open for writing, and no directories. */
export async function syncPath(path: string) {
  if (windows && (await stat(path)).isDirectory()) return
  const file = await open(path, windows ? 'r+' : 'r')
  try {
    await file.sync()
  } finally {
    await file.close()
  }
}

/** Renames over an existing file. Windows refuses that for the moment in which a reader or a virus scanner has the file open. */
export async function replaceFile(from: string, to: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await rename(from, to)
    } catch (error) {
      if (!windows || attempt === 40 || !['EPERM', 'EACCES', 'EBUSY'].includes((error as NodeJS.ErrnoException).code ?? '')) throw error
      await delay(50)
    }
  }
}
