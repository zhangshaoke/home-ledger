/**
 * Looks for things that must not be public in every file of a folder. Prints where they are, but not what they are.
 *
 *   node scripts/check-public.mjs DIR [WORDS]
 *
 * WORDS is a file with one private word per line, such as names and addresses. Keep it outside of the repository.
 */
import { lstatSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'

/** Invented for tests, or published by the sender itself. */
const knownMails = new Set(['wechatpay@tencent.com', 'service@mail.alipay.com', 'ccsvc@message.cmbchina.com', 'noreply@anthropic.com',
  // In an answer of the mail server of NetEase, and in a note of a package in the lock file.
  'kefu@188.com', 'i@izs.me'])
const knownNumbers = new Set(['13812345678'])
const inventedMail = /@(?:[\w-]+\.)*(?:example(?:\.(?:com|org|net|cn))?|invalid|test|localhost)$/i

const digits = text => [...text].map(Number)
/** The check digit of bank cards. */
function isCard(text) {
  const sum = digits(text).reverse().reduce((total, digit, i) => total + (i % 2 ? digit > 4 ? digit * 2 - 9 : digit * 2 : digit), 0)
  return /^(?:62|3[4-7]|4|5[1-5]|9)/.test(text) && sum % 10 === 0 && new Set(text.slice(6)).size > 1
}
/** The check digit of a Chinese identity card. */
function isIdentity(text) {
  const month = Number(text.slice(10, 12))
  const day = Number(text.slice(12, 14))
  if (!/^[1-8]\d{5}(?:19|20)/.test(text) || month < 1 || month > 12 || day < 1 || day > 31) return false
  const weights = [7, 9, 10, 5, 8, 4, 2, 1, 6, 3, 7, 9, 10, 5, 8, 4, 2]
  return '10X98765432'[digits(text.slice(0, 17)).reduce((sum, digit, i) => sum + digit * weights[i], 0) % 11] === text[17].toUpperCase()
}

const checks = [
  ['a private key', /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----/g],
  ['an access key', /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|A[KS]IA[0-9A-Z]{16}|xox[abprs]-[\w-]{10,}|AIza[\w-]{35}|npm_[A-Za-z0-9]{36}|eyJ[\w-]{10,}\.eyJ[\w-]{10,}\.[\w-]{10,})/g],
  ['a password hash', /\bscrypt:[0-9a-f]{32}:[0-9a-f]{128}/g],
  ['a mail address', /[\w.+-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z]{2,24}(?![\w.-]*[@/(])/g, text => !knownMails.has(text.toLowerCase()) && !inventedMail.test(text)],
  ['a private address of a network', /(?<![\d.])(?:10|127(?!\.0\.0\.\d)|169\.254|172\.(?:1[6-9]|2\d|3[01])|192\.168|100\.(?:6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(?:\.\d{1,3}){2,3}(?![\d.])/g, text => text.split('.').length === 4],
  ['a private host name', /\b[\w-]+\.(?:[\w-]+\.)?(?:ts\.net|lan|synology\.me|myqnapcloud\.com|ddns\.net)\b/gi],
  ['a home folder', /(?:\/Users\/|\/home\/|[A-Z]:\\+Users\\+)(?!node\b|runner\b|Shared\b|Public\b)[\w.-]+/g],
  ['the number of a bank card', /(?<![\w.+/=-])\d{16,19}(?![\w+/=-])/g, isCard],
  ['the number of an identity card', /(?<![\w.+/=-])\d{17}[\dXx](?![\w+/=-])/g, isIdentity],
  ['a mobile number', /(?<![\w.+/=-])1[3-9]\d{9}(?![\w+/=-])/g, text => !knownNumbers.has(text) && new Set(text.slice(3)).size > 2],
]
const forbiddenFiles = /(?:^|\/)(?:\.env(?!\.example$)[^/]*|[^/]+\.(?:db|db-wal|db-shm|sqlite|pem|key|p12|pfx|eml|xlsx|xls|csv|pdf|zip)|secrets?\/.*)$/i

export function findings(root, words = []) {
  const found = []
  const lowered = words.map(word => word.toLowerCase())
  const visit = folder => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name)
      const shown = relative(root, path)
      if (shown === '.git' || name === 'node_modules') continue
      const info = lstatSync(path)
      if (info.isSymbolicLink()) { found.push(`${shown}: a link`); continue }
      if (info.isDirectory()) { visit(path); continue }
      if (forbiddenFiles.test(shown.replaceAll('\\', '/'))) found.push(`${shown}: a kind of file that can hold real data`)
      lowered.forEach((word, i) => { if (shown.toLowerCase().includes(word)) found.push(`${shown}: private word ${i + 1} in the name`) })
      const bytes = readFileSync(path)
      const text = bytes.toString('utf8')
      const lines = text.split('\n')
      lines.forEach((line, i) => {
        const small = line.toLowerCase()
        lowered.forEach((word, n) => { if (small.includes(word)) found.push(`${shown}:${i + 1}: private word ${n + 1}`) })
        if (bytes.includes(0)) return
        for (const [what, pattern, counts = () => true] of checks) {
          for (const [match] of line.matchAll(pattern)) if (counts(match)) found.push(`${shown}:${i + 1}: ${what}`)
        }
      })
    }
  }
  visit(resolve(root))
  return [...new Set(found)]
}

if (process.argv[1] === import.meta.filename) {
  const [root, file] = process.argv.slice(2)
  if (!root) throw new Error('Usage: check-public.mjs DIR [WORDS]')
  const words = file ? readFileSync(file, 'utf8').split('\n').map(line => line.trim()).filter(line => line && !line.startsWith('#')) : []
  if (file && !words.length) throw new Error('The list of private words is empty')
  const found = findings(resolve(root), words)
  if (found.length) {
    console.error(found.join('\n') + `\n${found.length} places must not be public.`)
    process.exit(1)
  }
  console.log(`Nothing private found${file ? `, ${words.length} private words checked` : '. No private words were given'}.`)
}
