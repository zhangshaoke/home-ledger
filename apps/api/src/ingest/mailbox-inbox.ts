import { BadRequestException, NotFoundException } from '@nestjs/common'
import { retryWrite } from '../database'
import type { PrismaClient } from '../generated/client'
import type { InboxActionInput, InboxItem, InboxType } from '@ledger/shared'
import type { InboxContributor } from '../ports'
import { dailyMail } from './providers/index'

const reasons: Record<string, string> = {
  manual: '邮件只有下载链接，请从服务商官方应用下载账单后上传。',
  oversized: '邮件或附件超出大小限制，请拆分账单后手动上传。',
  parse_failed: '邮件解析失败，请保存原件后手动上传。',
  daily_failed: `${dailyMail.label}的格式无法识别，这封邮件一笔都没有导入。月账单导入后会补上这一天。`,
  intake_failed: '账单导入失败，请检查文件格式并手动上传。',
}
const visible = Object.keys(reasons)

export class ManualMailInbox implements InboxContributor {
  readonly types: InboxType[] = ['mail_manual']

  constructor(private readonly db: PrismaClient) {}

  async list(): Promise<InboxItem[]> {
    const rows = await this.db.mailReceipt.findMany({ where: { status: { in: visible } }, orderBy: { createdAt: 'desc' } })
    return rows.map(row => ({
      id: `mail_manual:${row.mailbox}:${row.uidValidity}:${row.uid}`,
      type: 'mail_manual', title: row.status === 'daily_failed' ? `${dailyMail.label}没有导入` : '账单需手动上传', detail: reasons[row.status],
      month: null, createdAt: row.createdAt.toISOString(), transactions: [], batchId: null, accountId: null,
      actions: [{ id: 'dismiss', label: '忽略', input: 'none', suggestion: null }],
    }))
  }

  async act(id: string, input: InboxActionInput) {
    if (input.action !== 'dismiss') throw new BadRequestException('Invalid mail action')
    const match = /^mail_manual:([a-f0-9]{64}):(\d{1,20}):(\d{1,10})$/.exec(id)
    if (!match) throw new NotFoundException()
    const [, mailbox, uidValidity, uid] = match
    const updated = await retryWrite(() => this.db.mailReceipt.updateMany({
      where: { mailbox, uidValidity, uid, status: { in: [...visible, 'dismissed'] } },
      data: { status: 'dismissed', retryAt: null },
    }))
    if (!updated.count) throw new NotFoundException()
  }
}
