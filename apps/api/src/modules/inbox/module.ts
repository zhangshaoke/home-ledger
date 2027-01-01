import { BadRequestException, Body, Controller, type DynamicModule, Get, HttpCode, Module, NotFoundException, Param, Post } from '@nestjs/common'
import type { InboxActionInput, InboxItem, InboxType } from '@ledger/shared'
import type { InboxContributor } from '../../ports'
import type { MetricsService } from '../metrics/metrics.service'

@Module({})
export class InboxModule {
  static create(contributors: InboxContributor[], exclusive: <T>(run: () => Promise<T>) => Promise<T>, metrics: MetricsService): DynamicModule {
    const routes = new Map<InboxType, InboxContributor>()
    for (const contributor of contributors) for (const type of contributor.types) {
      if (routes.has(type)) throw new Error(`Duplicate inbox contributor for ${type}`)
      routes.set(type, contributor)
    }

    @Controller('api/inbox')
    class InboxController {
      @Get()
      async list(): Promise<InboxItem[]> {
        const reading = metrics.read()
        return (await Promise.all(contributors.map(part => part.list(reading)))).flat()
          .sort((a, b) => b.createdAt.localeCompare(a.createdAt) || a.id.localeCompare(b.id))
      }

      @Post(':id')
      @HttpCode(200)
      async act(@Param('id') id: string, @Body() input: InboxActionInput) {
        if (!input || typeof input.action !== 'string' || !input.action || input.action.length > 256 ||
            (input.value !== undefined && (typeof input.value !== 'string' || input.value.length > 2048))) {
          throw new BadRequestException('Invalid inbox action')
        }
        const colon = id.indexOf(':')
        const contributor = routes.get(id.slice(0, colon) as InboxType)
        if (colon < 1 || !contributor) throw new NotFoundException()
        await exclusive(() => contributor.act(id, input))
        return { ok: true }
      }
    }

    return { module: InboxModule, controllers: [InboxController] }
  }
}
