import { Body, Controller, Get, Module, Patch, Post } from '@nestjs/common'
import type { AdviceService } from './service'

@Module({})
export class AdviceModule {
  static register(advice: AdviceService) {
    @Controller('api/advice')
    class AdviceController {
      @Get() get() { return advice.view() }
      @Patch() enable(@Body('enabled') enabled: unknown) { return advice.enable(enabled) }
      @Post('analyze') analyze() { return advice.analyze() }
      @Post('dismiss') dismiss(@Body('ids') ids: unknown) { return advice.dismiss(ids) }
    }
    return { module: AdviceModule, controllers: [AdviceController] }
  }
}
