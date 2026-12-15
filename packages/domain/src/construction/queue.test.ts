import { describe, expect, it } from 'vitest'
import { CONSTRUCTION_QUEUE_SLOTS, constructionJobCount, isConstructionQueueFull } from './queue.js'

describe('construction queue', () => {
  it('has one slot per station (D4)', () => {
    expect(CONSTRUCTION_QUEUE_SLOTS).toBe(1)
  })

  it('counts constructing and upgrading buildings as jobs, and idle ones not', () => {
    expect(constructionJobCount([])).toBe(0)
    expect(constructionJobCount(['idle', 'idle'])).toBe(0)
    expect(constructionJobCount(['idle', 'constructing', 'upgrading'])).toBe(2)
  })

  it('is free while no building is constructing or upgrading', () => {
    expect(isConstructionQueueFull([])).toBe(false)
    expect(isConstructionQueueFull(['idle', 'idle', 'idle'])).toBe(false)
  })

  it('is full as soon as one building is constructing or upgrading', () => {
    expect(isConstructionQueueFull(['idle', 'constructing'])).toBe(true)
    expect(isConstructionQueueFull(['upgrading', 'idle'])).toBe(true)
  })

  it('reads any iterable, such as the values of a map', () => {
    const statuses = new Map([
      ['storage', 'idle'],
      ['refinery', 'upgrading'],
    ] as const)
    expect(isConstructionQueueFull(statuses.values())).toBe(true)
  })
})
