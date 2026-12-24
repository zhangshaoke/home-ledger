import { BadRequestException, Body, ConflictException, Controller, Delete, Get, HttpCode, Module, NotFoundException, Param, Post, Query } from '@nestjs/common'
import type { McpAccess, McpToken } from '@ledger/shared'
import { randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { digest } from '../../ingest/archive'
import { storeKey } from '../settings/ai-key'
import type { Changes } from './changes'

type Stored = { id: string; name: string; hash: string; createdAt: string; lastUsedAt: string | null; scope?: 'write' }
/** Who is asking. A token without a scope may only look, and nothing can raise it later. */
export type Caller = { id: string; name: string; mayWrite: boolean }
const maxTokens = 10
const maxNameLength = 30

/**
 * The access tokens for /mcp. Only their hashes are stored, in a file beside the DeepSeek key. Database backups do not
 * contain that file, so restoring one never brings a revoked token back.
 */
export class McpTokens {
  private queue: Promise<unknown> = Promise.resolve()

  constructor(private readonly path = resolve(process.env.LEDGER_DATA_DIR ?? './data', 'secrets/mcp-access.json')) {}

  list(): Promise<McpAccess> {
    return this.inTurn(async () => ({
      tokens: (await this.read()).map(({ id, name, createdAt, lastUsedAt, scope }) => ({ id, name, createdAt, lastUsedAt, scope: scope === 'write' ? scope : undefined })), maxTokens,
    }))
  }

  create(input: unknown, scope: unknown = 'read'): Promise<McpToken> {
    if (scope !== 'read' && scope !== 'write') throw new BadRequestException('权限只能是 read 或 write')
    const name = typeof input === 'string' ? input.trim() : ''
    if (!name || [...name].length > maxNameLength || /[\p{Cc}\p{Cf}]/u.test(name)) throw new BadRequestException(`名称需要 1 到 ${maxNameLength} 个字`)
    return this.inTurn(async () => {
      const tokens = await this.read()
      if (tokens.length >= maxTokens) throw new ConflictException(`最多 ${maxTokens} 个令牌，请先撤销不用的`)
      if (tokens.some(item => item.name === name)) throw new ConflictException('已经有同名的令牌，请换一个名称')
      const token = 'ledger_' + randomBytes(32).toString('hex')
      await this.write([...tokens, { id: randomUUID(), name, hash: digest(token), createdAt: new Date().toISOString(), lastUsedAt: null, ...(scope === 'write' && { scope }) }])
      return { token }
    })
  }

  revoke(id: string) {
    return this.inTurn(async () => {
      const tokens = await this.read()
      const kept = tokens.filter(item => item.id !== id)
      if (kept.length === tokens.length) throw new NotFoundException('这个令牌已经撤销')
      await this.write(kept)
    })
  }

  /** For a change that waited for its turn: the token can be revoked meanwhile. */
  mayWrite(id: string) {
    return this.inTurn(async () => (await this.read()).some(item => item.id === id && item.scope === 'write'))
  }

  /** The owner of a valid token. Notes the time of use, to the minute. */
  use(token: string): Promise<Caller | null> {
    return this.inTurn(async () => {
      const hash = Buffer.from(digest(token), 'hex')
      const tokens = await this.read()
      const used = tokens.find(item => timingSafeEqual(hash, Buffer.from(item.hash, 'hex')))
      if (!used) return null
      if (Date.now() - Date.parse(used.lastUsedAt ?? '1970-01-01') >= 60_000) {
        used.lastUsedAt = new Date().toISOString()
        await this.write(tokens)
      }
      return { id: used.id, name: used.name, mayWrite: used.scope === 'write' }
    })
  }

  /** One at a time, so noting a use cannot write back a token that was revoked meanwhile. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.queue.then(work)
    this.queue = result.catch(() => {})
    return result
  }

  private async read(): Promise<Stored[]> {
    let text: string
    try {
      text = await readFile(this.path, 'utf8')
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return []
      throw error
    }
    const stored = JSON.parse(text)
    // The first version stored a single token without a name.
    return Array.isArray(stored) ? stored : [{ id: 'first', name: '原来的令牌', ...stored }]
  }

  private write(stored: Stored[]) {
    return storeKey(this.path, JSON.stringify(stored))
  }
}

@Module({})
export class McpModule {
  static register(tokens: McpTokens, changes: Changes) {
    @Controller('api/settings/mcp')
    class McpController {
      @Get() list() { return tokens.list() }
      @Post() create(@Body('name') name: unknown, @Body('scope') scope: unknown) { return tokens.create(name, scope) }
      @Get('changes') changes(@Query('page') page: unknown = '1') {
        if (typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page)) throw new BadRequestException('Invalid page')
        return changes.page(Number(page))
      }
      @Post('changes/:id/undo') @HttpCode(200) undo(@Param('id') id: string, @Body('run') run: unknown) { return changes.undoOnPage(id, run === true) }
      @Delete(':id') async revoke(@Param('id') id: string) {
        await tokens.revoke(id)
        return { ok: true }
      }
    }
    return { module: McpModule, controllers: [McpController] }
  }
}
