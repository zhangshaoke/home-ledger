import type { Request } from 'express'
import { isIP } from 'node:net'

export const foreignHost = '这个网址不能打开账本。请改用 IP 地址、localhost 或 .local 名称，或者把网址填进 LEDGER_ORIGIN。'

/**
 * A page elsewhere can point its own domain at this machine (DNS rebinding) and would then share an origin with the ledger.
 * It cannot do that with an address, a name of the local network or a name without a dot.
 */
const isLocal = (hostname: string) => isIP(hostname.replace(/^\[|\]$/g, '')) > 0 || !hostname.includes('.') || /[^.]\.local$/.test(hostname)

/** The address of the page. LEDGER_ORIGIN fixes it. Without that it is the one a request came to. */
export class Address {
  readonly fixed: URL | null

  constructor(configured = process.env.LEDGER_ORIGIN) {
    this.fixed = configured?.trim() ? new URL(configured.trim()) : null
    if (this.fixed && !['http:', 'https:'].includes(this.fixed.protocol)) throw new Error('Configure an HTTP or HTTPS origin')
  }

  /** The only origin that may send this request, null when it came to a name that needs LEDGER_ORIGIN. */
  of(request: Pick<Request, 'get' | 'protocol'>): string | null {
    if (this.fixed) return this.fixed.origin
    const host = request.get('host') ?? ''
    if (!/^(?:\[[\da-f:.]+\]|[\w.-]+)(?::\d{1,5})?$/i.test(host) || !URL.canParse(`${request.protocol}://${host}`)) return null
    const url = new URL(`${request.protocol}://${host}`)
    return isLocal(url.hostname) ? url.origin : null
  }
}
