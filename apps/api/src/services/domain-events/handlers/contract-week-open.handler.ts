import { weekOf } from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { contractWeekRulesFromCatalog } from '../../../application/contract/contract-rules.js'
import { ensureContractWeekInTransaction } from '../../../application/contract/ensure-contract-week.js'
import { domainEvents } from '../../../db/schema.js'
import type { AppServices } from '../../../types/api.js'
import { contractPorts } from '../../contract.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

/** The payload is an empty object: the event needs nothing but the time it runs at. */
const contractWeekOpenPayloadSchema = z.object({})

/** Payload of `contracts.week.open.v1`, which carries nothing. */
export type ContractWeekOpenPayload = Record<string, never>

/**
 * Handler of `contracts.week.open.v1`, a world-scoped event (ADR-0011, section 6): it holds no
 * station lock and takes none, and it locks no hub. In the transaction that claimed its row it
 * ensures the contract week that contains the clock's current time
 * (`ensureContractWeekInTransaction`), which locks the predecessor week and inserts the new one, and
 * then moves its own row to that week's `closes_at`, with its processing columns reset.
 *
 * It is the one handler that reads the clock (`docs/architecture.md`, section 4.10). Every other
 * handler applies a change at its `effectiveAt`, the event's `due_at`, so that a late run gives the
 * timeline of a run on time. This one applies no change at an instant: the week it creates is the
 * same whoever creates it and whenever (ADR-0011, section 6). What it must decide is which week is
 * current, and that is the clock's. So a worker that was stopped for three weeks creates only the
 * current week, from the latest contracts that exist, and not the weeks in which nobody played.
 */
export const contractWeekOpenEventHandler: DomainEventHandlerDefinition<
  ContractWeekOpenPayload,
  AppServices,
  'world'
> = {
  parsePayload: (payloadJson) =>
    contractWeekOpenPayloadSchema.safeParse(payloadJson).success ? {} : null,
  async handle({ tx, services, eventId }) {
    const week = weekOf(services.clock.now().getTime())
    const outcome = await ensureContractWeekInTransaction(
      tx,
      contractPorts(services),
      contractWeekRulesFromCatalog(services.catalog),
      week,
    )

    const nextDueAt = new Date(week.closesAt)
    await tx
      .update(domainEvents)
      .set({
        dueAt: nextDueAt,
        processedAt: null,
        attempts: 0,
        lastError: null,
        nextAttemptAt: null,
        failedAt: null,
      })
      .where(eq(domainEvents.id, eventId))

    services.logger.info(
      { week: new Date(week.opensAt), outcome: outcome.kind, nextDueAt },
      'contract_week_opened',
    )
  },
}
