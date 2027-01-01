import { Body, Controller, Delete, Get, HttpCode, Module, Param, Post, Put } from '@nestjs/common'
import type { LoanInput, LoanPaymentInput, LoanPrincipalInput, LoanRateInput } from '@ledger/shared'
import type { LoansService } from './service'

@Module({})
export class LoansModule {
  static register(loans: LoansService) {
    @Controller('api/loans')
    class LoansController {
      @Get('new') proposal() { return loans.proposal() }
      @Post('preview') @HttpCode(200) preview(@Body() input: LoanInput) { return loans.preview(input) }
      @Post() add(@Body() input: LoanInput) { return loans.add(input) }
      @Get(':id') view(@Param('id') id: string) { return loans.view(id) }
      @Get(':id/removal') removal(@Param('id') id: string) { return loans.previewRemoval(id) }
      @Delete(':id') remove(@Param('id') id: string) { return loans.remove(id) }
      @Post(':id/rate') @HttpCode(200) rate(@Param('id') id: string, @Body() input: LoanRateInput) { return loans.setRate(id, input) }
      @Post(':id/principals/:principal/preview') @HttpCode(200) correction(@Param('id') id: string, @Param('principal') principal: string, @Body() input: LoanPrincipalInput) { return loans.previewPrincipal(id, principal, input ?? {}) }
      @Get(':id/principals/:principal/removal') without(@Param('id') id: string, @Param('principal') principal: string) { return loans.previewPrincipal(id, principal, null) }
      @Put(':id/principals/:principal') correct(@Param('id') id: string, @Param('principal') principal: string, @Body() input: LoanPrincipalInput) { return loans.setPrincipal(id, principal, input ?? {}) }
      @Delete(':id/principals/:principal') untype(@Param('id') id: string, @Param('principal') principal: string) { return loans.removePrincipal(id, principal) }
      @Post(':id/payments') pay(@Param('id') id: string, @Body() input: LoanPaymentInput) { return loans.addPayment(id, input) }
      @Delete(':id/payments/:payment') unpay(@Param('id') id: string, @Param('payment') payment: string) { return loans.removePayment(id, payment) }
    }
    return { module: LoansModule, controllers: [LoansController] }
  }
}
