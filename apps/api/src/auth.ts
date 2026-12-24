import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpException, Module, Put, Res, UnauthorizedException } from '@nestjs/common'
import { type Request, type Response } from 'express'
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'
import type { OwnerLogin, Role } from '@ledger/shared'
import type { PrismaClient } from './generated/client'
import { type Address, foreignHost } from './address'
import type { FamilyPassword } from './family'
import type { OwnerPassword } from './owner-password'
import { digest } from './ingest/archive'
import { retryWrite } from './database'

const derive = promisify(scrypt)
const sessionMs = 7 * 24 * 60 * 60 * 1000
const windowMs = 15 * 60 * 1000

type Parsed = { salt: Buffer; expected: Buffer }
export function parseHash(hash: string): Parsed | null {
  const [, salt, expected] = /^scrypt:([a-f0-9]{32}):([a-f0-9]{128})$/.exec(hash) ?? []
  return salt ? { salt: Buffer.from(salt, 'hex'), expected: Buffer.from(expected, 'hex') } : null
}
async function matches(password: string, { salt, expected }: Parsed) {
  return timingSafeEqual(await derive(password, salt, 64) as Buffer, expected)
}
async function newHash(password: string) {
  const salt = randomBytes(16)
  return `scrypt:${salt.toString('hex')}:${(await derive(password, salt, 64) as Buffer).toString('hex')}`
}
export function checkPassword(password: unknown): asserts password is string {
  if (typeof password !== 'string' || [...password].length < 8 || password.length > 1024) throw new BadRequestException('密码需要 8 到 1024 个字符')
}
/** Changes with the password, so the sessions of an earlier one are never found again, also not in a restored backup. */
const boundSession = (token: string, hash: string) => digest(token + hash)

/** Slows down wrong secrets across the whole service. A correct one still passes during a failure window. */
export class FailureLimit {
  private attempts = 0
  private resetAt = 0
  private delayed = 0

  /** Counts one check. Returns whether the limit was reached before it. */
  record(rejected: boolean) {
    const now = Date.now()
    if (now >= this.resetAt) this.attempts = 0
    const limited = this.attempts >= 8
    if (rejected) {
      if (!this.attempts) this.resetAt = now + windowMs
      this.attempts = Math.min(this.attempts + 1, 8)
    } else {
      this.attempts = 0
    }
    return limited
  }

  async reject(limited: boolean, response: Response, invalid: string, tooMany: string): Promise<never> {
    if (!limited) throw new UnauthorizedException(invalid)
    // Delayed failures do not occupy a verification slot. Bound retained responses.
    if (this.delayed < 16) {
      this.delayed++
      try { await delay(500) } finally { this.delayed-- }
    }
    response.setHeader('Retry-After', '1')
    throw new HttpException(tooMany, 429)
  }
}

export class Auth {
  private readonly failures = new FailureLimit()
  private queued = 0
  private verification = Promise.resolve()
  private readonly changeFailures = new FailureLimit()
  private ownerWork: Promise<unknown> = Promise.resolve()
  /** Checked while there is no password, so that a login takes as long as ever. Nothing fits it. */
  private readonly nobody: Parsed = { salt: randomBytes(16), expected: randomBytes(64) }

  constructor(private readonly db: PrismaClient, private readonly own: OwnerPassword, private readonly address: Address, private readonly secure: boolean, private readonly family: FamilyPassword) {}

  private get owner() { return this.own.hash === null ? this.nobody : parseHash(this.own.hash)! }
  get needsSetup() { return this.own.hash === null }
  get passwordChangeable() { return !this.own.fixed }

  /** One change of the owner's password after the other. */
  private inTurn<T>(work: () => Promise<T>): Promise<T> {
    const result = this.ownerWork.then(work)
    this.ownerWork = result.catch(() => {})
    return result
  }

  /** The family's password would open the owner's view. */
  private async checkNotFamily(password: string) {
    const family = parseHash(await this.family.read() ?? '')
    if (family && await matches(password, family)) throw new BadRequestException('不能和家人的登录密码相同')
  }

  /** The first password. False when there is one already. */
  createPassword(password: string) {
    return this.inTurn(async () => {
      if (!this.needsSetup) return false
      await this.checkNotFamily(password)
      return this.own.create(await newHash(password))
    })
  }

  /** Ends the owner's other sessions. The session that asked goes on with a new cookie. */
  changePassword(old: unknown, password: unknown, response: Response) {
    if (!this.passwordChangeable) throw new BadRequestException('密码由 LEDGER_PASSWORD_HASH 设定，请在那里修改')
    checkPassword(password)
    if (typeof old !== 'string' || old.length > 1024) throw new BadRequestException('旧密码不正确')
    return this.inTurn(async () => {
      const wrong = !await matches(old, this.owner)
      const limited = this.changeFailures.record(wrong)
      // Not a 401, which would tell the page that its session ended.
      if (wrong && !limited) throw new BadRequestException('旧密码不正确')
      if (wrong) await this.changeFailures.reject(limited, response, '', '试错次数太多，请稍后再试')
      await this.checkNotFamily(password)
      // The sessions are bound to the hash, so they end with this write.
      await this.own.replace(await newHash(password))
      await retryWrite(() => this.db.session.deleteMany({ where: { role: 'owner' } }))
      await this.start(response)
    })
  }

