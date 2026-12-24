import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import settingsModule from '../dist/settings.js'
import logModule from '../dist/log.js'

const { SettingsFile, firstPort, isFree, nextFreePort } = settingsModule
const folder = mkdtempSync(join(tmpdir(), 'home-ledger-unit-'))
after(() => rmSync(folder, { recursive: true, force: true }))

test('settings survive a restart, and a damaged file does not stop the app', () => {
  const path = join(folder, '设置/settings.json')
  new SettingsFile(path).save({ port: 4000, migration: 'one' })
  assert.deepEqual({ ...new SettingsFile(path).values }, { port: 4000, migration: 'one', hintShown: false })
  new SettingsFile(path).save({ migration: undefined })
  assert.equal(new SettingsFile(path).values.migration, undefined)
  for (const damaged of ['{', 'null', '{"port":80}', '{"port":"4000"}']) {
    writeFileSync(path, damaged)
    assert.equal(new SettingsFile(path).values.port, firstPort)
  }
})

for (const host of ['127.0.0.1', '0.0.0.0', '::1']) test(`a port that is taken on ${host} is not used`, async t => {
  const other = createServer().listen(0, host)
  try { await once(other, 'listening') } catch { return t.skip('no such address here') }
  const { port } = other.address()
  assert.equal(await isFree(port), false)
  assert.notEqual(await nextFreePort(port), port)
  other.close()
  await once(other, 'close')
  assert.equal(await isFree(port), true)
})

test('the log keeps one older file', () => {
  const log = new logModule.Log(join(folder, 'logs/ledger.log'))
  for (let i = 0; i < 3; i++) log.write('web', 'x'.repeat(700_000) + '\n\nend')
  assert.match(readFileSync(log.path, 'utf8'), /\[web\] end\n$/)
  assert.ok(readFileSync(log.path + '.old').length < 2_000_000)
})
