import { z } from 'zod'
import { isoDateTimeSchema } from './common.js'
import { unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

/**
 * One objective of the guided first session (roadmap item `P8-01`), from
 * `gameconfig/objectives.json`, with the caller's progress on it.
 */
export const objectiveSchema = z.strictObject({
  /** The objective's id in the config. */
  id: z.string(),
  /** What the player should do, in a few words. */
  title: z.string(),
  /** How to do it with what the web client shows. */
  hint: z.string(),
  /**
   * When the objective was done: the instant of the earliest journal entry of the caller that its
   * goal names, or `null` while there is none.
   */
  completed_at: isoDateTimeSchema.nullable(),
})

export type Objective = z.infer<typeof objectiveSchema>

/**
 * `GET /v1/objectives` body: every objective of the config, in the order of the file, which is the
 * order the shell suggests them in. An objective is done when it is done, whatever the order.
 */
export const objectivesResponseSchema = z.strictObject({
  objectives: z.array(objectiveSchema),
})

export type ObjectivesResponse = z.infer<typeof objectivesResponseSchema>

export const objectiveRoutes = {
  listObjectives: {
    method: 'GET',
    path: '/v1/objectives',
    summary: "List the objectives of the guided first session with the current player's progress.",
    responses: {
      200: objectivesResponseSchema,
      401: unauthorizedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
