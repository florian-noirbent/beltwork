import type { MapSnapshotResponse } from '@beltwork/contracts'
import { eq } from 'drizzle-orm'
import { asteroid, players, scannedAsteroids, stations } from '../db/schema.js'
import { mapRules } from '../map/config.js'
import type { AppServices } from '../types/api.js'

export async function getMapSnapshotForPlayer(
  services: AppServices,
  playerId: string,
): Promise<MapSnapshotResponse> {
  const mapConfig = mapRules(services.catalog)
  const templateById = services.catalog.asteroidTemplatesById
  const stationRows = await services.db
    .select({
      id: stations.id,
      playerId: stations.playerId,
      x: stations.x,
      y: stations.y,
    })
    .from(stations)

  const playerRows = await services.db
    .select({
      id: players.id,
      displayName: players.displayName,
    })
    .from(players)

  const playerNameById = new Map(playerRows.map((row) => [row.id, row.displayName]))

  const asteroidRows = await services.db
    .select({
      id: asteroid.id,
      x: asteroid.x,
      y: asteroid.y,
      templateId: asteroid.templateId,
    })
    .from(asteroid)
    .where(eq(asteroid.isDepleted, false))

  const scanRows = await services.db
    .select({
      asteroidId: scannedAsteroids.asteroidId,
      remainingUnits: scannedAsteroids.remainingUnits,
      scannedAt: scannedAsteroids.scannedAt,
    })
    .from(scannedAsteroids)
    .where(eq(scannedAsteroids.playerId, playerId))

  const scanByAsteroidId = new Map(
    scanRows.map((row) => [
      row.asteroidId,
      {
        remainingUnits: row.remainingUnits,
        scannedAt: row.scannedAt,
      },
    ]),
  )

  return {
    world_bounds: {
      min_x: mapConfig.worldBounds.minX,
      max_x: mapConfig.worldBounds.maxX,
      min_y: mapConfig.worldBounds.minY,
      max_y: mapConfig.worldBounds.maxY,
    },
    stations: stationRows.map((stationRow) => ({
      id: stationRow.id,
      x: stationRow.x,
      y: stationRow.y,
      name: playerNameById.get(stationRow.playerId) ?? 'Unknown Station',
    })),
    asteroids: asteroidRows.map((row) => {
      const scan = scanByAsteroidId.get(row.id)
      if (!scan) {
        return {
          id: row.id,
          x: row.x,
          y: row.y,
          is_scanned: false,
        }
      }

      const template = templateById.get(row.templateId)
      return {
        id: row.id,
        x: row.x,
        y: row.y,
        is_scanned: true,
        name: template?.name,
        yield_multiplier: template?.yield_multiplier,
        composition: template?.composition,
        template_id: row.templateId,
        scanned_remaining_units: scan.remainingUnits,
        scanned_at: scan.scannedAt.toISOString(),
      }
    }),
  }
}
