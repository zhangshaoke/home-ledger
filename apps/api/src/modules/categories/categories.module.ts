import { BadRequestException, Body, Controller, Delete, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common'
import type { CategoryKind, RuleInput, TransactionPatch } from '@ledger/shared'
import { MetricsService, validMonth } from '../metrics/metrics.service'
import { CategoriesService } from './categories.service'
import { categories, nodes } from './taxonomy'

@Module({})
export class CategoriesModule {
  static register(service: CategoriesService, metrics: MetricsService) {
    @Controller('api')
    class CategoriesController {
      @Get('categories') list() { return categories }
      @Get('categories/summary')
      async summary(@Query('month') month: unknown, @Query('kind') kind: unknown = 'expense') {
        if (kind !== 'expense' && kind !== 'income' && kind !== 'transfer') throw new BadRequestException('Invalid category kind')
        const selected = validMonth(month)
        return (await metrics.read()).categorySummary(selected, kind as CategoryKind)
      }

      @Get('categories/:id')
      async detail(@Param('id') id: string, @Query('month') month: unknown) {
        const node = nodes.get(id)
        if (!node) throw new NotFoundException('Category not found')
        const selected = validMonth(month)
        const [ledger, rules] = await Promise.all([
          metrics.read(), service.rules(selected, [id, ...node.children.map(child => child.id)]),
        ])
        return { ...ledger.categoryDetail(id, selected), rules }
      }

      @Get('rules') rules(@Query('month') month: unknown) { return service.rules(validMonth(month)) }
      @Post('rules') createRule(@Body() input: RuleInput) { return service.rule(input, validMonth()) }
      @Patch('rules/:id') patchRule(@Param('id') id: string, @Body() input: Partial<RuleInput>) { return service.rule(input, validMonth(), id) }
      @Delete('rules/:id') deleteRule(@Param('id') id: string) { return service.deleteRule(id) }
      @Get('transactions') transactions(@Query() query: Record<string, unknown>) { return service.transactions(query) }
      @Patch('transactions/:id') edit(@Param('id') id: string, @Body() input: TransactionPatch) { return service.patch(id, input) }
    }

    return { module: CategoriesModule, controllers: [CategoriesController] }
  }
}
