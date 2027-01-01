import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Module, Post, Put } from '@nestjs/common'
import type { MailboxFailure, MailboxInput, MailboxProvider, MailboxSettings } from '@ledger/shared'
import type { MailboxConfig } from '../../ingest/mailbox'
import { createClient, enterMailbox, leaveMailbox, MailboxError } from '../../ingest/mailbox-connection'
import { senderOf } from '../../ingest/mailbox-parser'
import { defaultSenders, mailAddress, maskAddress, type MailboxFiles, type SavedMailbox } from '../../ingest/mailbox-settings'
import { mailRoutes } from '../../ingest/providers/index'

const hosts: Record<Exclude<MailboxProvider, 'other'>, string> = {
  163: 'imap.163.com', 126: 'imap.126.com', qq: 'imap.qq.com', icloud: 'imap.mail.me.com', gmail: 'imap.gmail.com',
}

const failures: Record<MailboxFailure, string> = {
  code: '登录没有通过。请检查地址和授权码，授权码不是邮箱的登录密码。也请确认邮箱设置里已开启 IMAP。',
  imap_off: '邮箱没有开启 IMAP。请先在邮箱的网页版设置里开启。',
  unsafe: '授权码正确，但邮箱以「Unsafe Login」拒绝了这次收信。请登录网页版邮箱查看安全提醒，确认后再试。',
  folder: '登录成功，但找不到这个文件夹。',
  certificate: '邮箱服务器的安全证书无效，已停止连接。请检查服务器地址。',
  network: '连不上邮箱服务器，这是网络问题，和授权码无关。请检查网络和服务器地址，稍后再试。',
  settings: '启动设置里的邮箱配置不完整或有误。',
  internal: '收取时出错，会自动重试。',
}
/** The code worked when it was saved. */
const refused = '邮箱不再接受这个授权码。它可能已过期或被删除，改过邮箱密码后也会这样。请新建一个，再点「修改」填入。'
const explain = ({ reason, folders }: MailboxError) =>
  failures[reason] + (folders.length ? `可用的文件夹：${folders.join('、')}。` : '')

const lateMs = 5 * 60_000
const text = (value: unknown, longest: number) => typeof value === 'string' && value.length <= longest ? value.trim() : ''

function address(value: unknown, name: string) {
  if (value === null || value === undefined || value === '') return null
  const result = text(value, 254).toLowerCase()
  if (!mailAddress.test(result)) throw new BadRequestException(`${name}不是有效的邮箱地址`)
  return result
}

export class MailboxSettingsService {
  constructor(private readonly files: MailboxFiles) {}

  async get(): Promise<MailboxSettings> {
    const [saved, status, request] = await Promise.all([this.files.saved(), this.files.status(), this.files.request()])
    // Only the worker knows .env, so its report stands for it.
    const current = saved ? status?.id === saved.id ? status : null : status?.source === 'env' ? status : null
    const asked = [saved?.savedAt, request].filter(time => time && (!current || time > current.checkedAt || time === request && request !== current.request)).sort().at(-1)
    const collecting = !(saved || current) || !asked && current ? 'no' : Date.now() - Date.parse(asked ?? '') > lateMs ? 'late' : 'yes'
    return {
      source: saved ? 'saved' : current ? 'env' : null,
      address: saved ? maskAddress(saved.address) : current?.address ?? null,
      folder: saved?.config.path ?? current?.folder ?? 'INBOX',
      saved: saved && {
        provider: saved.provider, host: saved.config.connection.host, port: saved.config.connection.port, forwarder: saved.config.forwarder ?? null,
        senders: Object.fromEntries(mailRoutes.map(route => [route.key, senderOf(route, saved.config.senders)])),
      },
      defaultSenders,
      senderNames: mailRoutes.map(({ key, label }) => ({ key, name: label })),
      collecting,
      last: current && { checkedAt: current.checkedAt, error: current.error && (saved && current.error === 'code' ? refused : failures[current.error]), ...current.found, lastBillAt: current.lastBillAt },
    }
  }

  async test(input: MailboxInput) {
    await this.connect(await this.read(input))
    return { ok: true as const }
  }

  async save(input: MailboxInput) {
    await this.files.save(await this.connect(await this.read(input)))
    return this.get()
  }

  async remove() {
    await this.files.remove()
    return this.get()
  }

  async collect() {
    if (!(await this.get()).source) throw new BadRequestException('还没有设置邮箱')
    await this.files.ask()
    return this.get()
  }

