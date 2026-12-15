import { z } from 'zod'

/**
 * Identifier of a database row in a response. Postgres `uuid` columns accept any
 * 8-4-4-4-12 hexadecimal string, so responses are checked with `z.guid()`, not the stricter
 * RFC 9562 `z.uuid()` that request parameters use.
 */
export const entityIdSchema = z.guid()

/**
 * Identifier sent by a client in a path parameter or a body. Requests are checked against
 * RFC 9562 (`z.uuid()`), which is what the routes have always accepted.
 */
export const requestUuidSchema = z.uuid()

/** UTC timestamp as produced by `Date.prototype.toISOString()`, for example `2026-01-01T00:00:00.000Z`. */
export const isoDateTimeSchema = z.iso.datetime()

/**
 * Integer map coordinate, as stored in the `x` and `y` columns: a 32-bit signed integer, the range
 * of a PostgreSQL `integer`. A request value outside that range is rejected here, before it reaches
 * a query.
 */
export const coordinateSchema = z.int32()

/**
 * Body of a `304 Not Modified` response: there is none. A route declares `304` only for a
 * conditional `GET`: the client sent `If-None-Match` with the current entity tag of the resource.
 */
export const notModifiedResponseSchema = z.undefined()

/** Count of units, levels or slots: a non-negative integer. */
export const countSchema = z.int().nonnegative()

/**
 * A query string parameter given once. A parameter repeated in the URL (`?a=1&a=2`) is parsed by
 * Fastify into an array and is rejected here.
 */
export const singleQueryValueSchema = z.custom<string>((value) => typeof value === 'string', {
  message: 'Expected query string value',
})
