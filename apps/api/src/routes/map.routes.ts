import { apiRoutes } from '@beltwork/contracts'
import type { FastifyInstance } from 'fastify'
import { and, eq } from 'drizzle-orm'
import { asteroid, scannedAsteroids } from '../db/schema.js'
import { ApiError } from '../errors/api-error.js'
import { registerContractRoute, type ContractRouteHandler } from '../http/contract-route.js'
import { requireSession } from '../http/session.js'
import { getMapSnapshot } from '../services/map.service.js'
import type { AppServices, ResolvedAuthSession } from '../types/api.js'

const routes = apiRoutes.map

export function registerMapRoutes(app: FastifyInstance, services: AppServices): void {
  const handleMap: ContractRouteHandler<typeof routes.getMap, ResolvedAuthSession> = async (
    _request,
    _reply,
    { auth, query },
  ) => {
    return getMapSnapshot(services, { playerId: auth.playerId, area: query.bbox ?? null })
  }

  const handleScanAsteroid: ContractRouteHandler<
    typeof routes.scanAsteroid,
    ResolvedAuthSession
  > = async (_request, _reply, { auth, params }) => {
    const [asteroidRow] = await services.db
      .select({
        id: asteroid.id,
        remainingUnits: asteroid.remainingUnits,
      })
      .from(asteroid)
      .where(and(eq(asteroid.id, params.id), eq(asteroid.isDepleted, false)))
      .limit(1)

    if (!asteroidRow) {
      throw new ApiError('asteroid_not_found')
    }

    const scannedAt = services.clock.now()
    const [scanRow] = await services.db
      .insert(scannedAsteroids)
      .values({
        playerId: auth.playerId,
        asteroidId: asteroidRow.id,
        remainingUnits: asteroidRow.remainingUnits,
        scannedAt,
        updatedAt: scannedAt,
      })
      .onConflictDoUpdate({
        target: [scannedAsteroids.playerId, scannedAsteroids.asteroidId],
        set: {
          remainingUnits: asteroidRow.remainingUnits,
          scannedAt,
          updatedAt: scannedAt,
        },
      })
      .returning({
        asteroidId: scannedAsteroids.asteroidId,
        remainingUnits: scannedAsteroids.remainingUnits,
        scannedAt: scannedAsteroids.scannedAt,
      })

    return {
      scanned: true,
      asteroid_id: scanRow.asteroidId,
      remaining_units: scanRow.remainingUnits,
      scanned_at: scanRow.scannedAt.toISOString(),
    }
  }

  const session = requireSession(services)
  registerContractRoute(app, routes.getMap, handleMap, session)
  registerContractRoute(app, routes.scanAsteroid, handleScanAsteroid, session)
}
