import { spawn, type ChildProcess } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import type { Log } from './log'
import { anyFreePort, isFree, nextFreePort, type SettingsFile } from './settings'

export type Step = 'files' | 'backup' | 'migrate' | 'web' | 'worker'
/** A step that failed. Its reason is in the log. */
export class ServiceFailure extends Error {
  constructor(readonly step: Step) { super(`The service failed at: ${step}`) }
}
class Stopped extends Error {}

export interface Paths {
  /** the Node that comes with the app */
  node: string
  /** apps/api as in the image: dist, prisma/migrations and node_modules */
  service: string
  web: string
  data: string
}

type Name = 'web' | 'worker'
const crashLimit = 3
const crashWindowMs = 10 * 60_000
/** The worker lets running jobs end for up to 25 seconds, an import can take 30. */
const stopMs = 35_000

/** Runs the same processes in the same order as the image does. */
export class Service {
  private readonly children = new Map<Name, ChildProcess>()
  /** Answered once. Only the end of such a one counts as a crash, the others failed at their start. */
  private readonly healthy = new WeakSet<ChildProcess>()
  private readonly ending = new WeakSet<ChildProcess>()
  /** Commands that run to their end, like a backup. */
  private readonly tasks = new Set<Promise<unknown>>()
  private crashes: number[] = []
  /** Changes with every start and stop, so that an earlier one gives up. */
  private run = 0
  private state: 'stopped' | 'starting' | 'running' = 'stopped'
  private workerPort = 0

  constructor(
    private readonly paths: Paths,
    private readonly settings: SettingsFile,
    private readonly log: Log,
    private readonly events: { restarted(): void; failed(error: ServiceFailure): void },
  ) {}

  get address() { return `http://127.0.0.1:${this.settings.values.port}` }
  get running() { return this.state === 'running' }
  get database() { return join(this.paths.data, 'ledger.db') }
  get backups() { return join(this.paths.data, 'backups') }

  async start() {
    const run = ++this.run
    this.state = 'starting'
    this.crashes = []
    try {
      await this.launch(run)
      this.state = 'running'
    } catch (error) {
      if (run !== this.run) throw new Stopped()
      this.log.write('app', error instanceof Error ? error.message : String(error))
      await this.stop()
      throw error
    }
  }

  private async launch(run: number) {
    const going = () => { if (run !== this.run) throw new Stopped() }
    let latest: string
    try {
      mkdirSync(this.paths.data, { recursive: true, mode: 0o700 })
      latest = readdirSync(join(this.paths.service, 'prisma/migrations'), { withFileTypes: true })
        .filter(entry => entry.isDirectory()).map(entry => entry.name).sort().at(-1)!
      const { port } = this.settings.values
      if (!(await isFree(port))) {
        const next = await nextFreePort(port + 1)
        this.log.write('app', `Port ${port} is taken, now ${next}`)
        this.settings.save({ port: next })
      } else this.settings.save({})
    } catch (error) {
      this.log.write('app', String(error))
      throw new ServiceFailure('files')
    }
    going()
    if (this.settings.values.migration !== latest) {
      if (existsSync(this.database)) await this.backup().catch(() => { throw new ServiceFailure('backup') })
      going()
    }
    // Cheap when there is nothing to do, and a restored older database needs it.
    await this.once(['dist/migrate.js']).catch(() => { throw new ServiceFailure('migrate') })
    going()
    this.settings.save({ migration: latest })
    await this.launchChild('web')
    going()
    await this.launchChild('worker')
    going()
  }

  private environment(): NodeJS.ProcessEnv {
    // A developer's own keys and Node options are not meant for this program.
    const inherited = Object.entries(process.env).filter(([name]) => !/^(?:NODE_|ELECTRON_|DEEPSEEK_)/i.test(name))
    return {
      ...Object.fromEntries(inherited),
      NODE_ENV: 'production',
      PORT: String(this.settings.values.port),
      LEDGER_HOST: '127.0.0.1',
      DATABASE_URL: `file:${this.database}`,
      LEDGER_DATA_DIR: this.paths.data,
      LEDGER_BACKUP_DIR: this.backups,
      LEDGER_WEB_DIST: this.paths.web,
      LEDGER_WORKER_HEALTH_PORT: String(this.workerPort),
      WEB_HEALTH_URL: `${this.address}/api/health`,
      LEDGER_CATCH_UP: 'true',
    }
  }

  private spawn(name: string, args: string[], extra: NodeJS.ProcessEnv = {}) {
    const child = spawn(this.paths.node, args, {
      cwd: this.paths.service, env: { ...this.environment(), ...extra }, stdio: ['ignore', 'pipe', 'pipe', 'ipc'], windowsHide: true,
    })
    child.stdout!.setEncoding('utf8').on('data', (text: string) => this.log.write(name, text))
    child.stderr!.setEncoding('utf8').on('data', (text: string) => this.log.write(name, text))
    child.on('error', error => this.log.write(name, error.message))
    return child
  }

