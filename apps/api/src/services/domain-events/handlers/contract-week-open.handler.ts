import { weekOf } from '@beltwork/domain'
import { eq } from 'drizzle-orm'
import { z } from 'zod'
import { contractWeekRulesFromCatalog } from '../../../application/contract/contract-rules.js'
import { ensureContractWeekInTransaction } from '../../../application/contract/ensure-contract-week.js'
import { domainEvents } from '../../../db/schema.js'
import type { AppServices } from '../../../types/api.js'
import { contractPorts } from '../../contract.service.js'
import type { DomainEventHandlerDefinition } from '../types.js'

const contractWeekOpenPayloadSchema = z.object({})

type ContractWeekOpenPayload = Record<string, never>

/**
 * Ensures the current contract week and moves its own row to that week's `closes_at` (ADR-0011,
 * section 6).
 *
 * It is the one handler that reads the clock: a worker that was stopped for three weeks must create
 * only the current week, not the weeks in which nobody played.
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
