// Updates the packed app from a published version and goes back, see scripts/rehearse-update.mjs in the root. Run `pnpm build` there first.
//   node scripts/update.mjs <old program> <new program> [--visible]    the programs inside the two .app
//   node scripts/update.mjs --installer <old setup> <new setup>        Windows: each setup is installed over the other version
import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { Ledger, rehearse } from '../../../scripts/rehearse-update.mjs'
import { App, cleanUp, files, firstStartMs, home, install, installer, nothingLeft, programOf, report, step, temporary, until } from './app.mjs'

process.env.REHEARSAL_PICTURES = 'false'
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const programs = installer ? undefined : { old: programOf(files[0]), new: programOf(files[1]) }
const setups = { old: files[0], new: files[1] }

/** Where the program of a version keeps its migrations. An installed one is only there while it is the last that was installed. */
const migrationOf = program => readdirSync(join(dirname(program), process.platform === 'darwin' ? '../Resources' : 'resources', 'service/prisma/migrations')).filter(name => /^\d/.test(name)).sort().at(-1)
const migration = which => {
  if (installer) install(setups[which])
  return migrationOf(installer ? programOf() : programs[which])
}
const backups = () => existsSync(join(home, 'data/backups')) ? readdirSync(join(home, 'data/backups')).filter(name => name.endsWith('.db')) : []

let app
let own
const ledger = {
  async start(which) {
    await app?.quit()
    app = undefined
    if (installer) install(setups[which])
    App.program = installer ? programOf() : programs[which]
    const before = backups()
    app = await App.start()
    const it = new Ledger(await app.ready(firstStartMs))
    const started = await app.run(`return electron.app.getVersion()`)
    assert.equal(started === version, which === 'new', `${started} is the ${which} version`)
    step(`version ${started}`)
    await it.enter()
    // The first start of the new version. Later the old one makes backups too, of the changed ledger.
    if (which === 'new') own ??= backups().filter(name => !before.includes(name)).map(name => join(home, 'data/backups', name))
    return it
  },
  migration,
  ownBackup() {
    assert.ok(own.length < 2, 'one backup for one update')
    return own[0]
  },
  async backup() {
    const made = await app.dialog(() => app.click('立即备份'))
    assert.equal(made.message, '备份好了')
    return made.detail.split('\n')[0]
  },
  async restore(file) {
    assert.ok(existsSync(file))
    await app.run(`chosen = [${JSON.stringify(file)}]`)
    // An old version that cannot open the ledger has a button for it.
    await app.dialog(() => app.stuck().then(stuck => stuck ? app.press('restore') : app.click('从备份恢复…')))
    await until('restored', () => app.run(`return shown.at(-1).message === '已经恢复'`), 120_000)
    await app.ready()
  },
}
try {
  assert.deepEqual(await rehearse(ledger, join(temporary, 'rehearsal')), [])
  await app.quit()
  app = undefined
  nothingLeft()
  step('passed')
} catch (error) {
  await report(app, error)
} finally {
  cleanUp()
}
process.exit()
