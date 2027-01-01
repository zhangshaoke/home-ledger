// Drives the packed app from outside, with synthetic data in a folder of its own.
//   node scripts/smoke.mjs <program>              the program inside the .app
//   node scripts/smoke.mjs <program> --visible    the same with its windows, for a machine that nobody works on
//   node scripts/smoke.mjs --installer <setup>    Windows: installs, tests in the usual folders and uninstalls
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { scryptSync } from 'node:crypto'
import { once } from 'node:events'
import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { networkInterfaces } from 'node:os'
import { dirname, join } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { App, cleanUp, environment, files, firstStartMs, home, install, installer, nothingLeft, programOf, programs, report, running, step, temporary, until, windows } from './app.mjs'

const password = 'synthetic-desktop-password'
const program = App.program = programOf(files[0])
const settings = () => JSON.parse(readFileSync(join(home, 'settings.json'), 'utf8'))
const backups = () => readdirSync(join(home, 'data/backups')).filter(name => name.endsWith('.db'))

const service = join(dirname(program), windows ? 'resources/service' : '../Resources/service')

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
    install(files[0])
    const links = join(process.env.APPDATA, 'Microsoft/Windows/Start Menu/Programs')
    assert.ok(existsSync(join(links, '家庭账本.lnk')), 'start menu')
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
  assert.throws(nothingLeft, /is left/, 'it would notice a process that is left')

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
    execFileSync(files[0], ['/S'], { timeout: 180_000 })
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
  nothingLeft()
  step('passed')
} catch (error) {
  await report(app, error)
} finally {
  taken?.close()
  cleanUp()
}
process.exit()
