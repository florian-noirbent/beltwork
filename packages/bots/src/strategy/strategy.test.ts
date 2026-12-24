import { loadGameCatalog } from '@beltwork/game-config/loader'
import { describe, expect, it } from 'vitest'
import { chatAnswerSchema } from '../prompts/chatPrompt.js'
import { CHAT_NOTE_PREFIX, withChatNote } from './memory.js'
import { parseStoredStrategy, parseStrategyAnswer } from './parse.js'
import { providerJsonSchema, strategyAnswerSchema } from './schema.js'

const catalog = await loadGameCatalog()

const answer = {
  plan: 'Grow.',
  build: [{ building: 'storage', level: 2 }],
  produce: [{ resource: 'metal_plates', units: 100 }],
  sell: [{ resource: 'metals', keep: 50 }],
  buy: [{ resource: 'station_parts', units: 4, max_price: 12_000 }],
  mine: ['metals'],
  deliver: ['rig_kits'],
  haul: true,
}

/** The strategy that an answer changes. */
const current = {
  plan: 'Before.',
  build: [{ building: 'radiators', level: 3 }],
  produce: [{ resource: 'wire_spools', units: 7 }],
  sell: [{ resource: 'water', keep: 9 }],
  buy: [{ resource: 'metals', units: 5, max_price: 0 }],
  mine: ['carbon_materials'],
  deliver: ['station_parts'],
  haul: true,
}

const parse = (value: unknown, maxChars = 100) =>
  parseStrategyAnswer(
    typeof value === 'string' ? value : JSON.stringify(value),
    catalog,
    maxChars,
    current,
  )

describe('parseStrategyAnswer', () => {
  it('reads a valid answer as it is', () => {
    expect(parse({ ...answer, memory: 'note' })).toEqual({ strategy: answer, memory: 'note' })
  })

  it('reads an answer in a code fence or between sentences', () => {
    const json = JSON.stringify(answer)
    expect(parse(`\`\`\`json\n${json}\n\`\`\``)?.strategy).toEqual(answer)
    expect(parse(`Here it is: ${json} Good luck!`)?.strategy).toEqual(answer)
  })

  it('drops every line with an unknown id, a resource its rule cannot use, or no number', () => {
    expect(
      parse({
        build: [
          { building: 'death_star', level: 1 },
          { building: 'storage' },
          'storage',
          null,
          { building: 'storage', level: 2 },
        ],
        mine: ['rig_kits', 'water', 7],
      })?.strategy,
    ).toMatchObject({ build: [{ building: 'storage', level: 2 }], mine: ['water'] })
  })

  it('keeps the current value of a field that is missing, null, of a wrong type or all wrong', () => {
    expect(
      parse({
        plan: 'New.',
        build: null,
        produce: [{ resource: 'metals', units: 5 }],
        sell: [{ resource: '__proto__', keep: 0 }],
        buy: 'nothing',
        deliver: ['water'],
        haul: 'yes',
      })?.strategy,
    ).toEqual({ ...current, plan: 'New.' })
  })

  it('empties a list that the answer empties, and reads a boolean written as text', () => {
    const strategy = parse({ sell: [], buy: [], haul: 'false' })?.strategy
    expect(strategy).toEqual({ ...current, sell: [], buy: [], haul: false })
  })

  it('reads an id written as a name', () => {
    const strategy = parse({
      sell: [{ resource: ' Metal Plates', keep: 1 }],
      mine: ['Carbon-Materials'],
    })
    expect(strategy?.strategy).toMatchObject({
      sell: [{ resource: 'metal_plates', keep: 1 }],
      mine: ['carbon_materials'],
    })
  })

  it('skips text in braces before the answer', () => {
    expect(parse('I use {building, level}. {"plan": "x"}')?.strategy.plan).toBe('x')
  })

  it('reads an answer with commas too many, and the complete fields of one that stops', () => {
    expect(parse('{"plan": "a, }", "mine": ["water",], }')?.strategy).toEqual({
      ...current,
      plan: 'a, }',
      mine: ['water'],
    })
    expect(
      parse(
        '{"plan": "say \\"hi\\"", "mine": ["water"], "build": [{"building": "storage", "level": 2}, {"bui',
      )?.strategy,
    ).toEqual({ ...current, plan: 'say "hi"', mine: ['water'] })
  })

  it('clamps numbers to what the game allows, and reads one written as text', () => {
    const maxLevel = catalog.buildingsById.get('storage')?.max_level
    const strategy = parse({
      build: [
        { building: 'storage', level: 99 },
        { building: 'radiators', level: -3 },
        { building: 'trade_dock', level: '2' },
      ],
      sell: [
        { resource: 'metals', keep: -5 },
        { resource: 'water', keep: 1e12 },
      ],
    })?.strategy
    expect(strategy?.build).toEqual([
      { building: 'storage', level: maxLevel },
      { building: 'radiators', level: 1 },
      { building: 'trade_dock', level: 2 },
    ])
    expect(strategy?.sell[0]?.keep).toBe(0)
    expect(strategy?.sell[1]?.keep).toBeGreaterThan(0)
    expect(strategy?.sell[1]?.keep).toBeLessThan(1e12)
  })

  it('keeps the first line of a repeated resource or level', () => {
    const strategy = parse({
      build: [...answer.build, ...answer.build],
      sell: [
        { resource: 'metals', keep: 1 },
        { resource: 'metals', keep: 2 },
      ],
    })?.strategy
    expect(strategy?.build).toHaveLength(1)
    expect(strategy?.sell).toEqual([{ resource: 'metals', keep: 1 }])
  })

  it('cuts the memory, and answers null for none so that the old one stays', () => {
    expect(parse({ ...answer, memory: 'x'.repeat(200) })?.memory).toHaveLength(100)
    expect(parse({ ...answer, memory: '  ' })?.memory).toBeNull()
    expect(parse(answer)?.memory).toBeNull()
  })

  it.each(['', 'no json', '{"build": [', '[]', '42', '{}', '{"answer": 1}', '{"build": null}'])(
    'answers null for %j',
    (text) => {
      expect(parse(text)).toBeNull()
    },
  )
})

