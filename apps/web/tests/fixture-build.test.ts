import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'

test('fixture mode cannot inject its data or endpoints into a production build', () => {
  const output = mkdtempSync(join(tmpdir(), 'ledger-web-build-'))
  try {
    execFileSync(process.execPath, [fileURLToPath(new URL('../node_modules/vite/bin/vite.js', import.meta.url)),
      'build', '--emptyOutDir', '--outDir', output], {
      cwd: fileURLToPath(new URL('..', import.meta.url)),
      env: { ...process.env, LEDGER_WEB_FIXTURES: '1', NODE_ENV: 'production' },
    })
    const files = readdirSync(output, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile())
    expect(files.some(entry => entry.name.endsWith('.js'))).toBe(true)
    for (const file of files) {
      const bytes = readFileSync(join(file.parentPath, file.name))
      for (const sentinel of ['LEDGER_DEV_FIXTURES_ONLY', 'ledger-fixture-password', '示例账单 · 2026 年 11 月', '/_fixture/expire']) {
        expect(bytes.includes(sentinel)).toBe(false)
      }
    }
  } finally {
    rmSync(output, { recursive: true, force: true })
  }
}, 30_000)
