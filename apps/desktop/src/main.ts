import {
  app, BrowserWindow, dialog, Menu, nativeImage, powerMonitor, session, shell, Tray, type MenuItemConstructorOptions, type MessageBoxOptions,
} from 'electron'
import { existsSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { setTimeout as delay } from 'node:timers/promises'
import { Log } from './log'
import { Service, ServiceFailure, wasStopped, type Step } from './service'
import { SettingsFile } from './settings'

const mac = process.platform === 'darwin'
const releases = 'https://github.com/zhangshaoke/home-ledger/releases'
const resources = app.isPackaged ? process.resourcesPath : join(__dirname, '../resources')
const assets = join(__dirname, '../assets')

/** LEDGER_DESKTOP_DATA is for tests, which must not touch the books of the user. */
const home = process.env.LEDGER_DESKTOP_DATA ? resolve(process.env.LEDGER_DESKTOP_DATA) : join(app.getPath('appData'), 'Home Ledger')
app.setPath('userData', home)
const onlyQuit = process.argv.includes('--quit')
// The one that only ends another app leaves the browser files of that one alone.
app.setPath('sessionData', onlyQuit ? join(app.getPath('temp'), 'home-ledger-quit') : join(home, 'browser'))
if (onlyQuit) app.disableHardwareAcceleration()
app.setAppLogsPath(join(home, 'logs'))
// The buttons that the browser part adds, as in a file input, follow this and not the page.
app.commandLine.appendSwitch('lang', 'zh-CN')
/** For tests on a computer that somebody works on: nothing appears and nothing takes the focus. */
const quiet = process.env.LEDGER_DESKTOP_QUIET === '1'
if (quiet && mac) app.setActivationPolicy('prohibited')
if (!mac) app.setAppUserModelId('io.github.zhangshaoke.home-ledger')

const messages: Record<Step, [string, string]> = {
  files: ['打不开账本的数据文件夹', '请看看磁盘是不是满了，或者数据文件夹能不能写入，然后再试一次。'],
  backup: ['更新前没能备份账本', '为了安全，更新没有继续，账本没有改动。可能是磁盘满了，或者账本文件损坏。可以再试一次，或者从备份恢复。'],
  migrate: ['账本文件打不开', '账本文件可能损坏了，或者它来自更新的版本。可以再试一次，安装最新版本，或者从备份恢复。'],
  web: ['账本没能启动', '可以再试一次。如果还是不行，请查看日志，或者从备份恢复。'],
  worker: ['后台任务没能启动', '自动收账单、更新价格和每天备份都靠它。可以再试一次。如果还是不行，请查看日志。'],
}

let window: BrowserWindow | undefined
let tray: Tray | undefined
let failure: ServiceFailure | undefined
let quitting = false
let stopped = false
let poweringOff = false
/** Restoring and resetting stop the service. Only one of them at a time. */
let busy = false

const log = new Log(join(home, 'logs/ledger.log'))
const settings = new SettingsFile(join(home, 'settings.json'))
const data = join(home, 'data')
const service = new Service({
  node: join(resources, 'node', mac ? 'node' : 'node.exe'), service: join(resources, 'service'), web: join(resources, 'web'), data,
}, settings, log, {
  restarted: () => show(),
  failed: error => { failure = error; openWindow() },
})

if (quiet) {
  const note = (what: string, text: unknown) => log.write('quiet', `${what}: ${typeof text === 'string' ? text : JSON.stringify(text)}`)
  dialog.showMessageBox = async (...all: unknown[]) => {
    const options = all.at(-1) as MessageBoxOptions
    note('dialog', options.message)
    return { response: options.cancelId ?? 0, checkboxChecked: false }
  }
  dialog.showOpenDialog = async () => { note('dialog', 'open a file'); return { canceled: true, filePaths: [] } }
  shell.openExternal = async url => note('open', url)
  shell.openPath = async path => { note('open', path); return '' }
  shell.showItemInFolder = path => note('open', path)
}

const isOwn = (url: string) => URL.canParse(url) && new URL(url).origin === service.address
const openOutside = (url: string) => { if (/^(?:https?|mailto):/i.test(url)) void shell.openExternal(url) }

/** Loads what fits the state into the window that is open. */
function show() {
  if (!window || quitting) return
  if (service.running && !busy) return void window.loadURL(service.address).catch(() => {})
  const query = failure && !busy ? { title: messages[failure.step][0], text: messages[failure.step][1], failed: '1' } : undefined
  void window.loadFile(join(assets, 'status.html'), query && { query }).catch(() => {})
}

function openWindow() {
  if (quitting) return
  if (window) {
    if (!quiet) {
      if (window.isMinimized()) window.restore()
      window.show()
      window.focus()
    }
    if (!service.running || !isOwn(window.webContents.getURL())) show()
    return
  }
  if (mac && !quiet) void app.dock?.show()
  window = new BrowserWindow({
    width: 1280, height: 860, minWidth: 390, minHeight: 500, title: '家庭账本', backgroundColor: '#f5f4f0', autoHideMenuBar: true, show: !quiet,
    webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true, webviewTag: false, spellcheck: false, devTools: !app.isPackaged },
  })
  const { webContents } = window
  const navigate = (event: { preventDefault(): void; url: string }) => {
    if (isOwn(event.url)) return
    event.preventDefault()
    const [, action] = /^https:\/\/action\.invalid\/(\w+)$/.exec(event.url) ?? []
    // Only the page of this app has these buttons.
    if (action) {
      if (webContents.getURL().startsWith('file:')) act(action)
    } else openOutside(event.url)
  }
  webContents.on('will-navigate', navigate)
  webContents.on('will-redirect', navigate)
  webContents.setWindowOpenHandler(({ url }) => {
    if (isOwn(url)) void window?.loadURL(url).catch(() => {})
    else openOutside(url)
    return { action: 'deny' }
  })
  webContents.on('render-process-gone', () => show())
  window.on('closed', () => {
    window = undefined
    if (quitting) return
    if (mac) app.dock?.hide()
    if (settings.values.hintShown) return
    settings.save({ hintShown: true })
    void tell({
      message: '家庭账本还在运行', detail: `窗口关了以后，它会继续收账单和更新价格。\n要再打开或退出，请点${mac ? '屏幕右上角菜单栏' : '任务栏右下角'}里的账本图标。`,
    })
  })
  show()
}

