import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { Writable } from 'node:stream'
import { basename } from 'node:path'
import { parseInWorker } from '../imports'
import { needsCard } from './engine'
import { productName, providerById, sourceName } from './index'

/** The first line of the input. A terminal does not show what is typed. */
async function readPassword() {
  process.stderr.write('Password: ')
  const input = createInterface({ input: process.stdin, output: new Writable({ write: (_chunk, _encoding, done) => done() }), terminal: process.stdin.isTTY })
  try {
    for await (const line of input) return line
  } finally {
    input.close()
    if (process.stdin.isTTY) process.stderr.write('\n')
  }
}

/**
 * Reads a real statement on the machine of its owner and prints counts only: no name, number, day, amount or text of a row.
 *
 *   pnpm --filter @ledger/api check-statement FILE
 *
 * A file with a password asks for it, or reads it from the first line of the standard input. Nothing is stored.
 */
async function main([file]: string[]) {
  if (!file) throw new Error('Usage: check-statement FILE')
  const bytes = await readFile(file)
  let result = await parseInWorker(basename(file), bytes)
  if ('error' in result && result.passwordRequired || !('error' in result) && result.locked?.length) {
    result = await parseInWorker(basename(file), bytes, await readPassword())
  }
  if ('error' in result) {
    console.log(result.passwordRequired ? 'Wrong or missing password' : `Not imported: ${result.error}`)
    process.exitCode = 1
    return
  }
  for (const { statement } of result.files) {
    const { provider, source, rows, parsed, skipped, rejected } = statement
    const format = providerById(provider?.id)
    console.log(format ? `${format.id} (${productName(format)})` : `${sourceName(source)}, a format of version 1.0`)
    console.log(`  rows ${parsed}, no payment ${skipped}, unreadable ${rejected}`)
    if (!format) continue
    console.log(`  checked against: ${format.proves.join(', ') || 'nothing, the file prints no balance, total or count'}`)
    if (needsCard(statement)) console.log('  prints no card number: the ledger will ask which card it is')
    const counts = new Map<string, number>()
    for (const { role, direction } of rows) {
      const key = `${role} ${direction === '收入' ? 'in' : 'out'}`
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    for (const [key, count] of [...counts].sort(([a], [b]) => a.localeCompare(b))) console.log(`  ${key}: ${count}`)
  }
  if (result.locked?.length) console.log(`${result.locked.length} files of the archive need another password`)
}

main(process.argv.slice(2)).catch((error: NodeJS.ErrnoException) => {
  console.error(error.code ? `The file cannot be read (${error.code})` : error.message)
  process.exitCode = 1
})
