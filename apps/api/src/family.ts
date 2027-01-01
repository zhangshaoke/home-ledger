import {
  Body, Controller, Delete, Get, Module, NotFoundException, Put,
  type CallHandler, type CanActivate, type ExecutionContext, type NestInterceptor,
} from '@nestjs/common'
import type { FamilyLogin, Role } from '@ledger/shared'
import type { Request, Response } from 'express'
import { readFile, rm } from 'node:fs/promises'
import { resolve } from 'node:path'
import { map } from 'rxjs'
import { checkPassword, type Auth } from './auth'
import { storeKey } from './modules/settings/ai-key'

/** Everything the family view may call. Any other route does not exist for it, so a new one stays closed until it is listed here. */
const allowed = [
  'GET /api/session', 'POST /api/logout',
  'GET /api/overview', 'GET /api/transactions',
  'GET /api/categories', 'GET /api/categories/summary', 'GET /api/categories/:id',
  'GET /api/accounts', 'GET /api/accounts/:id',
  'GET /api/investments', 'GET /api/holdings/:id/trades', 'GET /api/utilities',
]
const patterns = allowed.map(route => new RegExp(`^${route.replace(/:\w+/g, '[^/]+')}$`))
const method = (request: Request) => request.method === 'HEAD' ? 'GET' : request.method
export const unknownRoute = (request: Request) => new NotFoundException(`Cannot ${request.method} ${request.originalUrl}`)

/** The role of the session behind a request below /api. */
export const roleOf = (response: Response) => response.locals.role as Role | undefined

/** Before the body is read, by the exact path. Another spelling of a listed path is unknown too. */
export function checkFamilyPath(request: Request) {
  const route = `${method(request)} ${request.baseUrl}${request.path}`
  if (!patterns.some(pattern => pattern.test(route))) throw unknownRoute(request)
}

/** Fields that only the owner gets. The page does without them. */
const ownerFields = new Set(['inboxCount', 'lastImportAt', 'toVerify', 'rules',
  // What the holdings cost and what they brought since the purchase.
  'totalReturn', 'cost', 'holdingReturn', 'holdingReturnRate', 'realizedReturn'])
/** Fields every row and amount has. The family view gets the value for "nothing to say". */
const neutral: Record<string, unknown> = { reasons: [], reason: null, mergedCopies: [], categorySource: null, categoryGuessed: false, order: null,
  fundInTransit: { funds: 0, purchases: 0, waiting: 0, kept: [] } }

export function forFamily(value: unknown): unknown {
  if (Array.isArray(value)) return value.filter(item => item?.kind !== 'reminder').map(forFamily)
  if (typeof value !== 'object' || value === null) return value
  return Object.fromEntries(Object.entries(value).filter(([key]) => !ownerFields.has(key))
    .map(([key, item]) => [key, key in neutral ? neutral[key] : forFamily(item)]))
}

export class FamilyView implements CanActivate, NestInterceptor {
  /** The path can fit a listed route while the router chose another one, such as /accounts/export beside /accounts/:id. */
  canActivate(context: ExecutionContext) {
    const request = context.switchToHttp().getRequest<Request>()
    if (roleOf(request.res!) === 'family' && !allowed.includes(`${method(request)} ${request.route.path}`)) throw unknownRoute(request)
    return true
  }

  intercept(context: ExecutionContext, next: CallHandler) {
    return roleOf(context.switchToHttp().getResponse<Response>()) === 'family' ? next.handle().pipe(map(forFamily)) : next.handle()
  }
}

/** The hash of the second password, in a file beside the other secrets. Restoring a database backup never brings an old one back. */
export class FamilyPassword {
  constructor(private readonly path = resolve(process.env.LEDGER_DATA_DIR ?? './data', 'secrets/family-password')) {}

  async read() {
    try {
      return (await readFile(this.path, 'utf8')).trim()
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return null
      throw error
    }
  }

  write(hash: string | null) { return hash ? storeKey(this.path, hash) : rm(this.path, { force: true }) }
}

@Module({})
export class FamilyModule {
  static register(auth: Auth) {
    const state = async (): Promise<FamilyLogin> => ({ active: await auth.hasFamilyPassword() })
    @Controller('api/settings/family')
    class FamilyController {
      @Get() get() { return state() }
      @Put() async set(@Body('password') password: unknown) {
        checkPassword(password)
        await auth.setFamilyPassword(password)
        return state()
      }
      @Delete() async remove() {
        await auth.setFamilyPassword(null)
        return state()
      }
    }
    return { module: FamilyModule, controllers: [FamilyController] }
  }
}
