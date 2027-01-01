import type { PrismaClient } from './generated/client'
import type { createIntake } from './ingest/intake'
import { CardInbox } from './ingest/card-question'
import { LoginInbox } from './ingest/logins'
import { ManualMailInbox } from './ingest/mailbox-inbox'
import { AccountsService } from './modules/accounts/accounts.module'
import { AdviceService } from './modules/advice/service'
import { dashboardInbox } from './modules/categories/inbox'
import { MatchingContributor } from './modules/inbox/matching-contributor'
import { createTradeLinkInbox, InvestmentsService } from './modules/investments'
import { loansInbox } from './modules/loans/inbox'
import { LoansService } from './modules/loans/service'
import { MetricsService } from './modules/metrics/metrics.service'
import { RecurringCharges } from './modules/recurring/recurring'
import { aiConfig } from './modules/settings/ai'
import { SettingsService } from './modules/settings/settings.module'
import { TopUpInbox } from './modules/utilities/inbox'
import { UtilitiesService } from './modules/utilities/service'
import type { InboxContributor } from './ports'

/** Everything the pages and the AI tools use. A change by an AI tool gets a set of its own on top of its database transaction. */
export function createServices(db: PrismaClient, { imports, matching, categories, pipeline }: ReturnType<typeof createIntake>) {
  const investments = new InvestmentsService(db)
  const settings = new SettingsService(db, aiConfig())
  const contributors: InboxContributor[] = []
  const balances = new MetricsService(db)
  const utilities = new UtilitiesService(db)
  const recurring = new RecurringCharges(db, async date => (await balances.read()).repayments(date), utilities)
  const metrics = new MetricsService(db, {
    investments,
    upcoming: recurring,
    inboxCount: async ledger => (await Promise.all(contributors.map(contributor => contributor.list(ledger))))
      .reduce((total, items) => total + items.length, 0),
    unmatchedMonths: () => db.$transaction(async tx => {
      const groups = await matching.groups(tx)
      return [...new Set(groups.flatMap(group => group.map(event => event.effectiveAt.slice(0, 7))))]
    }, { timeout: 30_000 }),
  })
  const loans = new LoansService(db, metrics, { investments }, undefined, pipeline)
  contributors.push(
    new MatchingContributor(db, matching, pipeline, categories),
    dashboardInbox(db, categories, metrics, async () => {
      const current = await settings.get()
      return current.aiEnabled && current.aiConfigured
    }),
    createTradeLinkInbox(db, categories),
    new ManualMailInbox(db),
    new LoginInbox(db, pipeline, categories),
    new CardInbox(db, imports),
    new TopUpInbox(utilities),
    loansInbox(db, metrics, loans),
  )
  const accounts = new AccountsService(db, metrics)
  const advice = new AdviceService(db, metrics, investments, aiConfig())
  return { db, matching, categories, pipeline, accounts, loans, metrics, investments, recurring, utilities, advice, settings, inbox: contributors }
}

export type Services = ReturnType<typeof createServices>
