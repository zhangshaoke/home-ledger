const { randomBytes, scryptSync } = require('node:crypto')
const { readFileSync } = require('node:fs')

if (process.stdin.isTTY) {
  process.stderr.write('Provide the password through stdin. See docs/docker.md for a hidden prompt.\n')
  process.exit(1)
}

const password = readFileSync(0, 'utf8').replace(/\r?\n$/, '')
if (password.length < 8 || password.length > 1024) {
  process.stderr.write('Use a password between 8 and 1024 characters.\n')
  process.exit(1)
}
const salt = randomBytes(16)
process.stdout.write(`scrypt:${salt.toString('hex')}:${scryptSync(password, salt, 64).toString('hex')}\n`)
