import { Body, Controller, Module, Post, Res } from '@nestjs/common'
import type { Response } from 'express'
import { readConversation, type ChatService } from './service'

@Module({})
export class ChatModule {
  static register(chat: ChatService) {
    @Controller('api/chat')
    class ChatController {
      @Post() async ask(@Body() body: unknown, @Res() response: Response) {
        const messages = readConversation(body)
        const gone = new AbortController()
        response.on('close', () => gone.abort())
        response.status(200).setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
        // Reverse proxies would otherwise hold the answer back until it is complete.
        response.setHeader('X-Accel-Buffering', 'no')
        response.flushHeaders()
        await chat.answer(messages, event => { if (!gone.signal.aborted) response.write(JSON.stringify(event) + '\n') }, gone.signal)
        response.end()
      }
    }
    return { module: ChatModule, controllers: [ChatController] }
  }
}
