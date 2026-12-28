import { useState } from 'react'

/** The browser keeps the player's choice under this key, in thousandths. */
export const PRICE_TOLERANCE_STORAGE_KEY = 'beltwork.market.price-tolerance-permille'

/** To a whole number in `[0, 1000)`. */
export function clampTolerancePermille(permille: number): number {
  if (!Number.isFinite(permille)) {
    return 0
  }
  return Math.min(999, Math.max(0, Math.round(permille)))
}

/** `null` without a choice, or when the browser blocks its storage. */
function readStoredTolerance(): number | null {
  try {
    const stored = window.localStorage.getItem(PRICE_TOLERANCE_STORAGE_KEY)
    return stored === null || !Number.isFinite(Number(stored))
      ? null
      : clampTolerancePermille(Number(stored))
  } catch {
    return null
  }
}

/**
 * The price tolerance of every trade, a setting of the market that the browser keeps. It is the
 * default of the game config until the player changes it.
 */
export function usePriceTolerance(
  defaultPermille: number,
): [tolerancePermille: number, setTolerancePermille: (permille: number) => void] {
  const [chosen, setChosen] = useState(readStoredTolerance)

  function choose(permille: number) {
    const next = clampTolerancePermille(permille)
    setChosen(next)
    try {
      window.localStorage.setItem(PRICE_TOLERANCE_STORAGE_KEY, String(next))
    } catch {
      // The choice then lasts until the page is left.
    }
  }

  return [chosen ?? defaultPermille, choose]
}
