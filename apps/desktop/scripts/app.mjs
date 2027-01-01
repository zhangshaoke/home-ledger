// What the tests of the packed app share. They drive it from outside, with synthetic data in a folder of its own, and read the main
// process through its inspector, so the app needs no code for tests.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

export const windows = process.platform === 'win32'
/** Programs or, with --installer, setups. */
export const files = process.argv.slice(2).filter(item => !item.startsWith('--')).map(file => resolve(file))
export const installer = process.argv.includes('--installer')
export const programs = windows && join(process.env.LOCALAPPDATA, 'Programs/home-ledger')
// An installed app is tested with the folder that it really uses. That is only for a machine that is thrown away.
export const temporary = mkdtempSync(join(tmpdir(), 'home-ledger-smoke-'))
const quiet = !installer && !process.argv.includes('--visible')
export const programOf = file => installer ? join(programs, 'Home Ledger.exe') : quiet && !windows ? hiddenCopy(file) : file
export const home = installer ? join(process.env.APPDATA, 'Home Ledger') : join(temporary, '账本 #1 50% 测试')
if (installer && existsSync(home)) throw new Error(`${home} exists already`)

/** macOS shows the icon of an app before its first line runs, unless the bundle says that it has none. */
function hiddenCopy(original) {
  const bundle = resolve(original, '../../..')
  const copy = join(mkdtempSync(join(temporary, 'app-')), basename(bundle))
  execFileSync('cp', ['-Rc', bundle, copy])
  execFileSync('plutil', ['-replace', 'LSUIElement', '-bool', 'true', join(copy, 'Contents/Info.plist')])
  execFileSync('codesign', ['--force', '--sign', '-', copy], { stdio: 'ignore' })
  return join(copy, 'Contents/MacOS', basename(original))
}

/** Silently, also over the one that is there. It can start by itself afterwards. */
export function install(setup) {
  execFileSync(setup, ['/S'], { timeout: 180_000 })
  execFileSync(programOf(), ['--quit'], { timeout: 60_000 })
}

const began = Date.now()
export const step = name => console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(6)} s  ${name}`)
/** `alive` throws when waiting has no use any more. */
export async function until(what, check, ms = 60_000, alive = () => {}) {
  for (const deadline = Date.now() + ms; ;) {
    const result = await Promise.resolve().then(check).catch(() => undefined)
    if (result) return result
    alive()
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`)
    await delay(100)
  }
}
/** An app for Intel is translated at its first start on Apple silicon: its own program, and then the Node that it brings. */
export const firstStartMs = 240_000
/** Whether a process of the app still runs. Windows soon gives the number of one that ended to another program. */
export function running(pid) {
  try { process.kill(pid, 0) } catch { return false }
  const [command, ...args] = windows ? ['powershell', '-NoProfile', '-Command', `(Get-Process -Id ${pid} -ErrorAction SilentlyContinue).Path; exit 0`] : ['ps', '-o', 'comm=', '-p', pid]
  let path = ''
  try { path = execFileSync(command, args, { encoding: 'utf8' }) } catch { /* It ended meanwhile. */ }
  return [...apps].some(folder => path.toLowerCase().includes(folder.toLowerCase()))
}
async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.close()
  await once(server, 'close')
  return port
}
export const environment = { ...process.env }
delete environment.ELECTRON_RUN_AS_NODE
if (!installer) environment.LEDGER_DESKTOP_DATA = home
if (quiet) environment.LEDGER_DESKTOP_QUIET = '1'