  checkOrigin(request: Request) {
    const own = this.address.of(request)
    if (!own) throw new ForbiddenException(foreignHost)
    if (request.get('origin') !== own) throw new ForbiddenException('Origin is not allowed')
  }

  async checkSession(request: Request): Promise<Role> {
    const session = await this.db.session.findFirst({ where: { OR: await this.sessionOf(request) } })
    if (!session || +session.expiresAt <= Date.now()) throw new UnauthorizedException()
    return session.role as Role
  }

  /** The session of the request, as the owner's or as one of the current family password. */
  private async sessionOf(request: Request): Promise<{ id: string; role: Role }[]> {
    const token = request.get('cookie')?.match(/(?:^|;\s*)ledger_session=([a-f0-9]{64})(?:;|$)/)?.[1]
    if (!token || this.needsSetup) throw new UnauthorizedException()
    const hash = await this.family.read()
    return [{ id: this.ownerSession(token), role: 'owner' }, ...(hash ? [{ id: boundSession(token, hash), role: 'family' as const }] : [])]
  }

  /** A password from the environment keeps the sessions of earlier versions. */
  private ownerSession(token: string, hash = this.own.hash!) { return this.own.fixed ? digest(token) : boundSession(token, hash) }

  async logout(request: Request, response: Response) {
    const own = await this.sessionOf(request)
    await retryWrite(() => this.db.session.deleteMany({ where: { OR: own } }))
    response.clearCookie('ledger_session', { httpOnly: true, secure: this.secure, sameSite: 'strict', path: '/' })
  }

  async hasFamilyPassword() { return await this.family.read() !== null }

  /** Ends all sessions of the family, whether the password changes or goes. */
  async setFamilyPassword(password: string | null) {
    let hash: string | null = null
    if (password !== null) {
      if (await matches(password, this.owner)) throw new BadRequestException('不能和你自己的登录密码相同')
      hash = await newHash(password)
    }
    await this.family.write(hash)
    await retryWrite(() => this.db.session.deleteMany({ where: { role: 'family' } }))
  }

  async login(password: unknown, response: Response) {
    if (typeof password !== 'string' || password.length > 1024) throw new BadRequestException('Invalid password')
    // Work is serialized and admission is bounded across the whole service. A valid
    // password still passes during a failure window, independently of proxy addresses.
    if (this.queued >= 4) {
      response.setHeader('Retry-After', '1')
      throw new HttpException('Too many login attempts', 429)
    }
    this.queued++
    const previous = this.verification
    let release!: () => void
    this.verification = new Promise(resolve => { release = resolve })
    let role: Role | null = null
    let hash: string | null = null
    let ownHash: string | null = null
    let limited = false
    try {
      await previous
      hash = await this.family.read()
      ownHash = this.own.hash
      const ownerHash = this.owner
      // Always two checks, so the time does not tell whether there is a second password.
      const family = hash === null ? null : parseHash(hash)
      const [owner, second] = await Promise.all([matches(password, ownerHash), matches(password, family ?? ownerHash)])
      role = ownHash === null ? null : owner ? 'owner' : family && second ? 'family' : null
      // The second password does not clear the count, or its holder could go on guessing the owner's.
      if (role !== 'family') limited = this.failures.record(!role)
    } finally {
      this.queued--
      release()
    }
    if (!role) return this.failures.reject(limited, response, 'Invalid password', 'Too many login attempts')
    await this.start(response, role, role === 'family' ? hash! : ownHash!)
  }

  /** A new session with its cookie. hash is the password it was opened with. */
  async start(response: Response, role: Role = 'owner', hash = this.own.hash!) {
    const now = Date.now()
    const token = randomBytes(32).toString('hex')
    const expiresAt = new Date(now + sessionMs)
    await retryWrite(() => this.db.$transaction([
      this.db.session.deleteMany({ where: { expiresAt: { lte: new Date(now) } } }),
      this.db.session.create({ data: { id: role === 'family' ? boundSession(token, hash) : this.ownerSession(token, hash), role, expiresAt } }),
    ]))
    response.cookie('ledger_session', token, { httpOnly: true, secure: this.secure, sameSite: 'strict', path: '/', expires: expiresAt })
  }
}

@Module({})
export class PasswordModule {
  static register(auth: Auth) {
    @Controller('api/settings/password')
    class PasswordController {
      @Get() get(): OwnerLogin { return { changeable: auth.passwordChangeable } }
      @Put() async change(@Body('oldPassword') old: unknown, @Body('password') password: unknown, @Res({ passthrough: true }) response: Response) {
        await auth.changePassword(old, password, response)
        return { ok: true }
      }
    }
    return { module: PasswordModule, controllers: [PasswordController] }
  }
}
