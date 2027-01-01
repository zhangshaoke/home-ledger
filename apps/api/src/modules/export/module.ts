import { Controller, Get, Module, Res } from '@nestjs/common'
import type { Response } from 'express'
import type { PrismaClient } from '../../generated/client'
import { version } from '../../version'
import { readBooks } from '../journal/compare'
import { beancount } from './beancount'

@Module({})
export class ExportModule {
  static register(db: PrismaClient) {
    /** For the owner only. The text is made for the answer and is kept nowhere. */
    @Controller('api/export')
    class ExportController {
      @Get()
      async beancount(@Res() response: Response) {
        const books = await readBooks(db)
        response.attachment(`home-ledger-${books.today}.beancount`).type('text/plain').send(beancount(books, version))
      }
    }
    return { module: ExportModule, controllers: [ExportController] }
  }
}
