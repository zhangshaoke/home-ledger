import { BadRequestException } from '@nestjs/common'
import type { InboxActionInput, InboxItem, InboxType } from '@ledger/shared'
import type { InboxContributor } from '../../ports'
import { shiftDay } from '../investments/dates'
import { remindDays } from './estimate'
import type { UtilitiesService } from './service'

/** Reminds of a prepaid balance that likely runs out. A top-up removes the item by itself. */
export class TopUpInbox implements InboxContributor {
  readonly types: InboxType[] = ['top_up']

  constructor(private readonly utilities: UtilitiesService) {}

  async list(): Promise<InboxItem[]> {
    return (await this.utilities.topUps()).map(({ kind, title, detail, from }) => ({
      id: `top_up:${kind}`, type: 'top_up', title, detail, month: null, createdAt: new Date(shiftDay(from, -remindDays) + 'T00:00:00+08:00').toISOString(),
      transactions: [], batchId: null, accountId: null, actions: [{ id: 'known', label: '知道了', input: 'none', suggestion: null }],
    }))
  }

  async act(id: string, input: InboxActionInput) {
    if (input.action !== 'known') throw new BadRequestException('Invalid top-up action')
    await this.utilities.know(id.slice('top_up:'.length))
  }
}
