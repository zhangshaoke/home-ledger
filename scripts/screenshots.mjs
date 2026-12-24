/**
 * Makes the pictures of the documentation from the invented data in apps/web/dev:
 * whole pages for the guides, and framed parts of them for the README.
 *
 *   node scripts/screenshots.mjs [DIR]
 *
 * It needs an installed Chrome or Chromium. Set CHROME to its program when it is not found.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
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
/** An answer as 「问账本」 writes it, with the figures of the invented data. */
const answer = {
  question: '上个月花最多的是什么', state: 'done', unverified: [], cut: false,
  answer: '上个月花最多的是**居住缴费**，¥4,200，占全部支出的 29.4%，其中房租 ¥3,200。\n\n| 分类 | 金额 | 占比 |\n|---|---|---|\n| 居住缴费 | ¥4,200 | 29.4% |\n| 餐饮 | ¥3,820 | 26.7% |\n| 购物消费 | ¥2,960 | 20.7% |\n\n11 月一共支出 ¥14,286。',
  looked: [{ label: '11 月支出', href: '/transactions/categories' }, { label: '11 月居住缴费', href: '/transactions/categories/c0' }],
}
/** Parts of pages for the README. `take` finds the elements that stay. */
const card = (...titles) => `[...document.querySelectorAll('main section')].filter(card => ${JSON.stringify(titles)}.includes(card.querySelector('h2')?.textContent))`
const parts = [
  { name: 'transactions', path: '/transactions', take: `[document.querySelector('main table').closest('section')]`,
    trim: `document.querySelectorAll('main tbody tr:nth-child(n+8), main tbody tr:nth-child(2), main :is(th, td):last-child').forEach(cell => cell.remove());
      document.querySelectorAll('main td:nth-child(2)').forEach(cell => { cell.style.whiteSpace = 'nowrap' });
      [...document.querySelector('main table').closest('section').children].forEach(child => child.querySelector('table') || child.tagName === 'TABLE' || child.remove())` },
  { name: 'findings', path: '/?month=2026-11', take: card('可以优化的地方') },
  { name: 'investments', path: '/investments?month=2026-11', take: card('基金') },
  { name: 'utilities', path: '/utilities', take: card('电费', '加油费'), trim: `document.querySelectorAll('main button, main details, main section > p').forEach(part => part.remove())` },
  { name: 'ask', path: '/', chat: true, take: `[document.querySelector('aside')]`, trim: `document.querySelectorAll('aside button').forEach(button => button.textContent === '发送' || button.remove())` },
]
/** The day after the last import in the fixtures. */
const today = Date.UTC(2026, 11, 22, 2)

