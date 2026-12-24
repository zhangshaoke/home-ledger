// Drives the packed app from outside, with synthetic data in a folder of its own.
//   node scripts/smoke.mjs <program>              the program inside the .app
//   node scripts/smoke.mjs <program> --visible    the same with its windows, for a machine that nobody works on
//   node scripts/smoke.mjs --installer <setup>    Windows: installs, tests in the usual folders and uninstalls
// It reads the main process through its inspector, so the app needs no code for tests.
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { networkInterfaces, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'

const windows = process.platform === 'win32'
const [mode, argument] = process.argv.slice(2)
const installer = mode === '--installer' ? resolve(argument) : undefined
const password = 'synthetic-desktop-password'
const programs = windows && join(process.env.LOCALAPPDATA, 'Programs/home-ledger')
// An installed app is tested with the folder that it really uses. That is only for a machine that is thrown away.
const temporary = mkdtempSync(join(tmpdir(), 'home-ledger-smoke-'))
const quiet = !installer && argument !== '--visible'
const program = installer ? join(programs, 'Home Ledger.exe') : quiet && !windows ? hiddenCopy(resolve(mode)) : resolve(mode)
const home = installer ? join(process.env.APPDATA, 'Home Ledger') : join(temporary, '账本 #1 50% 测试')
if (installer && existsSync(home)) throw new Error(`${home} exists already`)

/** macOS shows the icon of an app before its first line runs, unless the bundle says that it has none. */
function hiddenCopy(original) {
  const bundle = resolve(original, '../../..')
  const copy = join(temporary, basename(bundle))
  execFileSync('cp', ['-Rc', bundle, copy])
  execFileSync('plutil', ['-replace', 'LSUIElement', '-bool', 'true', join(copy, 'Contents/Info.plist')])
  execFileSync('codesign', ['--force', '--sign', '-', copy], { stdio: 'ignore' })
  return join(copy, 'Contents/MacOS', basename(original))
}

const began = Date.now()
const step = name => console.log(`${((Date.now() - began) / 1000).toFixed(1).padStart(6)} s  ${name}`)
/** `alive` throws when waiting has no use any more. */
async function until(what, check, ms = 60_000, alive = () => {}) {
  for (const deadline = Date.now() + ms; ;) {
    const result = await Promise.resolve().then(check).catch(() => undefined)
    if (result) return result
    alive()
    if (Date.now() > deadline) throw new Error(`Timed out: ${what}`)
    await delay(100)
  }
}
/** An app for Intel is translated at its first start on Apple silicon: its own program, and then the Node that it brings. */
const firstStartMs = 240_000
const running = pid => { try { process.kill(pid, 0); return true } catch { return false } }
async function freePort() {
  const server = createServer().listen(0, '127.0.0.1')
  await once(server, 'listening')
  const { port } = server.address()
  server.close()
  await once(server, 'close')
  return port
}
const settings = () => JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8'))
const backups = () => readdirSync(join(home, 'data/backups')).filter(name => name.endsWith('.db'))

const service = join(dirname(program), windows ? 'resources/service' : '../Resources/service')
const environment = { ...process.env }
delete environment.ELECTRON_RUN_AS_NODE
if (!installer) environment.LEDGER_DESKTOP_DATA = home
if (quiet) environment.LEDGER_DESKTOP_QUIET = '1'

const seen = new Set()
class App {
  static async start(args = []) {
    const it = new App()
    const port = await freePort()
    it.process = spawn(program, [`--inspect=127.0.0.1:${port}`, ...args], { env: environment, stdio: 'ignore' })
    seen.add(it.process.pid)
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

const header = '交易时间,交易类型,交易对方,商品,收/支,金额(元),支付方式,当前状态,交易单号,商户单号,备注'
const statement = (name, rows) => new File([['微信支付账单明细', '导出时间：[2026-02-01 12:00:00]', `共${rows.length}笔记录`, header,
  ...rows.map(([id, amount]) => `2026-01-23 19:30:00,商户消费,示例商户,测试账单,支出,${amount},零钱,支付成功,${id},,`)].join('\r\n')], name)

class Client {
  constructor(origin) { this.origin = origin }
  async send(path, method = 'GET', body) {
    const form = body instanceof FormData
    return fetch(`${this.origin}/api/${path}`, {
      method, headers: { origin: this.origin, ...(this.cookie && { cookie: this.cookie }), ...(body && !form && { 'content-type': 'application/json' }) }, body: form ? body : body && JSON.stringify(body),
    })
  }
  async login() {
    const setup = await this.send('setup')
    const needed = setup.ok && (await setup.json()).needed
    const response = await this.send(needed ? 'setup' : 'login', 'POST', { password })
    assert.ok(response.ok, `login: ${response.status}`)
    this.cookie = response.headers.get('set-cookie').split(';')[0]
    return needed
  }
  upload(name, rows) {
    const form = new FormData()
    form.set('file', statement(name, rows))
    return this.send('imports/upload', 'POST', form)
  }
  async files() {
    const response = await this.send('imports')
    assert.equal(response.status, 200)
    return (await response.json()).map(item => `${item.filename} ${item.status}`).sort()
  }
}

let app
let taken
try {
  if (installer) {
    step('silent install')
    execFileSync(installer, ['/S'], { timeout: 120_000 })
    assert.ok(existsSync(program), 'the program is installed')
    const links = join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs')
    assert.ok(existsSync(join(links, '家庭账本.lnk')), 'start menu')
    // It can start by itself after the installation.
    execFileSync(program, ['--quit'], { timeout: 60_000 })
    rmSync(home, { recursive: true, force: true })
  }
  // Without the setup page of the service the password comes from outside.
  const setup = readdirSync(join(service, 'dist'), { recursive: true }).some(name => name.endsWith('.js') && readFileSync(join(service, 'dist', name), 'utf8').includes('owner-password'))
  if (!setup) {
    const salt = Buffer.alloc(16, 1)
    environment.LEDGER_PASSWORD_HASH = `scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}`
    environment.LEDGER_ORIGIN = 'http://127.0.0.1:3691'
  }

  step('start while the port is taken')
  taken = createServer().listen(3690, '127.0.0.1')
  await once(taken, 'listening')
  const start = Date.now()
  app = await App.start()
  const answered = Date.now()
  let origin = await app.ready(firstStartMs)
  console.log(`          the first start took ${((Date.now() - start) / 1000).toFixed(1)} s, the app itself answered after ${((answered - start) / 1000).toFixed(1)} s`)
  assert.notEqual(origin, 'http://127.0.0.1:3690')
  assert.equal(origin, `http://127.0.0.1:${settings().port}`)
  taken.close()

  step('only this computer can reach it')
  const { port } = new URL(origin)
  const outside = Object.values(networkInterfaces()).flat().find(item => item.family === 'IPv4' && !item.internal)
  if (outside && setup) await assert.rejects(fetch(`http://${outside.address}:${port}/api/health`, { signal: AbortSignal.timeout(3000) }))
  assert.equal(await app.page(`[typeof require, typeof process, typeof module].join()`), 'undefined,undefined,undefined')
  await app.page(`void (location.href = 'https://example.invalid/away')`)
  await app.page(`void window.open('https://example.invalid/new')`)
  await until('links open outside', () => app.run(`return opened.length === 2`))
  assert.ok((await app.url()).startsWith(origin))

  step('login and import')
  const client = new Client(origin)
  assert.equal(await client.login(), setup)
  assert.equal((await client.upload('first.csv', [['synthetic-1', '12.34']])).status, 201)
  const [first] = await client.files()
  assert.match(first, /^first\.csv /)

  step('the page in the window: file input and downloads')
  await app.page(`fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password: '${password}' }) }).then(r => r.status)`)
  assert.equal(await app.page(`(() => { const form = new FormData(); form.set('file', new File(['x'], 'page.csv')); return fetch('/api/imports/upload', { method: 'POST', body: form }).then(r => r.status) })()`), 201)
  await app.run(`const [w] = electron.BrowserWindow.getAllWindows(); globalThis.saved = undefined
    w.webContents.session.once('will-download', (_event, item) => { item.setSavePath(${JSON.stringify(join(temporary, 'download.txt'))}); item.once('done', (_e, state) => { saved = state }) })`)
  await app.page(`void Object.assign(document.createElement('a'), { href: URL.createObjectURL(new Blob(['synthetic'])), download: 'x.txt' }).click()`)
  await until('download', () => app.run(`return saved === 'completed'`))

  step('backup and restore from the menu')
  const known = await client.files()
  const made = await app.dialog(() => app.click('立即备份'))
  assert.equal(made.message, '备份好了')
  const file = made.detail.split('\n')[0]
  assert.ok(existsSync(file))
  await client.upload('later.csv', [['synthetic-2', '5.00']])
  assert.equal((await client.files()).length, known.length + 1)
  await app.run(`chosen = [${JSON.stringify(file)}]`)
  await app.dialog(() => app.click('从备份恢复…'))
  await until('restored', () => app.run(`return shown.at(-1).message === '已经恢复'`), 120_000)
  await app.ready()
  assert.deepEqual(await client.files().catch(async () => { await client.login(); return client.files() }), known)
  writeFileSync(join(temporary, 'broken.db'), 'synthetic damage')
  await app.run(`chosen = [${JSON.stringify(join(temporary, 'broken.db'))}]`)
  await app.dialog(() => app.click('从备份恢复…'))
  await until('refused', () => app.run(`return shown.at(-1).message === '没能恢复'`), 120_000)
  await app.ready()
  assert.deepEqual(await client.files(), known)

  step('second start shows the first window')
  await app.run(`electron.BrowserWindow.getAllWindows()[0].close()`)
  await until('closed', () => app.run(`return electron.BrowserWindow.getAllWindows().length === 0`))
  await until('hint', () => app.run(`return shown.at(-1).message === '家庭账本还在运行'`))
  assert.ok((await fetch(`${origin}/api/health`)).ok, 'it runs without a window')
  const second = spawn(program, [], { env: environment, stdio: 'ignore' })
  await Promise.race([once(second, 'exit'), delay(30_000).then(() => { throw new Error('A second app runs') })])
  assert.equal(await app.ready(), origin)

  step('after sleep')
  const before = await app.children()
  await app.run(`electron.powerMonitor.emit('resume')`)
  await until('worker again', async () => { const now = await app.children(); return now['dist/worker.js'] && now['dist/worker.js'] !== before['dist/worker.js'] })
  assert.equal((await app.children())['dist/main.js'], before['dist/main.js'])
  await delay(1500)

  step('crashes of web and worker')
  for (const name of ['dist/main.js', 'dist/worker.js', 'dist/main.js']) {
    const { [name]: pid } = await app.children()
    process.kill(pid, 'SIGKILL')
    await until(`${name} again`, async () => { const { [name]: next } = await app.children(); return next && next !== pid })
    await until('health', () => fetch(`${origin}/api/health`).then(response => response.ok))
    await delay(2500)
  }
  process.kill((await app.children())['dist/worker.js'], 'SIGKILL')
  assert.equal(await app.failed(), '后台任务没能启动')
  assert.deepEqual(await app.children(), {})
  await app.press('log')
  await until('log', () => app.run(`return opened.at(-1).endsWith('ledger.log')`))
  await app.press('retry')
  await until('another try', async () => !(await app.stuck()))
  assert.equal(await app.ready(), origin)

  step('quit during an import')
  const upload = client.upload('running.csv', Array.from({ length: 8000 }, (_, i) => [`running-${i}`, '1.00'])).then(response => response.status, () => 'cut')
  await delay(250)
  await app.quit(windows ? () => execFileSync(program, ['--quit'], { env: environment, timeout: 60_000 }) : () => app.process.kill('SIGTERM'))
  console.log(`          the import answered: ${await upload}`)

  step('start again: same address, same data')
  app = await App.start()
  assert.equal(await app.ready(), origin)
  const after = await client.files()
  for (const name of known) assert.ok(after.includes(name), name)
  await app.quit()

  step('an update makes a backup first')
  const count = backups().length
  writeFileSync(join(home, 'settings.json'), JSON.stringify({ ...settings(), migration: 'an earlier one' }))
  app = await App.start(['--hidden'])
  origin = await until('health', () => fetch(`${origin}/api/health`).then(response => response.ok && origin))
  await until('worker', async () => (await app.children())['dist/worker.js'])
  assert.ok(backups().length > count)
  assert.notEqual(settings().migration, 'an earlier one')
  await app.quit()

  step('broken database, restored from the message')
  for (const suffix of ['-wal', '-shm']) rmSync(join(home, 'data/ledger.db' + suffix), { force: true })
  renameSync(join(home, 'data/ledger.db'), join(home, 'data/moved'))
  writeFileSync(join(home, 'data/ledger.db'), 'synthetic damage '.repeat(500))
  app = await App.start()
  assert.equal(await app.failed(), '账本文件打不开')
  await app.run(`chosen = [${JSON.stringify(file)}]; answer = 0`)
  await app.press('restore')
  await until('restoring', async () => !(await app.stuck()))
  assert.equal(await app.ready(), origin)
  assert.deepEqual(await client.files().catch(async () => { await client.login(); return client.files() }), known)

  if (setup) {
    step('forgotten password')
    await app.dialog(() => app.click('忘记密码…'))
    await until('setup', () => fetch(`${origin}/api/setup`).then(response => response.json()).then(({ needed }) => needed))
    await app.ready()
    assert.equal(await client.login(), true)
    assert.deepEqual(await client.files(), known)
  }
  step('about')
  assert.match((await app.dialog(() => app.click('关于'))).message, /^家庭账本 \d+\.\d+\.\d+$/)
  await app.quit(() => app.click('退出'))
  app = undefined

  if (installer) {
    step('install over the running app, then uninstall')
    app = await App.start()
    await app.ready()
    const children = Object.values(await app.children())
    app.socket.close()
    execFileSync(installer, ['/S'], { timeout: 180_000 })
    for (const pid of [app.process.pid, ...children]) assert.equal(running(pid), false)
    execFileSync(program, ['--quit'], { timeout: 60_000 })
    app = await App.start()
    await app.ready()
    assert.deepEqual(await client.files(), known)
    await app.quit()
    app = undefined
    execFileSync(join(programs, readdirSync(programs).find(name => /^Uninstall .*\.exe$/.test(name))), ['/S'], { timeout: 120_000 })
    await until('uninstalled', () => !existsSync(program))
    // The uninstaller goes on in a copy of itself.
    await until('no start menu entry', () => !existsSync(join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs/家庭账本.lnk')))
    await delay(3000)
    assert.ok(existsSync(join(home, 'data/ledger.db')), 'the ledger is kept')
  }
  for (const pid of seen) assert.equal(running(pid), false, `process ${pid} is left`)
  step('passed')
} catch (error) {
  console.error(error)
  if (app) console.error(await app.run(`return JSON.stringify({ shown, opened })`).catch(() => ''), await app.url().catch(() => ''))
  if (existsSync(join(home, 'logs/ledger.log'))) console.error(readFileSync(join(home, 'logs/ledger.log'), 'utf8').slice(-4000))
  process.exitCode = 1
  await app?.quit().catch(() => {})
} finally {
  taken?.close()
  // Only what this script started.
  for (const pid of seen) if (running(pid)) process.kill(pid, 'SIGKILL')
  rmSync(temporary, { recursive: true, force: true })
}
process.exit()
