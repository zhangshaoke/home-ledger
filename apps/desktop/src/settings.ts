import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { connect, createServer } from 'node:net'
import { dirname } from 'node:path'

/** What the app itself remembers. Everything about the ledger is in its database. */
export interface Settings {
  port: number
  /** The last migration that this app applied. Another one makes a backup first. */
  migration?: string
  /** The hint that the app goes on without a window was shown. */
  hintShown?: boolean
}

export const firstPort = 3690

export class SettingsFile {
  readonly values: Settings
  constructor(private readonly path: string) {
    this.values = { port: firstPort }
    try {
      const saved = JSON.parse(readFileSync(path, 'utf8')) as Partial<Settings>
      if (Number.isInteger(saved.port) && saved.port! > 1023 && saved.port! < 65536) this.values.port = saved.port!
      if (typeof saved.migration === 'string') this.values.migration = saved.migration
      this.values.hintShown = saved.hintShown === true
    } catch {
      // The first start, or a damaged file. Neither may keep the ledger closed.
    }
  }

  save(change: Partial<Settings>) {
    Object.assign(this.values, change)
    mkdirSync(dirname(this.path), { recursive: true })
    writeFileSync(this.path + '.tmp', JSON.stringify(this.values, null, 2) + '\n')
    renameSync(this.path + '.tmp', this.path)
  }
}

const answers = (port: number, host: string) => new Promise<boolean>(resolve => {
  const socket = connect({ port, host, timeout: 1000 })
  const done = (result: boolean) => { socket.destroy(); resolve(result) }
  socket.once('connect', () => done(true)).once('error', () => done(false)).once('timeout', () => done(false))
})
const canListen = (port: number) => new Promise<number | null>(resolve => {
  const server = createServer().once('error', () => resolve(null))
  server.listen(port, '127.0.0.1', () => {
    const address = server.address() as { port: number }
    server.close(() => resolve(address.port))
  })
})

/** A program that listens on all addresses does not stop us from listening on one, so it is asked too. */
export async function isFree(port: number) {
  return !(await answers(port, '127.0.0.1')) && !(await answers(port, '::1')) && await canListen(port) !== null
}

export async function nextFreePort(from: number) {
  for (let port = from; port < from + 100 && port < 65536; port++) if (await isFree(port)) return port
  return anyFreePort()
}

export async function anyFreePort() {
  const port = await canListen(0)
  if (port === null) throw new Error('No free port')
  return port
}