const image = (data, kind = '') => `<img class="${kind}" src="data:image/png;base64,${data}">`
const frame = `<style>
  * { box-sizing: border-box; margin: 0 } body { background: transparent } img { display: block; width: 100% }
  .soft { position: relative; overflow: hidden; border-radius: 20px; background: linear-gradient(135deg, #dfe6f3, #ece8e0 60%, #e4e0d8) }
  .hero { height: 712px }
  .window { position: absolute; left: 64px; top: 56px; width: 1040px; border-radius: 12px; overflow: hidden; background: #fff; box-shadow: 0 0 0 1px #16181d1a, 0 24px 60px #16181d2e }
  .bar { height: 34px; display: flex; gap: 8px; align-items: center; padding-left: 14px; background: #fff; border-bottom: 1px solid #e7e5e0 } .bar i { width: 11px; height: 11px; border-radius: 50%; background: #d9d7d1 }
  .phone { position: absolute; right: 56px; top: 118px; width: 262px; padding: 8px; border-radius: 36px; background: #16181d; box-shadow: 0 24px 60px #16181d52 } .phone img { border-radius: 28px }
  .part { padding: 50px }
  .sheet { border-radius: 14px; box-shadow: 0 0 0 1px #16181d14, 0 14px 40px #16181d1f }
  .bare { border-radius: 14px }
  .icon { width: 128px; padding: 4px } .icon img { border-radius: 27px; box-shadow: 0 0 0 1px #8b91a066 }
</style>`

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
  const open = async path => {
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
  }
  const size = (width, height, scale) => tab('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 })
  const picture = async (options = {}) => (await tab('Page.captureScreenshot', { format: 'png', ...options })).data
  const save = (name, data) => {
    const file = join(output, name)
    writeFileSync(file, Buffer.from(data, 'base64'))
    console.log(file)
  }
  const clear = async take => {
    await tab('Emulation.setDefaultBackgroundColorOverride', { color: { r: 0, g: 0, b: 0, a: 0 } })
    const data = await take()
    await tab('Emulation.setDefaultBackgroundColorOverride')
    return data
  }
  /** Draws HTML on a transparent page, so that the round corners fit a light and a dark page. */
  const draw = async (name, html, width) => {
    await tab('Page.navigate', { url: 'about:blank' })
    await size(width, 800, 2)
    await evaluate(`(async () => {
      document.body.innerHTML = ${JSON.stringify(frame + html)}
      await Promise.all([...document.images].map(image => image.decode()))
    })()`)
    const height = await evaluate('Math.ceil(document.body.lastElementChild.getBoundingClientRect().height)')
    save(name, await clear(() => picture({ ...(name.endsWith('.webp') && { format: 'webp', quality: 95 }), clip: { x: 0, y: 0, width, height, scale: 1 }, captureBeyondViewport: true })))
  }

  for (const { width, height, scale } of sizes) {
    await size(width, height, scale)
    for (const [name, path] of pages) {
      await open(path)
      save(`${name}-${width}.png`, await picture())
    }
  }

  await size(1280, 800, 2)
  await open('/?month=2026-11')
  const desktop = await picture()
  await size(390, 800, 2)
  await open('/?month=2026-11')
  const phone = await picture()
  await draw('hero.webp', `<div class="soft hero"><div class="window"><div class="bar"><i></i><i></i><i></i></div>${image(desktop)}</div><div class="phone">${image(phone)}</div></div>`, 1280)

  for (const { name, path, take, trim = '', chat } of parts) {
    await size(1000, 1400, 2)
    if (chat) {
      await open(path)
      await evaluate(`fetch('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"chatEnabled":true}' }).then(response => { if (!response.ok) throw new Error('No settings') })`)
      await evaluate(`sessionStorage.setItem('ledger:chat', ${JSON.stringify(JSON.stringify([answer]))})`)
    }
    await open(path)
    if (chat) await evaluate(`(async () => {
      [...document.querySelectorAll('header button')].find(button => button.textContent === '问账本').click()
      await new Promise(done => setTimeout(done, 700))
    })()`)
    // Only the chosen part stays, as wide as in every other picture.
    const box = await evaluate(`(async () => {
      ${trim}
      const taken = ${take}
      if (!taken.length || taken.includes(null)) throw new Error('Nothing found for ${name}')
      const stage = document.createElement('div')
      stage.style.cssText = 'position:absolute;inset:0 auto auto 0;z-index:9;width:860px;display:grid;gap:14px;align-items:stretch;grid-template-columns:repeat(' + taken.length + ',minmax(0,1fr))'
      taken.forEach(part => { part.style.cssText = 'position:static;width:auto;height:auto;border:0;box-shadow:none;margin:0'; stage.append(part) })
      document.body.replaceChildren(stage)
      document.documentElement.style.background = document.body.style.background = 'transparent'
      document.activeElement?.blur()
      await new Promise(done => setTimeout(done, 200))
      return { x: 0, y: 0, width: 860, height: Math.ceil(stage.getBoundingClientRect().height), count: taken.length }
    })()`)
    const { count, ...clip } = box
    const data = await clear(() => picture({ clip: { ...clip, scale: 1 } }))
    await draw(`${name}.webp`, `<div class="soft part">${image(data, count > 1 ? 'bare' : 'sheet')}</div>`, 960)
  }

  await draw('icon.png', `<div class="icon">${image(readFileSync(join(web, 'public/ledger-512.png')).toString('base64'))}</div>`, 128)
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
