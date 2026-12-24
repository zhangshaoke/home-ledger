import { Body, Controller, Delete, DynamicModule, Get, Module, Param, Patch, Post } from '@nestjs/common'
import { RecurringCharges } from './recurring'

@Controller('api/recurring')
class RecurringController {
  constructor(private readonly charges: RecurringCharges) {}

  @Get()
  list() { return this.charges.list() }

  @Post()
  create(@Body() body: unknown) { return this.charges.create(body) }

  @Patch(':id')
  update(@Param('id') id: string, @Body() body: unknown) { return this.charges.update(id, body) }

  @Delete(':id')
  async delete(@Param('id') id: string) {
    await this.charges.delete(id)
    return { ok: true }
  }
}

@Module({ controllers: [RecurringController] })
export class RecurringModule {
  static register(charges: RecurringCharges): DynamicModule {
    return { module: RecurringModule, providers: [{ provide: RecurringCharges, useValue: charges }] }
  }
}