  private async read(input: MailboxInput): Promise<Omit<SavedMailbox, 'id' | 'savedAt'>> {
    const saved = await this.files.saved()
    const provider = input?.provider
    if (provider !== 'other' && !Object.hasOwn(hosts, provider ?? '')) throw new BadRequestException('请选择邮箱')
    const host = provider === 'other' ? text(input.host, 253).toLowerCase() : hosts[provider]
    const port = provider === 'other' ? Number(input.port) : 993
    if (!/^[a-z0-9]([a-z0-9.-]*[a-z0-9])?$/.test(host) || !Number.isInteger(port) || port < 1 || port > 65535) throw new BadRequestException('服务器地址或端口无效')
    const user = address(input.address, '邮箱地址') ?? (saved?.provider === provider ? saved.address : null)
    if (!user) throw new BadRequestException('请输入邮箱地址')
    // The saved code goes to no other server and to no other mailbox than the one it was typed for.
    const same = saved?.address === user && saved.config.connection.host === host && saved.config.connection.port === port
    // Google shows the code in groups of four.
    const code = text(input.code, 256).replace(/\s/g, '')
    if (input.code && !/^[!-~]{1,256}$/.test(code)) throw new BadRequestException('授权码无效')
    if (!code && !same) throw new BadRequestException('请输入授权码')
    const folder = text(input.folder, 200) || 'INBOX'
    if (/\p{Cc}/u.test(folder)) throw new BadRequestException('文件夹名称无效')
    const senders: MailboxConfig['senders'] = {}
    for (const { key, label, bill } of mailRoutes) {
      const typed = input.senders?.[key]
      const sender = address(typed, `${label}发件人`)
      // A page from before this mail was known sends nothing. Then the sender of the bill counts.
      if (sender || bill.in === 'daily' && typed !== undefined) senders[key] = sender
    }
    const forwarder = address(input.forwarder, '转发地址') ?? undefined
    // The bill and the mail of every day may come from one address.
    const trusted = [...new Set(mailRoutes.flatMap(({ key, bill }) => senders[key] ? [`${bill.in === 'daily' ? bill.like : key} ${senders[key]}`] : []))].map(item => item.split(' ')[1])
    if (forwarder) trusted.push(forwarder)
    if (!Object.values(senders).some(Boolean)) throw new BadRequestException('至少保留一个可信发件人')
    if (new Set(trusted).size !== trusted.length) throw new BadRequestException('可信发件人不能重复')
    return {
      provider, address: user,
      config: {
        connection: { host, port, secure: true, auth: code ? { user, pass: code } : saved!.config.connection.auth },
        path: folder, senders, forwarder,
      },
    }
  }

  /** Returns the settings with the login name that worked. */
  private async connect(mailbox: Omit<SavedMailbox, 'id' | 'savedAt'>) {
    const { connection } = mailbox.config
    // Apple documents the name before the @ and the full address as the second choice.
    const names = mailbox.provider === 'icloud' ? [...new Set([connection.auth.user, mailbox.address.split('@')[0], mailbox.address])] : [connection.auth.user]
    for (const [index, user] of names.entries()) {
      const config = { ...mailbox.config, connection: { ...connection, auth: { ...connection.auth, user } } }
      const client = createClient(config)
      const deadline = setTimeout(() => client.close(), 15_000)
      try {
        await enterMailbox(client, config.path)
        return { ...mailbox, config }
      } catch (error) {
        const known = error instanceof MailboxError ? error : new MailboxError('network')
        if (known.reason !== 'code' || index === names.length - 1) throw new BadRequestException(explain(known))
      } finally {
        clearTimeout(deadline)
        await leaveMailbox(client)
      }
    }
    throw new BadRequestException(failures.code)
  }
}

@Module({})
export class MailboxModule {
  static register(mailbox: MailboxSettingsService) {
    @Controller('api/settings/mailbox')
    class MailboxController {
      @Get() get() { return mailbox.get() }
      @Put() save(@Body() input: MailboxInput) { return mailbox.save(input) }
      @Delete() remove() { return mailbox.remove() }
      @Post('test') @HttpCode(200) test(@Body() input: MailboxInput) { return mailbox.test(input) }
      @Post('collect') @HttpCode(200) collect() { return mailbox.collect() }
    }
    return { module: MailboxModule, controllers: [MailboxController] }
  }
}
