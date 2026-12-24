import { appendFileSync, mkdirSync, renameSync, statSync } from 'node:fs'
import { dirname } from 'node:path'

const limit = 1024 * 1024

/** One file and the one before it. The service writes no names, amounts or passwords to its output. */
export class Log {
  constructor(readonly path: string) { mkdirSync(dirname(path), { recursive: true }) }

  write(source: string, text: string) {
    const time = new Date().toISOString()
    const lines = text.split(/\r?\n/).filter(line => line.trim()).map(line => `${time} [${source}] ${line}\n`).join('')
    if (!lines) return
    try {
      if ((statSync(this.path, { throwIfNoEntry: false })?.size ?? 0) > limit) renameSync(this.path, this.path + '.old')
      appendFileSync(this.path, lines)
    } catch {
      // A full disk must not end the app.
    }
  }
}
