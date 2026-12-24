import { describe, expect, it } from 'vitest'
import { diffByKey } from './diff-by-key.js'

describe('diffByKey', () => {
  const differs = (before: number, after: number) => before !== after

  it('splits deletes, updates and inserts, and leaves out what did not change', () => {
    const before = new Map([
      ['gone_b', 1],
      ['same', 2],
      ['moved', 3],
      ['gone_a', 4],
    ])
    const after = new Map([
      ['new_b', 5],
      ['moved', 6],
      ['same', 2],
      ['new_a', 7],
    ])

    expect(diffByKey(before, after, differs)).toEqual({
      deleted: ['gone_b', 'gone_a'],
      updated: [['moved', 6]],
      inserted: [
        ['new_b', 5],
        ['new_a', 7],
      ],
    })
  })

  it('compares a falsy value rather than inserting it again', () => {
    expect(diffByKey(new Map([['water', 0]]), new Map([['water', 0]]), differs)).toEqual({
      deleted: [],
      updated: [],
      inserted: [],
    })
  })
})