  /** Runs one command to its end and returns the last line that it printed. */
  private once(args: string[], extra?: NodeJS.ProcessEnv) {
    const task = new Promise<string>((resolve, reject) => {
      const child = this.spawn(args[0].replace(/^.*\/|\.js$/g, ''), args, extra)
      let output = ''
      child.stdout!.on('data', (text: string) => { output += text })
      child.once('error', reject)
      child.once('close', code => code === 0 ? resolve(output.trim().split(/\r?\n/).at(-1)!) : reject(new Error(`${args[0]} ended with ${code}`)))
    })
    this.tasks.add(task)
    void task.catch(() => {}).then(() => this.tasks.delete(task))
    return task
  }

  private async launchChild(name: Name) {
    if (name === 'worker') this.workerPort = await anyFreePort()
    const child = this.spawn(name, [`dist/${name === 'web' ? 'main' : 'worker'}.js`])
    this.children.set(name, child)
    child.once('exit', (code, signal) => {
      if (this.children.get(name) === child) this.children.delete(name)
      if (this.ending.has(child)) return
      this.log.write('app', `${name} ended unexpectedly: ${signal ?? code}`)
      if (this.state === 'running' && this.healthy.has(child)) void this.recover(name)
    })
    const health = name === 'web' ? `${this.address}/api/health` : `http://127.0.0.1:${this.workerPort}/health`
    // Large books are prepared again after some updates before the page answers.
    for (const deadline = Date.now() + 180_000; Date.now() < deadline;) {
      if (!alive(child)) break
      if (await fetch(health, { signal: AbortSignal.timeout(2000) }).then(response => response.ok, () => false) && alive(child)) {
        this.healthy.add(child)
        return
      }
      await delay(150)
    }
    await this.end(child)
    throw new ServiceFailure(name)
  }

  private async recover(name: Name): Promise<void> {
    const run = this.run
    const now = Date.now()
    this.crashes = [...this.crashes.filter(time => time > now - crashWindowMs), now]
    try {
      if (this.crashes.length > crashLimit) throw new ServiceFailure(name)
      await delay(500 * this.crashes.length)
      if (run !== this.run) return
      await this.launchChild(name)
      if (run === this.run && name === 'web') this.events.restarted()
    } catch {
      if (run !== this.run) return
      if (this.crashes.length <= crashLimit) return this.recover(name)
      await this.stop()
      this.events.failed(new ServiceFailure(name))
    }
  }

  /** After the computer slept, the schedules start again and what was missed is done. */
  async wake() {
    const worker = this.children.get('worker')
    if (this.state !== 'running' || !worker) return
    const run = this.run
    await this.end(worker)
    if (run === this.run && !this.children.has('worker')) await this.launchChild('worker').catch(() => { if (run === this.run) void this.recover('worker') })
  }

  private async end(child: ChildProcess) {
    if (!alive(child)) return
    this.ending.add(child)
    const ended = new Promise<boolean>(resolve => child.once('exit', () => resolve(true)))
    ask(child)
    const timer = new AbortController()
    const inTime = await Promise.race([ended, delay(this.healthy.has(child) ? stopMs : 5000, false, { signal: timer.signal }).catch(() => false)])
    timer.abort()
    if (inTime) return
    this.log.write('app', 'A process did not end in time')
    child.kill('SIGKILL')
    await ended
  }

  async stop() {
    this.run++
    this.state = 'stopped'
    await Promise.all([...[...this.children.values()].map(child => this.end(child)), ...[...this.tasks].map(task => task.catch(() => {}))])
  }

  /** Without waiting, when the computer shuts down. */
  leave() {
    this.run++
    this.state = 'stopped'
    for (const child of this.children.values()) {
      this.ending.add(child)
      ask(child)
    }
  }

  /** Works beside the running service. Returns the file. */
  async backup() {
    return this.once(['dist/jobs/backup-cli.js', 'backup'])
  }

  /** Only while the service is stopped. The replaced database stays beside the new one. */
  async restore(file: string) {
    if (this.state !== 'stopped') throw new Error('Stop the service first')
    await this.once(['dist/jobs/backup-cli.js', 'restore', file], { LEDGER_RESTORE_LOCKED: '1' })
    this.settings.save({ migration: undefined })
  }
}

const alive = (child: ChildProcess) => child.exitCode === null && child.signalCode === null && child.pid !== undefined
function ask(child: ChildProcess) {
  if (child.connected) child.send({ type: 'shutdown' }, () => {})
}
export const wasStopped = (error: unknown) => error instanceof Stopped
