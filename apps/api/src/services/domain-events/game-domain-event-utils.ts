import { eq } from 'drizzle-orm'
import type { Tx } from '../../db/client.js'
import { domainEvents } from '../../db/schema.js'

export async function deleteDomainEvent(tx: Tx, eventId: string): Promise<void> {
  await tx.delete(domainEvents).where(eq(domainEvents.id, eventId))
}
