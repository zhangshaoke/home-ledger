import 'reflect-metadata'
import {
  BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Module, NotFoundException, Param, Post, Query, Req, Res, UploadedFile, UseInterceptors,
} from '@nestjs/common'
import { NestFactory } from '@nestjs/core'
import { ExpressAdapter, FileInterceptor } from '@nestjs/platform-express'
import type { Role, Setup } from '@ledger/shared'
import express, { type ErrorRequestHandler, type Request, type Response } from 'express'
import { existsSync } from 'node:fs'
import { resolve } from 'node:path'
import { Address, foreignHost } from './address'
import { Auth, checkPassword, PasswordModule } from './auth'
import { OwnerPassword } from './owner-password'
import { checkFamilyPath, FamilyModule, FamilyPassword, FamilyView, roleOf, unknownRoute } from './family'
import { checkSchema, connect } from './database'
import { compressedLimit } from './ingest/archive'
import { createIntake } from './ingest/intake'
import { backup, databasePath } from './jobs/backup'
import { createServices } from './services'
import { endWithParent } from './shutdown'
import { prepareLedger } from './ingest/startup'
import { InboxModule } from './modules/inbox/module'
import { HiddenModule } from './modules/hidden/module'
import { BooksCheck } from './modules/journal/check'
import { InvestmentsModule } from './modules/investments'
import { MatchingModule } from './modules/matching/module'
import { RecurringModule } from './modules/recurring/module'
import { AdviceModule } from './modules/advice/advice.module'
import { AccountsModule } from './modules/accounts/accounts.module'
import { LoansModule } from './modules/loans/module'
import { CategoriesModule } from './modules/categories/categories.module'
import { ChatModule } from './modules/chat/chat.module'
import { ExportModule } from './modules/export/module'
import { ChatService } from './modules/chat/service'
import { McpModule, McpTokens } from './modules/mcp/access'
import { Changes } from './modules/mcp/changes'
import { mcpEndpoint } from './modules/mcp/endpoint'
import { skillDocument } from './modules/mcp/skill'
import { OverviewModule } from './modules/overview/overview.module'
import { aiConfig } from './modules/settings/ai'
import { provinceInput } from './modules/settings/province'
import { MailboxFiles } from './ingest/mailbox-settings'
import { MailboxModule, MailboxSettingsService } from './modules/settings/mailbox'
import { SettingsModule } from './modules/settings/settings.module'
import { UtilitiesModule } from './modules/utilities/module'

/** Everything that answers without a session, besides the health check. */
const withoutSession = ['POST /login', 'GET /setup', 'POST /setup']

