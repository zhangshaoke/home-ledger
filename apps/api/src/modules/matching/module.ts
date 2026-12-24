import { BadRequestException, Body, Controller, type DynamicModule, Get, HttpCode, Module, NotFoundException, Param, Post } from '@nestjs/common'
import type { PrismaClient } from '../../generated/client'
import type { EventPipeline, TransactionViews } from '../../ports'
import { requireVisible } from '../hidden/hidden'
import { Matching, matchWrite } from './matching'

@Module({})
export class MatchingModule {
  static create(db: PrismaClient, matching: Matching, pipeline: EventPipeline, views: TransactionViews, exclusive = <T>(run: () => Promise<T>) => run()): DynamicModule {
    @Controller('api/transactions')
    class MatchingController {
      @Get(':id/merge-candidates')
      async candidates(@Param('id') id: string) {
        const peers = await db.$transaction(async tx => {
          await requireVisible(tx, [id])
          return matching.peers(tx, id)
        })
        const entries = await views.byIds(peers)
        return [...new Map(entries.filter(entry => entry.id !== id).map(entry => [entry.id, entry])).values()]
      }

      @Post(':id/merge')
      @HttpCode(200)
      async merge(@Param('id') id: string, @Body('otherId') other: unknown) {
        if (typeof other !== 'string' || !other || other.length > 200) throw new BadRequestException('otherId is required')
        return this.visible(await exclusive(() => matchWrite(db, pipeline, async tx => {
          await requireVisible(tx, [id, other])
          return matching.confirm(tx, id, other)
        })))
      }

      @Post(':id/unmerge')
      @HttpCode(200)
      async unmerge(@Param('id') id: string, @Body('otherId') other: unknown) {
        if (other !== undefined && (typeof other !== 'string' || !other || other.length > 200)) {
          throw new BadRequestException('Invalid otherId')
        }
        return this.visible(await exclusive(() => matchWrite(db, pipeline, async tx => {
          await requireVisible(tx, [id], new NotFoundException('No match to undo'))
          return matching.undo(tx, id, other)
        })))
      }

      private async visible(id: string) {
        const [view] = await views.byIds([id])
        if (!view) throw new NotFoundException()
        return view
      }
    }

    return { module: MatchingModule, controllers: [MatchingController] }
  }
}
