import { allocateResourceBreakdown } from '@beltwork/domain'
import { eq, sql } from 'drizzle-orm'
import { asteroid, miningOperations } from '../../../db/schema.js'
import { asteroidCompositionForTemplate } from '../../mining-config.service.js'
import type { AppServices } from '../../../types/api.js'
import { createPlayerJournalEntry, formatJournalResourceList } from '../../journal.service.js'
import {
  parseMiningOperationPhasePayload,
  type MiningOperationPhasePayload,
} from '../payload-parsers.js'
import {
  creditStationInventory,
  deleteDomainEvent,
  sameTimestamp,
  touchStationSimulationTime,
} from '../game-domain-event-utils.js'
import type { DomainEventHandlerDefinition } from '../types.js'

export const stationMiningRigReturnedEventHandler: DomainEventHandlerDefinition<
  MiningOperationPhasePayload,
  AppServices
> = {
  requiresStationLock: true,
  parsePayload: parseMiningOperationPhasePayload,
  async handle(input) {
    await input.tx.execute(
      sql`select id from mining_operations where id = ${input.payload.operationId} and station_id = ${input.stationId} for update`,
    )

    const [operationRow] = await input.tx
      .select({
        id: miningOperations.id,
        stationId: miningOperations.stationId,
        asteroidId: miningOperations.asteroidId,
        status: miningOperations.status,
        phaseStartedAt: miningOperations.phaseStartedAt,
        completedAt: miningOperations.completedAt,
        quantity: miningOperations.quantity,
      })
      .from(miningOperations)
      .where(eq(miningOperations.id, input.payload.operationId))
      .limit(1)

    if (!operationRow || operationRow.stationId !== input.stationId) {
      input.services.logger.warn(
        { eventId: input.eventId },
        'domain_event_mining_returned_missing_operation',
      )
      await deleteDomainEvent(input.tx, input.eventId)
      return
    }

    if (
      operationRow.completedAt ||
      operationRow.status !== 'returning' ||
      !sameTimestamp(operationRow.phaseStartedAt, input.payload.phaseStartedAt)
    ) {
      await deleteDomainEvent(input.tx, input.eventId)
      return
    }

    const [asteroidRow] = await input.tx
      .select({
        templateId: asteroid.templateId,
      })
      .from(asteroid)
      .where(eq(asteroid.id, operationRow.asteroidId))
      .limit(1)

    let journalResourceEntries: Array<{
      resource_key: string
      amount: number
    }> = []

    if (asteroidRow && operationRow.quantity > 0) {
      const composition = asteroidCompositionForTemplate(
        input.services.catalog,
        asteroidRow.templateId,
      )
      if (composition) {
        const allocations = allocateResourceBreakdown(operationRow.quantity, composition)
        await creditStationInventory(input.tx, {
          stationId: input.stationId,
          allocations,
          effectiveAt: input.effectiveAt,
        })
        journalResourceEntries = [...allocations.entries()].map(([resourceKey, amount]) => ({
          resource_key: resourceKey,
          amount,
        }))
      } else {
        input.services.logger.warn(
          { eventId: input.eventId, asteroidTemplateId: asteroidRow.templateId },
          'domain_event_mining_returned_missing_composition',
        )
      }
    }

    await input.tx
      .update(miningOperations)
      .set({
        completedAt: input.effectiveAt,
        phaseFinishAt: input.effectiveAt,
        dueAt: null,
        updatedAt: input.effectiveAt,
      })
      .where(eq(miningOperations.id, operationRow.id))

    await touchStationSimulationTime(input.tx, input.stationId, input.effectiveAt)
    if (journalResourceEntries.length > 0) {
      const formattedResources = formatJournalResourceList(
        input.services.catalog,
        journalResourceEntries.map((resource) => [resource.resource_key, resource.amount]),
      )
      if (formattedResources.length > 0) {
        const description =
          input.payload.returnReason === 'asteroid_depleted'
            ? `Mining rig returned after depleting the asteroid with ${formattedResources}!`
            : input.payload.returnReason === 'cargo_full'
              ? `Mining rig returned with full cargo: ${formattedResources}!`
              : `Mining rig returned with ${formattedResources}!`
        await createPlayerJournalEntry(input.tx, {
          stationId: input.stationId,
          eventType: 'station.mining.rig.returned.v1',
          importance: 'important',
          description,
          occurredAt: input.effectiveAt,
          metadataJson: {
            operation_id: operationRow.id,
            asteroid_id: operationRow.asteroidId,
            return_reason: input.payload.returnReason ?? null,
            resources: journalResourceEntries,
          },
        })
      }
    }
    await deleteDomainEvent(input.tx, input.eventId)
  },
}