const seen = new Set()
/** The folders of the programs that were started. */
const apps = new Set()
export class App {
  /** The program that start() starts. */
  static program
  static async start(args = []) {
    const it = new App()
    const port = await freePort()
    it.process = spawn(App.program, [`--inspect=127.0.0.1:${port}`, ...args], { env: environment, stdio: 'ignore' })
    seen.add(it.process.pid)
    apps.add(windows ? dirname(App.program) : resolve(App.program, '../../..'))
    const [target] = await until('inspector', () => fetch(`http://127.0.0.1:${port}/json/list`).then(response => response.json()), firstStartMs, () => it.alive())
    it.socket = new WebSocket(target.webSocketDebuggerUrl)
    it.waiting = new Map()
    it.count = 0
    it.socket.addEventListener('message', ({ data }) => {
      const message = JSON.parse(data)
      it.waiting.get(message.id)?.(message)
    })
    it.socket.addEventListener('close', () => { for (const answer of it.waiting.values()) answer({ error: { message: 'The app is gone' } }) })
    await Promise.race([once(it.socket, 'open'), once(it.socket, 'close')])
    await until('electron', () => it.run(`return Boolean(electron.app.isReady())`), undefined, () => it.alive())
    // Answers for the dialogs, which nobody clicks here. The last ones are kept to look at.
    await it.run(`
      globalThis.shown = []; globalThis.answer = 0; globalThis.chosen = []; globalThis.opened = []
      electron.dialog.showMessageBox = async (...all) => { shown.push(all.at(-1)); return { response: answer } }
      electron.dialog.showOpenDialog = async () => ({ canceled: !chosen.length, filePaths: chosen })
      electron.shell.openExternal = async url => { opened.push(url) }
      electron.shell.openPath = async path => { opened.push(path); return '' }
      electron.shell.showItemInFolder = path => { opened.push(path) }`)
    return it
  }
  alive() {
    const { exitCode, signalCode } = this.process
    if (exitCode !== null || signalCode !== null) throw new Error(`The app ended by itself: ${signalCode ?? `exit code ${exitCode}`}`)
  }
  send(method, params) {
    if (this.socket.readyState !== WebSocket.OPEN) return Promise.reject(new Error('The app is gone'))
    const id = ++this.count
    return new Promise((done, failed) => {
      this.waiting.set(id, message => {
        this.waiting.delete(id)
        const problem = message.error?.message ?? message.result?.exceptionDetails?.exception?.description
        if (problem) failed(new Error(problem))
        else done(message.result)
      })
      this.socket.send(JSON.stringify({ id, method, params }))
    })
  }
  async run(code) {
    const { result } = await this.send('Runtime.evaluate', {
      expression: `(async () => { const electron = process.mainModule.require('electron'); ${code} })()`, awaitPromise: true, returnByValue: true,
    })
    return result.value
  }
  /** Runs an expression in the page of the window. */
  page(code) {
    // A page that goes away meanwhile never answers.
    const late = delay(10_000).then(() => { throw new Error('The page did not answer') })
    late.catch(() => {})
    return Promise.race([this.run(`return electron.BrowserWindow.getAllWindows()[0].webContents.executeJavaScript(${JSON.stringify(code)})`), late])
  }
  /** A button of the message. The page goes away, so nothing waits for its answer. */
  press(action) { return this.page(`void setTimeout(() => document.querySelector('a[href$=${action}]').click())`) }
  url() { return this.run(`return electron.BrowserWindow.getAllWindows()[0]?.webContents.getURL() ?? ''`) }
  /** The menu of the tray is not reachable through Electron. The app builds it again and the test keeps it. */
  async click(label) {
    const { result: listener } = await this.send('Runtime.evaluate', { expression: `process.mainModule.require('electron').app.listeners('activate')[0]` })
    const { internalProperties } = await this.send('Runtime.getProperties', { objectId: listener.objectId, ownProperties: true })
    const scopes = await this.send('Runtime.getProperties', { objectId: internalProperties.find(item => item.name === '[[Scopes]]').value.objectId, ownProperties: true })
    const { result: variables } = await this.send('Runtime.getProperties', { objectId: scopes.result.find(item => item.name === '0').value.objectId, ownProperties: true })
    await this.send('Runtime.callFunctionOn', {
      objectId: variables.find(item => item.name === 'buildTrayMenu').value.objectId, arguments: [{ value: label }],
      functionDeclaration: `function (label) {
        const { Menu } = process.mainModule.require('electron'); const build = Menu.buildFromTemplate; let menu
        Menu.buildFromTemplate = template => menu = build.call(Menu, template)
        try { this() } finally { Menu.buildFromTemplate = build }
        const item = menu.items.find(item => item.label === label); if (!item) throw new Error('No menu item ' + label); item.click()
      }`,
    })
  }
  /** The next dialog after an action. */
  async dialog(action, answer = 0) {
    await this.run(`shown.length = 0; answer = ${answer}`)
    await action()
    return until('dialog', () => this.run(`return shown.at(-1)`), 90_000)
  }
  /** Web and worker, by the file that they run. */
  async children() {
    const list = await this.run(`return process._getActiveHandles().filter(item => item.spawnargs && item.exitCode === null && item.signalCode === null).map(item => [item.spawnargs.at(-1), item.pid])`)
    for (const [, pid] of list) seen.add(pid)
    return Object.fromEntries(list)
  }
  async ready(ms = 120_000) {
    await until('page', async () => await this.stuck() || (await this.url()).startsWith('http://127.0.0.1:') && this.page(`Boolean(document.querySelector('#root')?.childElementCount)`), ms, () => this.alive())
    if (await this.stuck()) throw new Error(`The app shows: ${await this.failed()}`)
    const children = await this.children()
    assert.ok(children['dist/main.js'] && children['dist/worker.js'], 'web and worker run')
    return new URL(await this.url()).origin
  }
  async stuck() { return (await this.url()).includes('failed=1') }
  async failed() {
    await until('message', async () => (await this.url()).startsWith('file:') && this.page(`!document.getElementById('actions').hidden`), 120_000)
    return this.page(`document.getElementById('title').textContent`)
  }
  async quit(how = () => this.run(`setImmediate(() => electron.app.quit())`)) {
    const { pid } = this.process
    const children = Object.values(await this.children())
    const ended = this.process.exitCode === null && this.process.signalCode === null ? once(this.process, 'exit') : undefined
    await how()
    // Node waits at its end for an inspector that is still connected.
    this.socket.close()
    await Promise.race([ended, delay(60_000).then(() => { throw new Error('The app did not end') })])
    for (const child of [pid, ...children]) assert.equal(running(child), false, `process ${child} is left`)
  }
}

/** What there is to see after a failure. */
export async function report(app, error) {
  console.error(error)
  if (app) console.error(await app.run(`return JSON.stringify({ shown, opened })`).catch(() => ''), await app.url().catch(() => ''))
  if (existsSync(join(home, 'logs/ledger.log'))) console.error(readFileSync(join(home, 'logs/ledger.log'), 'utf8').slice(-4000))
  process.exitCode = 1
  await app?.quit().catch(() => {})
}
export function nothingLeft() {
  for (const pid of seen) assert.equal(running(pid), false, `process ${pid} is left`)
}
/** Only what this script started. */
export function cleanUp() {
  for (const pid of seen) if (running(pid)) process.kill(pid, 'SIGKILL')
  rmSync(temporary, { recursive: true, force: true })
}