it('answers null when nothing would be left to do', () => {
  const idle = { build: [], produce: [], sell: [], buy: [], mine: [], deliver: [], haul: false }
  expect(parse(idle)).toBeNull()
})

describe('parseStoredStrategy', () => {
  it('checks a stored strategy against the current config', () => {
    expect(parseStoredStrategy(answer, catalog)).toEqual(answer)
    expect(parseStoredStrategy({ mine: ['kryptonite'] }, catalog)).toBeNull()
    expect(parseStoredStrategy(null, catalog)).toBeNull()
    expect(parseStoredStrategy('text', catalog)).toBeNull()
  })
})

describe('providerJsonSchema', () => {
  /** Every schema object inside a JSON Schema. */
  function parts(schema: unknown): Record<string, unknown>[] {
    if (typeof schema !== 'object' || schema === null) {
      return []
    }
    const children = Object.values(schema).flatMap(parts)
    return Array.isArray(schema) ? children : [schema as Record<string, unknown>, ...children]
  }

  it.each([
    ['strategy', strategyAnswerSchema(catalog)],
    ['chat', chatAnswerSchema],
  ])('closes every object of the %s answer and requires all its fields', (_name, schema) => {
    const objects = parts(providerJsonSchema(schema)).filter(({ type }) => type === 'object')
    expect(objects.length).toBeGreaterThan(0)
    for (const object of objects) {
      expect(object.additionalProperties).toBe(false)
      expect(object.required).toEqual(Object.keys(object.properties as object))
    }
  })

  it('has no keyword that a provider refuses, and names the ids of the catalog', () => {
    const text = JSON.stringify(providerJsonSchema(strategyAnswerSchema(catalog)))
    expect(text).not.toMatch(/"(minimum|maximum|minLength|maxLength|minItems|pattern|\$schema)":/)
    expect(text).toContain('"life_support"')
    expect(text).toContain('"station_parts"')
  })
})

describe('withChatNote', () => {
  it('adds a marked line, with its line breaks taken out', () => {
    expect(withChatNote('plan', 'buy\n  water', 100)).toBe(`plan\n${CHAT_NOTE_PREFIX}buy water`)
    expect(withChatNote('', 'hi', 100)).toBe(`${CHAT_NOTE_PREFIX}hi`)
  })

  it('drops the oldest chat notes first, and never the plan', () => {
    const memory = withChatNote(withChatNote('plan', 'one', 100), 'two', 100)
    expect(withChatNote(memory, 'new', memory.length)).toBe(
      `plan\n${CHAT_NOTE_PREFIX}two\n${CHAT_NOTE_PREFIX}new`,
    )
    expect(withChatNote('a long plan', 'note', 12)).toBe('a long plan')
  })
})
