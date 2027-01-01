import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const places = ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Chromium.app/Contents/MacOS/Chromium',
  '/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/chromium-browser', 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe']

/** An installed Chrome or Chromium without a window, with one tab. Set CHROME to its program when it is not found. */
export async function openChrome() {
  const chrome = [process.env.CHROME, ...places].find(path => path && existsSync(path))
  if (!chrome) throw new Error('No Chrome found. Set CHROME to its program.')
  const profile = mkdtempSync(join(tmpdir(), 'ledger-pictures-'))
  const browser = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, '--no-first-run', '--hide-scrollbars', '--lang=zh-CN', 'about:blank'],
    { stdio: ['ignore', 'ignore', 'pipe'] })
  const ended = new Promise(done => browser.once('exit', done))
  let socket
  let quit
  async function close() {
    // Its other processes still write into the profile for a moment, unless it closes by itself.
    if (quit) await Promise.race([quit().catch(() => {}).then(() => ended), new Promise(done => setTimeout(done, 5_000))])
    socket?.close()
    if (browser.exitCode === null && browser.signalCode === null) browser.kill()
    await ended
    rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })
  }
  try {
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
    quit = () => send('Browser.close')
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
    return {
      tab, evaluate, close,
      size: (width, height, scale) => tab('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: scale, mobile: width < 600 }),
      /** Opens a page of the ledger and returns its text once it does not change any more. */
      async open(url) {
        await tab('Page.navigate', { url })
        return evaluate(`(async () => {
          let before = ''
          for (let i = 0; i < 100; i++) {
            await new Promise(done => setTimeout(done, 100))
            const now = document.querySelector('main')?.innerText ?? ''
            if (location.pathname === ${JSON.stringify(new URL(url).pathname)} && now.length > 100 && now === before && !now.includes('正在加载')) return document.body.innerText
            before = now
          }
          throw new Error('The page did not finish: ' + location.pathname)
        })()`)
      },
    }
  } catch (error) {
    await close()
    throw error
  }
}
