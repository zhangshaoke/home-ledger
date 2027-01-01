import { BadRequestException, Body, Controller, Delete, Get, Module, Patch, Put, ServiceUnavailableException } from '@nestjs/common'
import type { Settings, SettingsPatch } from '@ledger/shared'
import { retryWrite } from '../../database'
import type { PrismaClient } from '../../generated/client'
import { rm } from 'node:fs/promises'
import { defaultNames, first, second } from '../../ingest/people'
import type { BooksCheck } from '../journal/check'
import { aiProgress } from './ai'
import { deepSeekRequest, effectiveKey, storeKey, validKey, type AiConfig } from './ai-key'
import { fixedProvince, provinceInput, setProvince } from './province'

export class SettingsService {
  constructor(private readonly db: PrismaClient, private readonly config: AiConfig, private readonly request = fetch) {}

  async get(): Promise<Settings> {
    const [record, key] = await Promise.all([
      this.db.dashboardSettings.findUnique({ where: { id: 1 } }), effectiveKey(this.config),
    ])
    return {
      savingsTarget: record?.savingsTarget ?? 0.5,
      aiEnabled: record?.aiEnabled ?? false,
      chatEnabled: record?.chatEnabled ?? false,
      aiConfigured: Boolean(key.key),
      aiKeySource: key.source,
      people: [{ id: first, name: record?.firstPerson ?? defaultNames.firstPerson }, { id: second, name: record?.secondPerson ?? defaultNames.secondPerson }],
      province: record?.province ?? null,
      petrolProvince: fixedProvince(),
    }
  }

  progress() { return aiProgress(this.db, this.config) }

  async setKey(body: { key?: unknown }) {
    const key = typeof body?.key === 'string' ? body.key.trim() : undefined
    if (!validKey(key) || !this.config.keyPath) throw new BadRequestException('key 无效')
    let validation: 'invalid' | 'balance' | 'valid' | undefined
    try {
      const response = await deepSeekRequest(this.config, this.request, key, '/user/balance')
      if (response.ok) {
        const result = await response.json()
        if (typeof result?.is_available === 'boolean') validation = result.is_available ? 'valid' : 'balance'
      } else {
        await response.body?.cancel()
        if (response.status === 401 || response.status === 403) validation = 'invalid'
        if (response.status === 402) validation = 'balance'
      }
    } catch {
      // Upstream errors and payloads can contain credentials. Use a fixed response.
    }
    if (validation === 'invalid') throw new BadRequestException('key 无效')
    if (validation === 'balance') throw new BadRequestException('余额不足')
    if (validation !== 'valid') throw new ServiceUnavailableException('连不上 DeepSeek，稍后再试')
    await storeKey(this.config.keyPath, key)
    return this.get()
  }

  async deleteKey() {
    const key = await effectiveKey(this.config)
    if (key.source !== 'saved' || !this.config.keyPath) throw new BadRequestException('没有可删除的 DeepSeek key')
    await this.patch({ aiEnabled: false, chatEnabled: false })
    await rm(this.config.keyPath, { force: true })
    return this.get()
  }

  async patch(body: SettingsPatch) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid settings')
    const { savingsTarget, aiEnabled, chatEnabled, people } = body
    const names = people === undefined ? undefined : Array.isArray(people) && people.length === 2 ? people.map(name => typeof name === 'string' ? name.trim() : '') : []
    if (names && (names.length !== 2 || names.some(name => !name || [...name].length > 20 || /[\p{C}（）"\\]/u.test(name)))) throw new BadRequestException('名字需要 1 到 20 个字，不能有括号和引号')
    if (names && names[0] === names[1]) throw new BadRequestException('两个人的名字不能相同')
    if ((savingsTarget !== undefined && (typeof savingsTarget !== 'number' || !Number.isFinite(savingsTarget) || savingsTarget < 0 || savingsTarget > 1)) ||
        [aiEnabled, chatEnabled].some(value => value !== undefined && typeof value !== 'boolean')) throw new BadRequestException('Invalid settings')
    const province = body.province === undefined ? undefined : provinceInput(body.province)
    const data = { savingsTarget, aiEnabled, chatEnabled, firstPerson: names?.[0], secondPerson: names?.[1] }
    await retryWrite(() => this.db.$transaction(async tx => {
      await tx.dashboardSettings.upsert({ where: { id: 1 }, create: { id: 1, ...data }, update: data })
      if (province !== undefined) await setProvince(tx, province)
    }))
    return this.get()
  }
}

@Module({})
export class SettingsModule {
  static register(settings: SettingsService, books: Pick<BooksCheck, 'read' | 'choose'>) {
    @Controller('api/settings')
    class SettingsController {
      @Get() get() { return settings.get() }
      @Get('ai-progress') progress() { return settings.progress() }
      /** Whether the journal agrees with the figures of the page. */
      @Get('books') books() { return books.read() }
      @Put('books') chooseFigures(@Body() body: unknown) { return books.choose(body) }
      @Put('deepseek-key') setKey(@Body() body: { key?: unknown }) { return settings.setKey(body) }
      @Delete('deepseek-key') deleteKey() { return settings.deleteKey() }
      @Patch() patch(@Body() body: SettingsPatch) { return settings.patch(body) }
    }
    return { module: SettingsModule, controllers: [SettingsController] }
  }
}
