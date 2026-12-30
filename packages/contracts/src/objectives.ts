import { z } from 'zod'
import { isoDateTimeSchema } from './common.js'
import { unauthorizedErrorSchema } from './errors.js'
import type { RouteContract } from './route.js'

const objectiveSchema = z.strictObject({
  id: z.string(),
  title: z.string(),
  /** How to do it in the web client. */
  hint: z.string(),
  /** The `kind` of its goal in `gameconfig/objectives.json`. A client ignores one it does not know. */
  goal_kind: z.string(),
  /** The building to build or to upgrade, or `null` for another goal or for any building. */
  building_id: z.string().nullable(),
  /** The blueprint to produce, or `null` for another kind of goal. */
  blueprint_id: z.string().nullable(),
  /** The earliest journal entry that the goal names, or `null`. */
  completed_at: isoDateTimeSchema.nullable(),
})

export type Objective = z.infer<typeof objectiveSchema>

/**
 * In the order of `gameconfig/objectives.json`. An objective is done when it is done, whatever the
 * order.
 */
export const objectivesResponseSchema = z.strictObject({
  objectives: z.array(objectiveSchema),
  /** What opens the contracts, for a player who has done the objectives. The last one opens them. */
  contract_steps: z.array(objectiveSchema),
})

export type ObjectivesResponse = z.infer<typeof objectivesResponseSchema>

export const objectiveRoutes = {
  listObjectives: {
    method: 'GET',
    path: '/v1/objectives',
    summary:
      "List the objectives of the guided first session and the steps to the contracts with the current player's progress.",
    responses: {
      200: objectivesResponseSchema,
      401: unauthorizedErrorSchema,
    },
  },
} as const satisfies Record<string, RouteContract>