function act(action: string) {
  if (action === 'retry') void start()
  else if (action === 'log') void openLog()
  else if (action === 'restore') void restore()
  else if (action === 'quit') app.quit()
}

async function openLog() {
  if (await shell.openPath(log.path)) shell.showItemInFolder(log.path)
}

function tell(options: MessageBoxOptions) {
  // Without a window the message would open behind the other programs.
  if (!window && !quiet) app.focus({ steal: true })
  return window ? dialog.showMessageBox(window, options) : dialog.showMessageBox(options)
}
const confirm = async (message: string, detail: string, button: string) =>
  (await tell({ type: 'warning', message, detail, buttons: [button, '取消'], defaultId: 1, cancelId: 1, noLink: true })).response === 0

async function start() {
  failure = undefined
  const starting = service.start()
  show()
  try {
    await starting
  } catch (error) {
    if (wasStopped(error)) return
    failure = error instanceof ServiceFailure ? error : new ServiceFailure('web')
    openWindow()
  }
  show()
}

/** Stops the service, changes something and starts it again, whatever came of the change. */
async function whileStopped(change: () => unknown) {
  busy = true
  show()
  try {
    await service.stop()
    await change()
  } finally {
    busy = false
    if (!quitting) await start()
  }
}

async function backup() {
  try {
    const file = await service.backup()
    const { response } = await tell({
      message: '备份好了', detail: `${file}\n\n备份里是全部账目，不含原始账单文件和密码。请偶尔复制一份到别的硬盘。`, buttons: ['好', '打开文件夹'], defaultId: 0, cancelId: 0, noLink: true,
    })
    if (response === 1) shell.showItemInFolder(file)
  } catch {
    await tell({ type: 'error', message: '没能备份', detail: '请看看磁盘是不是满了。原因写在日志里。' })
  }
}

async function restore() {
  if (busy) return
  const options = {
    title: '选择备份', defaultPath: existsSync(service.backups) ? service.backups : data, properties: ['openFile' as const], filters: [{ name: '账本备份', extensions: ['db'] }],
  }
  if (!window && !quiet) app.focus({ steal: true })
  const { filePaths: [file] } = await (window ? dialog.showOpenDialog(window, options) : dialog.showOpenDialog(options))
  if (!file || busy || !await confirm('用这份备份替换现在的账本？', `${file}\n\n备份之后记的账会看不到。现在的账本会改名留在数据文件夹里，不会删除。`, '恢复') || busy) return
  let restored = false
  await whileStopped(async () => {
    restored = await service.restore(file).then(() => true, () => false)
  })
  if (quitting) return
  if (!restored) await tell({ type: 'error', message: '没能恢复', detail: '这个文件不是完整的账本备份。现在的账本没有改动。' })
  else if (service.running) await tell({ message: '已经恢复', detail: '现在看到的是备份里的账本。' })
}

async function forgetPassword() {
  if (busy) return
  const file = join(data, 'secrets/owner-password')
  if (!existsSync(file)) return void await tell({ message: '还没有设置登录密码', detail: '打开账本后就可以设置。' })
  if (!await confirm('重新设置登录密码？', '旧的登录密码会删除，下次打开时设置一个新的。账目、邮箱和其他设置都不变。', '删除旧密码') || busy) return
  await whileStopped(() => rmSync(file, { force: true }))
  openWindow()
}

async function about() {
  const { response } = await tell({
    message: `家庭账本 ${app.getVersion()}`, detail: `数据只存在这台电脑上：\n${data}\n\n这个应用不会自动更新。新版本在：\n${releases}`, buttons: ['好', '查看新版本'], defaultId: 0, cancelId: 0, noLink: true,
  })
  if (response === 1) openOutside(releases)
}

