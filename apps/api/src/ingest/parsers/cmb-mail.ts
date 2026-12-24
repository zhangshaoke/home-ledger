import iconv from 'iconv-lite'
import { IntakeError } from '../parser'

const entities: Record<string, string> = { nbsp: ' ', yen: '¥', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
export const clean = (text: string) => text.replace(/&(#x[\da-f]+|#\d+|[a-z]+);/gi, (original, code: string) => {
  if (!code.startsWith('#')) return entities[code] ?? original
  const point = code[1].toLowerCase() === 'x' ? parseInt(code.slice(2), 16) : Number(code.slice(1))
  return point <= 0x10ffff ? String.fromCodePoint(point) : original
}).replace(/\s+/g, ' ').trim()

function decoded(value: string, encoding: string, charset: string) {
  const buffer = encoding === 'base64' || encoding === 'b' ? Buffer.from(value, 'base64')
    : Buffer.from(encoding === 'quoted-printable' || encoding === 'q'
      ? value.replace(/=\r?\n/g, '').replace(/=([\da-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
      : value, 'latin1')
  if (!iconv.encodingExists(charset)) throw new IntakeError('Unsupported CMB mail charset')
  return iconv.decode(buffer, charset)
}

export function readCmbMail(bytes: Buffer, budget: { remaining: number; entries: number }) {
  let subject = ''
  const bodies: string[] = []
  function visit(part: string, depth: number) {
    if (++budget.entries > 128 || depth > 12) throw new IntakeError('Mail entry limit exceeded')
    const separator = /\r?\n\r?\n/.exec(part)
    if (!separator || separator.index > 64 * 1024) throw new IntakeError('Invalid mail headers')
    const headers = new Map(part.slice(0, separator.index).replace(/\r?\n[\t ]+/g, ' ').split(/\r?\n/)
      .map(line => {
        const colon = line.indexOf(':')
        return [line.slice(0, colon).toLowerCase(), line.slice(colon + 1).trim()]
      }))
    if (!depth) {
      subject = (headers.get('subject') ?? '').replace(/(\?=)\s+(=\?)/g, '$1$2')
        .replace(/=\?([^?]+)\?([bq])\?([^?]*)\?=/gi, (_, charset, type: string, value: string) =>
          decoded(type.toLowerCase() === 'q' ? value.replaceAll('_', ' ') : value, type.toLowerCase(), charset))
    }
    const contentType = headers.get('content-type') ?? 'text/plain'
    const body = part.slice(separator.index + separator[0].length)
    const parameter = (name: string) => new RegExp(`(?:^|;)\\s*${name}\\s*=\\s*(?:"([^"]+)"|([^;\\s]+))`, 'i').exec(contentType)?.slice(1).find(Boolean)
    if (/^multipart\//i.test(contentType)) {
      const boundary = parameter('boundary')
      if (!boundary || boundary.length > 70 || /[\r\n]/.test(boundary)) throw new IntakeError('Invalid mail boundary')
      let start: number | undefined
      const delimiter = new RegExp(`^--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(--)?[ \\t]*\\r?$`, 'gm')
      for (const match of body.matchAll(delimiter)) {
        if (start !== undefined) visit(body.slice(start, match.index), depth + 1)
        if (match[1]) return
        start = match.index + match[0].length + 1
      }
      throw new IntakeError('Incomplete multipart mail')
    }
    if (headers.get('content-disposition')?.toLowerCase().startsWith('attachment') || !/^text\/html\b/i.test(contentType)) return
    const encoding = headers.get('content-transfer-encoding')?.toLowerCase() ?? ''
    if (!['', '7bit', '8bit', 'binary', 'base64', 'quoted-printable'].includes(encoding)) throw new IntakeError('Unsupported mail encoding')
    const html = decoded(body, encoding, parameter('charset') ?? 'utf-8')
    budget.remaining -= Buffer.byteLength(html)
    if (budget.remaining < 0) throw new IntakeError('Mail expanded size limit exceeded')
    bodies.push(html)
  }
  visit(bytes.toString('latin1'), 0)
  if (bodies.length !== 1) throw new IntakeError('Expected one HTML statement in CMB mail')
  return { subject, html: bodies[0] }
}
