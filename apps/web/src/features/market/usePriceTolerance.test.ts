import { act, renderHook } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  clampTolerancePermille,
  PRICE_TOLERANCE_STORAGE_KEY,
  usePriceTolerance,
} from './usePriceTolerance'

afterEach(() => window.localStorage.clear())

describe('usePriceTolerance', () => {
  it('is the default until the player changes it, and then keeps the choice', () => {
    const first = renderHook(() => usePriceTolerance(10))
    expect(first.result.current[0]).toBe(10)

    act(() => first.result.current[1](25))
    expect(first.result.current[0]).toBe(25)
    first.unmount()

    expect(renderHook(() => usePriceTolerance(10)).result.current[0]).toBe(25)
  })

  it('ignores a stored value that is not a number', () => {
    window.localStorage.setItem(PRICE_TOLERANCE_STORAGE_KEY, 'much')
    expect(renderHook(() => usePriceTolerance(10)).result.current[0]).toBe(10)
  })

  it('works for the visit when the browser blocks its storage', () => {
    const blocked = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(blocked)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(blocked)
    const { result } = renderHook(() => usePriceTolerance(10))

    act(() => result.current[1](0))
    expect(result.current[0]).toBe(0)
  })
})

describe('clampTolerancePermille', () => {
  it('keeps a whole number of thousandths in [0, 1000)', () => {
    expect(clampTolerancePermille(12.4)).toBe(12)
    expect(clampTolerancePermille(-5)).toBe(0)
    expect(clampTolerancePermille(1_500)).toBe(999)
    expect(clampTolerancePermille(Number.NaN)).toBe(0)
  })
})
