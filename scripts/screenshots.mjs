/**
 * Makes the pictures of the documentation from the invented data in apps/web/dev.
 *
 *   node scripts/screenshots.mjs [DIR]
 *
 * It needs an installed Chrome or Chromium. Set CHROME to its program when it is not found.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const web = resolve(import.meta.dirname, '../apps/web')
const output = resolve(process.argv[2] ?? join(import.meta.dirname, '../docs/images'))
const pages = [['overview', '/?month=2026-11'], ['transactions', '/transactions'], ['investments', '/investments?month=2026-11'], ['utilities', '/utilities'], ['accounts', '/accounts'], ['import', '/import']]
const sizes = [{ width: 1440, height: 1000, scale: 1 }, { width: 390, height: 844, scale: 2 }]
/** The fixtures name invented things so that a test finds them. A picture reads better with names as on a street. All of them are invented. */
const names = [['合成面馆', '巷口小面馆'], ['合成午餐', '午餐'], ['合成超市', '邻里鲜超市'], ['合成日用品', '日用品'], ['合成转账', '家人转账'], ['EXAMPLE GROCER', 'HARBOUR GROCER'],
  ['示例账单', '微信账单'], ['示例单价表 https://example.com/tariff', '供电公司公布的居民电价']]
/** The day after the last import in the fixtures. */
const today = Date.UTC(2026, 11, 22, 2)

const chrome = [process.env.CHROME, '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe'].find(path => path && existsSync(path))
if (!chrome) throw new Error('No Chrome found. Set CHROME to its program.')

process.env.LEDGER_WEB_FIXTURES = '1'
const { createServer } = await import(pathToFileURL(createRequire(join(web, 'package.json')).resolve('vite')).href)
const vite = await createServer({
  root: web, configFile: join(web, 'vite.config.ts'), logLevel: 'error', server: { host: '127.0.0.1', port: 0 },
  plugins: [{ name: 'natural-names', enforce: 'pre', configureServer: server => {
    server.middlewares.use((request, response, next) => {
      if (request.url?.startsWith('/api/')) {
        const end = response.end.bind(response)
        response.end = body => end(names.reduce((text, [from, to]) => text.replaceAll(from, to), String(body)))
      }
      next()
    })
  } }],
})
const profile = mkdtempSync(join(tmpdir(), 'ledger-pictures-'))
let browser
let socket
try {
  await vite.listen()
  const origin = `http://127.0.0.1:${vite.httpServer.address().port}`
  browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--lang=zh-CN', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] })
  const address = await new Promise((done, fail) => {
    let log = ''
    const timer = setTimeout(() => fail(new Error('Chrome did not start: ' + log)), 20_000)
    browser.once('exit', () => fail(new Error('Chrome ended: ' + log)))
    browser.stderr.on('data', bytes => {
      log += bytes
      const found = log.match(/DevTools listening on (ws:\S+)/)
      if (found) { clearTimeout(timer); done(found[1]) }
    })
  })
  socket = new WebSocket(address)
  await new Promise((done, fail) => { socket.onopen = done; socket.onerror = () => fail(new Error('No connection to Chrome')) })
  const waiting = new Map()
  let last = 0
  socket.onmessage = ({ data }) => {
    const { id, result, error } = JSON.parse(data)
    const call = waiting.get(id)
    if (!call) return
    waiting.delete(id)
    if (error) call.fail(new Error(error.message))
    else call.done(result)
  }
  const send = (method, params = {}, sessionId) => new Promise((done, fail) => {
    waiting.set(++last, { done, fail })
    socket.send(JSON.stringify({ id: last, method, params, sessionId }))
  })

  mkdirSync(output, { recursive: true })
  const { targetId } = await send('Target.createTarget', { url: 'about:blank' })
  const { sessionId } = await send('Target.attachToTarget', { targetId, flatten: true })
  const tab = (method, params) => send(method, params, sessionId)
  const evaluate = async expression => {
    const { result, exceptionDetails } = await tab('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }
  await tab('Page.enable')
  await tab('Emulation.setTimezoneOverride', { timezoneId: 'Asia/Shanghai' })
  await tab('Page.addScriptToEvaluateOnNewDocument', { source: `{ const Real = Date, moved = ${today} - Real.now();
    globalThis.Date = class extends Real { constructor(...values) { values.length ? super(...values) : super(Real.now() + moved) } static now() { return Real.now() + moved } } }` })
  for (const { width, height, scale } of sizes) {
    await tab('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 })
    for (const [name, path] of pages) {
      await tab('Page.navigate', { url: origin + path })
      const text = await evaluate(`(async () => {
        let before = ''
        for (let i = 0; i < 100; i++) {
          await new Promise(done => setTimeout(done, 100))
          const now = document.querySelector('main')?.innerText ?? ''
          if (location.pathname === ${JSON.stringify(path.split('?')[0])} && now.length > 100 && now === before && !now.includes('正在加载')) return document.body.innerText
          before = now
        }
        throw new Error('The page did not finish: ' + location.pathname)
      })()`)
      const odd = text.match(/合成|示例|EXAMPLE/)
      if (odd) throw new Error(`${path} still shows ${odd[0]}. Add a name to the list in this script.`)
      const { data } = await tab('Page.captureScreenshot', { format: 'png' })
      const file = join(output, `${name}-${width}.png`)
      writeFileSync(file, Buffer.from(data, 'base64'))
      console.log(file)
    }
  }
  await send('Browser.close').catch(() => {})
} finally {
  socket?.close()
  if (browser && browser.exitCode === null) {
    const ended = new Promise(done => browser.once('exit', done))
    browser.kill()
    await ended
  }
  await vite.close()
  rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
}
