import { BadRequestException, Body, Controller, type DynamicModule, Get, HttpCode, Module, Param, Post, Query } from '@nestjs/common'
import type { HideInput } from '@ledger/shared'
import { retryWrite } from '../../database'
import type { CategoriesService } from '../categories/categories.service'
import { describeHiding, setHidden } from './hidden'

/** The only routes that tell about hidden rows. */
@Module({})
export class HiddenModule {
  static register(categories: CategoriesService): DynamicModule {
    const { db } = categories

    @Controller('api/hidden-transactions')
    class HiddenController {
      @Get()
      list(@Query() query: Record<string, unknown>) { return categories.transactions(query, true) }

      @Get(':id')
      describe(@Param('id') id: string) { return db.$transaction(tx => describeHiding(tx, id)) }

      @Post(':id')
      @HttpCode(200)
      async change(@Param('id') id: string, @Body() input: HideInput) {
        const { action, merchant = false } = input ?? {}
        if (action !== 'hide' && action !== 'show' || typeof merchant !== 'boolean') throw new BadRequestException('Invalid action')
        await retryWrite(() => db.$transaction(tx => setHidden(tx, id, action === 'hide', merchant), { timeout: 30_000 }))
        return { ok: true }
      }
    }

    return { module: HiddenModule, controllers: [HiddenController] }
  }
}
