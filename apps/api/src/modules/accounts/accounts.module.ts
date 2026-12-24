import { BadRequestException, Body, Controller, Get, Module, NotFoundException, Param, Patch, Post, Query } from '@nestjs/common'
import type { AccountInput, PersonId, SnapshotInput } from '@ledger/shared'
import { randomUUID } from 'node:crypto'
import { retryWrite } from '../../database'
import type { PrismaClient } from '../../generated/client'
import { statementSnapshot } from '../../ingest/ledger'
import { loginOf } from '../../ingest/login-accounts'
import { assignPeople, isPersonId, setLoginPerson } from '../../ingest/people'
import { groupNames, groupOf, MetricsService, shanghaiToday, snapshotTime, validMonth } from '../metrics/metrics.service'

export function validPerson(value: unknown): PersonId | undefined {
  if (value === undefined) return undefined
  if (value !== '1' && value !== '2') throw new BadRequestException('Invalid person')
  return Number(value) as PersonId
}

const kinds = { bank: 'bank', platform: 'wallet', credit: 'liability', invest: 'invest' }

function accountData(body: Partial<AccountInput>, patch: boolean) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new BadRequestException('Invalid account')
  const { name, group, mode, institution, last4, currency, repaymentDay, personId } = body
  if ((!patch || name !== undefined) && (typeof name !== 'string' || !name.trim() || name.length > 100) ||
      (!patch || group !== undefined) && (typeof group !== 'string' || !Object.hasOwn(groupNames, group)) ||
      (!patch || mode !== undefined) && !['auto', 'semi', 'manual'].includes(mode!) ||
      (institution != null && (typeof institution !== 'string' || institution.length > 100)) ||
      (last4 != null && (typeof last4 !== 'string' || !/^\d{4}$/.test(last4))) ||
      (currency !== undefined && (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency))) ||
      (personId !== undefined && !isPersonId(personId)) ||
      (repaymentDay != null && (!Number.isInteger(repaymentDay) || repaymentDay < 1 || repaymentDay > 31))) {
    throw new BadRequestException('Invalid account')
  }
  return { name: name?.trim(), dashboardGroup: group, kind: group && kinds[group], mode, institution, last4, currency, repaymentDay, ...(personId !== undefined && { personId, personChosen: true }) }
}

export class AccountsService {
  constructor(private readonly db: PrismaClient, private readonly metrics: MetricsService) {}

  async write(body: Partial<AccountInput>, id?: string) {
    const data = accountData(body, Boolean(id))
    const account = await retryWrite(() => this.db.$transaction(async tx => {
      const current = id ? await tx.account.findUnique({ where: { id } }) : null
      if (id && (!current || current.kind === 'clearing')) throw new NotFoundException('Account not found')
      const group = data.dashboardGroup ?? (current && groupOf(current))
      const day = data.repaymentDay === undefined ? current?.repaymentDay : data.repaymentDay
      if (day != null && group !== 'credit') throw new BadRequestException('Repayment day requires a credit account')
      if (current && data.currency && data.currency !== current.currency) {
        const [snapshots, postings] = await Promise.all([
          tx.balanceSnapshot.count({ where: { accountId: current.id } }),
          tx.posting.count({ where: { accountId: current.id } }),
        ])
        if (snapshots || postings) throw new BadRequestException('Currency cannot change after recording money')
      }
      if (!current) return tx.account.create({ data: { ...data, id: randomUUID(), name: data.name!, kind: data.kind! } })
      const saved = await tx.account.update({ where: { id: current.id }, data })
      // The wallet stands for its login, so 花呗 and the cards that only this login names go along.
      const own = loginOf(current.id)
      if (own?.wallet && isPersonId(data.personId)) await setLoginPerson(tx, own.login, data.personId)
      if (data.personId !== undefined) await assignPeople(tx)
      return saved
    }))
    const ledger = await this.metrics.read()
    return ledger.accountSummary(ledger.accounts.find(item => item.id === account.id)!, shanghaiToday())
  }

  async snapshot(id: string, body: SnapshotInput) {
    const effectiveAt = snapshotTime(body?.date)
    if (!Number.isSafeInteger(body?.balanceCents)) throw new BadRequestException('Invalid snapshot balance')
    return retryWrite(() => this.db.$transaction(async tx => {
      const account = await tx.account.findUnique({ where: { id } })
      if (!account || account.kind === 'clearing') throw new NotFoundException('Account not found')
      if (groupOf(account) === 'invest') throw new BadRequestException('Investment balances come from holdings')
      const balanceCents = BigInt(body.balanceCents)
      const key = { accountId: id, effectiveAt }
      // The last balance typed in for a day replaces every other one of that day, typed or printed.
      await tx.balanceSnapshot.deleteMany({ where: {
        accountId: id, effectiveAt: { startsWith: effectiveAt.slice(0, 10) },
        // A printed one of the same time goes too. Its id would let a later statement replace the typed number.
        OR: [{ effectiveAt: { not: effectiveAt } }, { id: { startsWith: statementSnapshot } }],
      } })
      const previous = await tx.balanceSnapshot.findUnique({ where: { accountId_effectiveAt: key } })
      const data = previous?.balanceCents === balanceCents ? {} : { balanceCents, cnyCents: null, acknowledged: false }
      const snapshot = await tx.balanceSnapshot.upsert({
        where: { accountId_effectiveAt: key }, create: { ...key, id: randomUUID(), balanceCents }, update: data,
      })
      const { computedCents, differenceCents } = await new MetricsService(tx).snapshotCheck(account, snapshot)
      return { computedCents, differenceCents }
    }))
  }
}

@Module({})
export class AccountsModule {
  static register(accounts: AccountsService, metrics: MetricsService) {
    @Controller('api/accounts')
    class AccountsController {
      @Get() list(@Query('month') month: unknown, @Query('person') person: unknown) { return metrics.accounts(validMonth(month), validPerson(person)) }
      @Post() create(@Body() input: AccountInput) { return accounts.write(input) }
      @Get(':id') detail(@Param('id') id: string, @Query('month') month: unknown) { return metrics.account(id, validMonth(month)) }
      @Patch(':id') patch(@Param('id') id: string, @Body() input: Partial<AccountInput>) { return accounts.write(input, id) }
      @Post(':id/snapshots') snapshot(@Param('id') id: string, @Body() input: SnapshotInput) { return accounts.snapshot(id, input) }
    }
    return { module: AccountsModule, controllers: [AccountsController] }
  }
}
