// Updates the packed app from a published version and goes back, see scripts/rehearse-update.mjs in the root. Run `pnpm build` there first.
//   node scripts/update.mjs <old program> <new program> [--visible]    the programs inside the two .app
//   node scripts/update.mjs --installer <old setup> <new setup>        Windows: each setup is installed over the other version
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { Ledger, rehearse } from '../../../scripts/rehearse-update.mjs'
import { App, cleanUp, files, firstStartMs, install, installer, nothingLeft, programOf, report, step, temporary, until } from './app.mjs'

process.env.REHEARSAL_PICTURES = 'false'
const { version } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
const programs = installer ? undefined : { old: programOf(files[0]), new: programOf(files[1]) }
const setups = { old: files[0], new: files[1] }

let app
const ledger = {
  async start(which) {
    await app?.quit()
    app = undefined
    if (installer) install(setups[which])
    App.program = installer ? programOf() : programs[which]
    app = await App.start()
    const it = new Ledger(await app.ready(firstStartMs))
    const started = await app.run(`return electron.app.getVersion()`)
    assert.equal(started === version, which === 'new', `${started} is the ${which} version`)
    step(`version ${started}`)
    await it.enter()
    return it
  },
  async backup() {
    const made = await app.dialog(() => app.click('立即备份'))
    assert.equal(made.message, '备份好了')
    return made.detail.split('\n')[0]
  },
  async restore(file) {
    assert.ok(existsSync(file))
    await app.run(`chosen = [${JSON.stringify(file)}]`)
    await app.dialog(() => app.click('从备份恢复…'))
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
