import { BadRequestException, Controller, Get, Module, Query } from '@nestjs/common'
import { MetricsService, validMonth } from '../metrics/metrics.service'

@Module({})
export class OverviewModule {
  static register(metrics: MetricsService) {
    @Controller('api/overview')
    class OverviewController {
      @Get() get(@Query('period') period: unknown = 'month', @Query('month') month: unknown) {
        if (period !== 'month' && period !== 'quarter' && period !== 'year') throw new BadRequestException('Invalid period')
        return metrics.overview(period, validMonth(month))
      }
    }
    return { module: OverviewModule, controllers: [OverviewController] }
  }
}