// Windows compares the arguments too, so they are the same in both calls.
const loginItem = mac ? {} : { args: ['--hidden'] }
async function toggleLogin(on: boolean) {
  if (mac && on && !app.isInApplicationsFolder()) {
    await tell({ message: '请先把家庭账本放进「应用程序」文件夹', detail: '放进去以后从那里打开，再选「开机时启动」。' })
  } else {
    app.setLoginItemSettings({ openAtLogin: on, ...loginItem })
    if (mac && on && app.getLoginItemSettings().status === 'requires-approval') {
      await tell({ message: '还需要你同意', detail: '请打开「系统设置」>「通用」>「登录项与扩展」，允许家庭账本。' })
    }
  }
  buildTrayMenu()
}

function buildTrayMenu() {
  const menu = Menu.buildFromTemplate([
    { label: '打开家庭账本', click: openWindow },
    { label: '在浏览器打开', click: () => { if (service.running) openOutside(service.address); else openWindow() } },
    { type: 'separator' },
    { label: '立即备份', click: () => void backup() },
    { label: '从备份恢复…', click: () => void restore() },
    { label: '打开数据文件夹', click: () => void shell.openPath(data) },
    { type: 'separator' },
    { label: '开机时启动', type: 'checkbox', checked: app.getLoginItemSettings(loginItem).openAtLogin, click: item => void toggleLogin(item.checked) },
    { label: '忘记密码…', click: () => void forgetPassword() },
    { label: '关于', click: () => void about() },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ])
  tray?.setContextMenu(menu)
}

function buildAppMenu() {
  const template: MenuItemConstructorOptions[] = [
    ...(mac ? [{ label: '家庭账本', submenu: [
      { label: '关于家庭账本', click: () => void about() }, { type: 'separator' },
      { label: '隐藏家庭账本', role: 'hide' }, { label: '隐藏其他', role: 'hideOthers' }, { label: '全部显示', role: 'unhide' }, { type: 'separator' },
      { label: '退出家庭账本', role: 'quit' },
    ] } satisfies MenuItemConstructorOptions] : []),
    { label: '编辑', submenu: [
      { label: '撤销', role: 'undo' }, { label: '重做', role: 'redo' }, { type: 'separator' },
      { label: '剪切', role: 'cut' }, { label: '复制', role: 'copy' }, { label: '粘贴', role: 'paste' }, { label: '全选', role: 'selectAll' },
    ] },
    { label: '显示', submenu: [
      { label: '重新载入', accelerator: 'CmdOrCtrl+R', click: show }, { type: 'separator' },
      { label: '实际大小', role: 'resetZoom' }, { label: '放大', role: 'zoomIn' }, { label: '缩小', role: 'zoomOut' }, { type: 'separator' },
      { label: '全屏', role: 'togglefullscreen' },
    ] },
    { label: '窗口', submenu: [{ label: '最小化', role: 'minimize' }, { label: '关闭窗口', role: 'close' }] },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

function run() {
  app.on('second-instance', (_event, argv) => {
    if (argv.includes('--quit')) app.quit()
    else openWindow()
  })
  app.on('activate', openWindow)
  // The window can go, the app stays in the menu bar.
  app.on('window-all-closed', () => {})
  app.on('before-quit', event => {
    quitting = true
    if (stopped) return
    // Holding the end back now would stop the shutdown of the computer.
    if (poweringOff) return service.leave()
    event.preventDefault()
    window?.destroy()
    void service.stop().finally(() => {
      stopped = true
      app.quit()
    })
  })

  void app.whenReady().then(async () => {
    log.write('app', `Version ${app.getVersion()} on ${process.platform} ${process.arch} ${process.getSystemVersion()}`)
    session.defaultSession.setPermissionRequestHandler((_contents, permission, decide) => decide(permission === 'clipboard-sanitized-write'))
    session.defaultSession.setPermissionCheckHandler((_contents, permission) => permission === 'clipboard-sanitized-write')
    // Nothing but the own address is loaded, and that needs no proxy.
    await session.defaultSession.setProxy({ mode: 'direct' })
    powerMonitor.on('shutdown', () => { poweringOff = true })
    powerMonitor.on('resume', () => void service.wake())

    buildAppMenu()
    if (!quiet) {
      tray = new Tray(nativeImage.createFromPath(join(assets, mac ? 'trayTemplate.png' : 'tray.png')))
      tray.setToolTip('家庭账本')
      if (!mac) tray.on('click', openWindow)
    }
    buildTrayMenu()

    const hidden = mac ? app.getLoginItemSettings().wasOpenedAtLogin : process.argv.includes('--hidden')
    if (hidden) app.dock?.hide()
    else openWindow()
    await start()
  })
}

/** For the installer: ends the app that is running and returns when it is gone. */
async function quitOther() {
  for (let second = 0; second < 40 && !app.requestSingleInstanceLock(); second++) await delay(1000)
  app.exit()
}

const first = app.requestSingleInstanceLock()
if (onlyQuit) {
  if (first) app.exit()
  else void quitOther()
} else if (first) run()
else app.quit()
