import { Body, Controller, Delete, Get, Module, Param, Post, Put, Query, type DynamicModule } from '@nestjs/common'
import { InvestmentsService } from './service'

export { InvestmentsService } from './service'
export { fundStage } from './funds'
export { createTradeLinkInbox, tradeLinkStage } from './links'

@Controller('api')
class InvestmentsController {
  constructor(private readonly investments: InvestmentsService) {}

  @Get('investments')
  overview(@Query('month') month: unknown) {
    return this.investments.overview(month)
  }

  @Post('holdings')
  create(@Body() input: unknown) {
    return this.investments.createHolding(input)
  }

  @Put('holdings/:id')
  update(@Param('id') id: string, @Body() input: unknown) {
    return this.investments.updateShares(id, input)
  }

  @Get('holdings/:id/trades')
  trades(@Param('id') id: string) {
    return this.investments.listTrades(id)
  }

  @Post('holdings/:id/trades')
  addTrade(@Param('id') id: string, @Body() input: unknown) {
    return this.investments.addTrade(id, input)
  }

  @Delete('trades/:id')
  deleteTrade(@Param('id') id: string) {
    return this.investments.deleteTrade(id)
  }
}

@Module({})
export class InvestmentsModule {
  static register(investments: InvestmentsService): DynamicModule {
    return {
      module: InvestmentsModule,
      controllers: [InvestmentsController],
      providers: [{ provide: InvestmentsService, useValue: investments }],
      exports: [InvestmentsService],
    }
  }
}
