import { z } from 'zod'

/**
 * Postgres `uuid` columns accept any 8-4-4-4-12 hexadecimal string, so responses are checked less
 * strictly than requests (`z.uuid`).
 */
export const entityIdSchema = z.guid()

/** RFC 9562, stricter than {@link entityIdSchema}. */
export const requestUuidSchema = z.uuid()

/** As `Date.prototype.toISOString` writes it. */
export const isoDateTimeSchema = z.iso.datetime()

/** The range of a PostgreSQL `integer`, so a larger value is refused before it reaches a query. */
export const coordinateSchema = z.int32()

/**
 * A station on a course drifts: `x` and `y` are where it was at `started_at`, and it moves in a
 * straight line to `to_x`, `to_y`, where it parks. `started_at` is `null` while it waits for
 * supplies at `x`, `y`. A client computes where it is with `stationPositionAt` of
 * `@beltwork/domain`. `course` is `null` while the station is parked.
 */
export const stationPlaceShape = {
  x: z.number(),
  y: z.number(),
  course: z
    .strictObject({
      to_x: z.number(),
      to_y: z.number(),
      speed_units_per_hour: z.number().positive(),
      started_at: isoDateTimeSchema.nullable(),
    })
    .nullable(),
}

export type StationPlace = z.infer<z.ZodObject<typeof stationPlaceShape>>

/** A `304` has no body. */
export const notModifiedResponseSchema = z.undefined()

export const countSchema = z.int().nonnegative()

/** Fastify parses a repeated parameter into an array, which is refused here. */
export const singleQueryValueSchema = z.custom<string>((value) => typeof value === 'string', {
  message: 'Expected query string value',
})
