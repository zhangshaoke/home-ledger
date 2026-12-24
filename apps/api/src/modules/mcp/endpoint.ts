import type { RequestHandler } from 'express'
import { hostHeaderValidation, toNodeHandler } from '@modelcontextprotocol/node'
import { type AuthInfo, createMcpHandler } from '@modelcontextprotocol/server'
import { type Address, foreignHost } from '../../address'
import { FailureLimit } from '../../auth'
import type { Caller, McpTokens } from './access'
import type { Changes } from './changes'
import { ledgerServer } from './server'
import type { LedgerServices } from './tools'

const maxRequestBodySize = 64 * 1024

/** Streamable HTTP without sessions. Only the access token opens it, a login cookie is never read. */
export function mcpEndpoint(tokens: McpTokens, address: Address, services: LedgerServices, changes: Changes): RequestHandler {
  // Diagnostics of the SDK can quote requests, so none are logged. A token never changes its tools, so there is nothing to subscribe to.
  // Every request gets a server of its own, with the tools its token may use.
  const handler = toNodeHandler(createMcpHandler(({ authInfo }) => ledgerServer(services, changes, authInfo?.extra?.caller as Caller | undefined), { logger: {}, maxSubscriptions: 0, maxRequestBodySize }), { maxRequestBodySize })
  // A page that points its own name at this machine still sends that name as the host.
  const knownHost = address.fixed && hostHeaderValidation([address.fixed.hostname, 'localhost', '127.0.0.1', '[::1]'])
  const failures = new FailureLimit()
  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store')
    try {
      if (knownHost && !knownHost(request, response)) return
      const own = address.of(request)
      if (!own) {
        response.status(403).json({ message: foreignHost })
        return
      }
      const origin = request.get('origin')
      if (origin !== undefined && origin !== own) {
        response.status(403).json({ message: 'Origin is not allowed' })
        return
      }
      const token = /^Bearer +(\S{1,256})$/i.exec(request.get('authorization') ?? '')?.[1]
      const caller = token === undefined ? null : await tokens.use(token)
      const valid = caller !== null
      if (!valid) response.setHeader('WWW-Authenticate', 'Bearer')
      if (token === undefined) {
        response.status(401).json({ message: 'An access token is required' })
        return
      }
      const limited = failures.record(!valid)
      if (!valid) await failures.reject(limited, response, 'Invalid access token', 'Too many access token attempts')
      // The token itself goes no further than here.
      const auth: AuthInfo = { token: '', clientId: caller!.id, scopes: [caller!.mayWrite ? 'write' : 'read'], extra: { caller } }
      await handler(Object.assign(request, { auth }), response)
    } catch (error) {
      const known = error as { getStatus?: () => number; message: string }
      if (!response.headersSent) response.status(known.getStatus?.() ?? 500).json({ message: known.getStatus ? known.message : 'Request failed' })
    }
  }
}
