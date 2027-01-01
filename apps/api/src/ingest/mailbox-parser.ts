import { Uint8ArrayReader, ZipReader } from '@zip.js/zip.js'
import { simpleParser, type ParsedMail } from 'mailparser'
import { parentPort, workerData } from 'node:worker_threads'
import { compressedLimit } from './archive'
import { dailyFile, isDailySubject } from './providers/cmb-credit-daily/stored'

export type Provider = 'wechat' | 'alipay' | 'cmb'
/** cmbDaily is the sender of the daily card mail. null: not collected, missing: the same as cmb. */
export type Senders = Partial<Record<Provider, string>> & { cmbDaily?: string | null }
export const dailySender = ({ cmb, cmbDaily }: Senders) => cmbDaily === undefined ? cmb ?? null : cmbDaily
export type MailContent =
  | { status: 'ignored' | 'oversized' | 'manual' | 'parse_failed' }
  | { status: 'files'; files: { filename: string; bytes: Uint8Array }[] }

const providerPatterns = {
  wechat: /微信支付|微信账单|微信支付交易明细/,
  alipay: /支付宝/,
  cmb: /招商银行[\s\S]{0,30}信用卡|招行信用卡/,
}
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
    if (await hasPassword(content)) files.push({ filename: `${/支付宝/.test(name) ? 'alipay' : /微信/.test(name) ? 'wechat' : 'forwarded'}-statement.zip`, bytes: content })
  }
  return files.length ? { status: 'files', files } : { status: 'ignored' }
}

export async function readMail(bytes: Buffer, senders: Senders, forwarder?: string): Promise<MailContent> {
  const mail = await simpleParser(bytes, {
    skipImageLinks: true, skipTextToHtml: true, skipHtmlToText: true, skipTextLinks: true,
  })
  const address = mail.from?.value.length === 1 ? mail.from.value[0].address?.toLowerCase() : null
  const provider = (['wechat', 'alipay', 'cmb'] as const).find(key => address && address === senders[key])
  if (address && address === dailySender(senders) && isDailySubject(mail.subject ?? '')) {
    return bytes.length > compressedLimit ? { status: 'oversized' } : { status: 'files', files: [{ filename: dailyFile, bytes }] }
  }
  if (!provider) return address && address === forwarder ? forwarded(mail) : { status: 'ignored' }
  if (provider === 'cmb' && isDailySubject(mail.subject ?? '')) return { status: 'ignored' }
  const content = [mail.subject, mail.text, mail.html].join('\n')
  const statement = providerPatterns[provider].test(content) && statementPattern.test(content)
  if (provider === 'cmb') {
    if (!statement) return { status: 'ignored' }
    if (bytes.length > compressedLimit) return { status: 'oversized' }
    if (!/到期还款日|本期应还|本期账单金额|最低还款额/.test([mail.text, mail.html].join(' ')) &&
      downloadLink.test(content)) return { status: 'manual' }
    // The intake parser checks the structure of the inline statement.
    return { status: 'files', files: [{ filename: 'cmb-statement.eml', bytes }] }
  }
  const files = mail.attachments.flatMap(part => {
    const extension = part.filename?.match(/\.(csv|xlsx|zip)$/i)?.[1].toLowerCase()
    const recognizable = extension === 'csv'
      ? /(?:交易时间|支付宝|微信支付)/.test(part.content.subarray(0, 4096).toString('utf8'))
      : part.content.length >= 4 && part.content.readUInt32LE(0) === 0x04034b50
    return extension && (statement || recognizable) ? [{ filename: `${provider}-statement.${extension}`, bytes: part.content }] : []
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