async function main() {
  const db = await connect()
  await checkSchema(db)
  const address = new Address()
  const auth = new Auth(db, await OwnerPassword.load(), address, process.env.LEDGER_SECURE_COOKIE === 'true', new FamilyPassword())
  const dataDir = process.env.LEDGER_DATA_DIR ?? './data'
  const books = new BooksCheck(db, dataDir)
  const intake = createIntake(db, dataDir, () => books.soon())
  const { imports, matching, categories, pipeline } = intake
  await prepareLedger(db, intake)
  const services = createServices(db, intake)
  const { accounts, loans, metrics, investments, recurring, utilities, advice, settings, inbox } = services
  const mcpTokens = new McpTokens()
  const chat = new ChatService(services, aiConfig())
  const exclusive = imports.exclusive.bind(imports)
  const changes = new Changes(db, dataDir, exclusive, () => backup(databasePath(), process.env.LEDGER_BACKUP_DIR ?? resolve(dataDir, 'backups')), id => mcpTokens.mayWrite(id))

  @Controller('api')
  class Api {
    @Get('health')
    health() {
      return { ok: true }
    }

    @Get('setup')
    setup(): Setup { return { needed: auth.needsSetup } }

    @Post('setup')
    async choosePassword(@Body('password') password: unknown, @Body('province') province: unknown, @Req() request: Request, @Res({ passthrough: true }) response: Response) {
      if (!auth.needsSetup) throw unknownRoute(request)
      checkPassword(password)
      // Checked first, so that a wrong one does not leave a password behind.
      const chosen = provinceInput(province)
      if (!await auth.createPassword(password)) throw unknownRoute(request)
      if (chosen) await settings.patch({ province: chosen })
      await auth.start(response)
      return { ok: true }
    }

    @Post('login')
    async login(@Body('password') password: unknown, @Res({ passthrough: true }) response: Response) {
      await auth.login(password, response)
      return { ok: true }
    }

    @Post('logout')
    async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
      await auth.logout(request, response)
      return { ok: true }
    }

    /** The page shows what the role may see. What it may read is decided here, not there. */
    @Get('session')
    session(@Res({ passthrough: true }) response: Response): { role: Role } {
      return { role: roleOf(response)! }
    }

    @Get('imports')
    listImports(@Query('page') page: unknown = '1') {
      if (typeof page !== 'string' || !/^[1-9]\d{0,5}$/.test(page)) throw new BadRequestException('Invalid import page')
      return imports.list(Number(page))
    }

    @Get('imports/daily')
    dailyImports() { return imports.daily() }

    @Post('imports/upload')
    @UseInterceptors(FileInterceptor('file', { defParamCharset: 'utf8', limits: { fileSize: compressedLimit, files: 1, fields: 0, parts: 2 } }))
    upload(@UploadedFile() file?: Express.Multer.File) {
      if (!file) throw new BadRequestException('A file is required')
      return imports.upload(file.originalname, file.buffer)
    }

    @Get('imports/:id/replacement/:hash')
    replacement(@Param('id') id: string, @Param('hash') hash: string) {
      return imports.replacement(id, hash)
    }

    @Post('imports/:id/replacement/:hash')
    @HttpCode(200)
    replace(@Param('id') id: string, @Param('hash') hash: string, @Body('plan') plan: unknown) {
      return imports.replace(id, hash, plan)
    }

    @Post('imports/:id/password')
    password(@Param('id') id: string, @Body('password') password: unknown) {
      return imports.password(id, password)
    }
  }

  @Module({
    controllers: [Api],
    imports: [
      AccountsModule.register(accounts, metrics), LoansModule.register(loans),
      CategoriesModule.register(categories, metrics),
      HiddenModule.register(categories),
      OverviewModule.register(metrics),
      MatchingModule.create(db, matching, pipeline, categories, exclusive),
      InboxModule.create(inbox, exclusive, metrics),
      InvestmentsModule.register(investments),
      RecurringModule.register(recurring),
      UtilitiesModule.register(utilities),
      SettingsModule.register(settings, books),
      MailboxModule.register(new MailboxSettingsService(new MailboxFiles())),
      FamilyModule.register(auth),
      PasswordModule.register(auth),
      McpModule.register(mcpTokens, changes),
      AdviceModule.register(advice),
      ChatModule.register(chat),
      ExportModule.register(db),
    ],
  })
  class AppModule {}

  const server = express()
  server.disable('x-powered-by')
  server.use('/api', async (request: Request, response: Response, next) => {
    response.setHeader('Cache-Control', 'no-store')
    try {
      const route = `${request.method} ${request.path}`
      if (route !== 'GET /health') {
        if (!address.of(request)) throw new ForbiddenException(foreignHost)
        if (!withoutSession.includes(route)) response.locals.role = await auth.checkSession(request)
      }
      if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method)) auth.checkOrigin(request)
      if (roleOf(response) === 'family') checkFamilyPath(request)
      next()
    } catch (error) {
      if (error instanceof NotFoundException) return response.status(404).json(error.getResponse())
      const known = error as { getStatus?: () => number; message: string }
      response.status(known.getStatus?.() ?? 500).json({ message: known.getStatus ? known.message : 'Request failed' })
    }
  })
  server.all('/mcp', mcpEndpoint(mcpTokens, address, services, changes))
  // An agent that only got the link has no session. The document holds nothing but the address.
  server.get('/skill.md', (request, response) => {
    const origin = address.of(request)
    response.set({ 'Cache-Control': 'no-cache', 'X-Content-Type-Options': 'nosniff' })
    if (origin) response.type('text/markdown').send(skillDocument(origin))
    else response.status(403).type('text/plain').send(foreignHost)
  })
  const web = resolve(process.env.LEDGER_WEB_DIST ?? '../web/dist')
  if (existsSync(web)) {
    const assets = express.static(web)
    server.use((request, response, next) => {
      // MCP clients look for login metadata below .well-known and must not get the page.
      if (/^\/(?:api|\.well-known)(?:\/|$)/i.test(request.path) || request.method !== 'GET') return next()
      assets(request, response, () => response.sendFile(resolve(web, 'index.html')))
    })
  }
  const app = await NestFactory.create(AppModule, new ExpressAdapter(server), { logger: false, bodyParser: false })
  const family = new FamilyView()
  app.useGlobalGuards(family)
  app.useGlobalInterceptors(family)
  app.use('/api/settings/deepseek-key', express.json({ limit: '512b' }))
  app.use('/api/chat', express.json({ limit: '256kb' }))
  app.use(express.json({ limit: '8kb' }))
  const handleBodyError: ErrorRequestHandler = (error, _request, response, next) => {
    if (response.headersSent) return next(error)
    const tooLarge = error.status === 413
    response.status(tooLarge ? 413 : 400).json({ message: tooLarge ? 'Request body too large' : 'Invalid request body' })
  }
  app.use(handleBodyError)
  app.enableShutdownHooks()
  endWithParent(app.getHttpServer(), () => app.close())
  await app.listen(Number(process.env.PORT ?? 3000), process.env.LEDGER_HOST?.trim() || '0.0.0.0')
  books.soon()
}

void main().catch((error: { code?: unknown }) => {
  console.error('Web startup failed. Check database migrations, origin and password-hash configuration.', typeof error?.code === 'string' ? error.code : '')
  process.exitCode = 1
})
