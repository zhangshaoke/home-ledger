import { Body, Controller, Delete, Get, Module, Param, Patch, Post, Put } from '@nestjs/common'
import type { UtilitiesService } from './service'

@Module({})
export class UtilitiesModule {
  static register(service: UtilitiesService) {
    @Controller('api/utilities')
    class UtilitiesController {
      @Get() view() { return service.view() }
      @Post('tariffs') addTariff(@Body() body: unknown) { return service.saveTariff(body) }
      @Patch('tariffs/:id') editTariff(@Param('id') id: string, @Body() body: unknown) { return service.saveTariff(body, id) }
      @Delete('tariffs/:id') deleteTariff(@Param('id') id: string) { return service.deleteTariff(id) }
      @Put('bills') saveBills(@Body() body: unknown) { return service.saveBills(body) }
      @Post('readings') addReading(@Body() body: unknown) { return service.addReading(body) }
      @Delete('readings/:id') deleteReading(@Param('id') id: string) { return service.deleteReading(id) }
    }
    return { module: UtilitiesModule, controllers: [UtilitiesController] }
  }
}
