import { describe, expect, it } from 'vitest'
import { z } from 'zod'
import { parseFromApi } from './parseFromApi'

const schema = z.strictObject({
  id: z.string(),
  trips: z.array(
    z.discriminatedUnion('kind', [
      z.strictObject({ kind: z.literal('hub'), hub: z.string() }),
      z.strictObject({ kind: z.literal('cycler') }),
    ]),
  ),
})

describe('parseFromApi', () => {
  it('drops the fields the schema does not know, at any depth, and leaves the value as it was', () => {
    const value = {
      id: 'a',
      added: 1,
      trips: [{ kind: 'cycler' }, { kind: 'hub', hub: 'mars', added: 2, other: 3 }],
    }
    const original = structuredClone(value)

    expect(parseFromApi(schema, value)).toEqual({
      success: true,
      data: { id: 'a', trips: [{ kind: 'cycler' }, { kind: 'hub', hub: 'mars' }] },
    })
    expect(value).toEqual(original)
  })

  it('refuses a value that also breaks the schema another way', () => {
    const result = parseFromApi(schema, { id: 1, added: 1, trips: [] })

    expect(result.success).toBe(false)
    expect(result.error?.issues.map((issue) => issue.path)).toContainEqual(['id'])
  })
})
