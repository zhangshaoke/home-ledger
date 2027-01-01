import { Uint8ArrayReader, ZipReader } from '@zip.js/zip.js'
import { simpleParser, type ParsedMail } from 'mailparser'
import { parentPort, workerData } from 'node:worker_threads'
import { compressedLimit } from './archive'
import { mailRoutes, type MailRoute } from './providers/index'

/** By the key of a mail route. null: not collected, missing: the same as the route that it is like. */
export type Senders = Record<string, string | null | undefined>
export const senderOf = ({ key, bill }: MailRoute, senders: Senders) =>
  (bill.in === 'daily' && senders[key] === undefined ? senders[bill.like] : senders[key]) ?? null
export type MailContent =
  | { status: 'ignored' | 'oversized' | 'manual' | 'parse_failed' }
  | { status: 'files'; files: { filename: string; bytes: Uint8Array }[] }

const statementPattern = /账单|交易明细|流水证明|交易记录/
const downloadLink = /https?:\/\/[^\s<>"']+/i

/** Nobody but the owner gets the password from WeChat or Alipay, so a forged mail cannot bring in a file that it opens. */
async function hasPassword(bytes: Uint8Array) {
  const reader = new ZipReader(new Uint8ArrayReader(bytes), { strictness: 'strict', useWebWorkers: false })
  try {
    const files = (await reader.getEntries()).filter(entry => !entry.directory)
    return files.length > 0 && files.every(entry => entry.encrypted)
  } catch {
    return false
  } finally {
    await reader.close()
  }
}

/** Anyone can write the owner's address as the sender. */
async function forwarded(mail: ParsedMail): Promise<MailContent> {
  const files: { filename: string; bytes: Uint8Array }[] = []
  const archives = mail.attachments.filter(part => /\.zip$/i.test(part.filename ?? ''))
  if (mail.attachments.length > 128 || archives.reduce((total, part) => total + part.content.length, 0) > compressedLimit) return { status: 'oversized' }
  for (const { filename = '', content } of archives) {
    const name = [filename, mail.subject].join(' ')
    // A name with both words has always been 支付宝, the later of the two.
    if (await hasPassword(content)) files.push({ filename: `${[...mailRoutes].reverse().find(({ bill, bank }) => bill.in === 'attached' && name.includes(bank))?.key ?? 'forwarded'}-statement.zip`, bytes: content })
  }
  return files.length ? { status: 'files', files } : { status: 'ignored' }
}

export async function readMail(bytes: Buffer, senders: Senders, forwarder?: string): Promise<MailContent> {
  const mail = await simpleParser(bytes, {
    skipImageLinks: true, skipTextToHtml: true, skipHtmlToText: true, skipTextLinks: true,
  })
  const address = mail.from?.value.length === 1 ? mail.from.value[0].address?.toLowerCase() : null
  const subject = mail.subject ?? ''
  const from = mailRoutes.filter(route => address && address === senderOf(route, senders))
  // The mail of a day can have the sender of the bill, so its subject decides first.
  for (const { bill } of from) if (bill.in === 'daily' && bill.isSubject(subject)) {
    return bytes.length > compressedLimit ? { status: 'oversized' } : { status: 'files', files: [{ filename: bill.file, bytes }] }
  }
  const route = from.find(({ bill }) => bill.in !== 'daily')
  if (!route) return address && address === forwarder ? forwarded(mail) : { status: 'ignored' }
  const { key, bill, names } = route
  const content = [mail.subject, mail.text, mail.html].join('\n')
  const statement = names.test(content) && statementPattern.test(content)
  if (bill.in === 'inline') {
    if (!statement || mailRoutes.some(({ bill }) => bill.in === 'daily' && bill.like === key && bill.isSubject(subject))) return { status: 'ignored' }
    if (bytes.length > compressedLimit) return { status: 'oversized' }
    if (!bill.prints.test([mail.text, mail.html].join(' ')) && downloadLink.test(content)) return { status: 'manual' }
    // The intake parser checks the structure of the inline statement.
    return { status: 'files', files: [{ filename: `${key}-statement.eml`, bytes }] }
  }
  const files = mail.attachments.flatMap(part => {
    const extension = part.filename?.match(/\.(csv|xlsx|zip)$/i)?.[1].toLowerCase()
    const recognizable = extension === 'csv'
      ? /(?:交易时间|支付宝|微信支付)/.test(part.content.subarray(0, 4096).toString('utf8'))
      : part.content.length >= 4 && part.content.readUInt32LE(0) === 0x04034b50
    return extension && (statement || recognizable) ? [{ filename: `${key}-statement.${extension}`, bytes: part.content }] : []
  })
  if (mail.attachments.length > 128 || files.reduce((total, file) => total + file.bytes.length, 0) > compressedLimit) {
    return { status: 'oversized' }
  }
  if (files.length) return { status: 'files', files }
  return { status: statement && downloadLink.test(content) ? 'manual' : 'ignored' }
}

if (parentPort) {
  const { raw, senders, forwarder } = workerData as { raw: Uint8Array; senders: Senders; forwarder?: string }
  void readMail(Buffer.from(raw), senders, forwarder).then(
    result => parentPort?.postMessage(result),
    () => parentPort?.postMessage({ status: 'parse_failed' }),
  )
}
