import { useSyncExternalStore } from 'react'
import type { GameMoment } from './gameMoments'

/** What the player earned, for a card over the page (`RewardCards`). */
export type RewardCard = {
  title: string
  text: string
  /** A quieter last line, such as what comes next. */
  detail: string | null
  /** Shown as a ring that fills up. */
  progress: { done: number; total: number } | null
  /** Announced when the card shows, which may be later. */
  moment: GameMoment
}

type WaitingCard = RewardCard & { id: number }

let cards: readonly WaitingCard[] = []
let nextId = 1
const listeners = new Set<() => void>()

function change(next: readonly WaitingCard[]) {
  cards = next
  listeners.forEach((listener) => listener())
}

/** Cards show one at a time, in the order they came. */
export function showRewardCard(card: RewardCard): void {
  change([...cards, { ...card, id: nextId }])
  nextId += 1
}

export function dismissRewardCard(id: number): void {
  change(cards.filter((card) => card.id !== id))
}

export function clearRewardCards(): void {
  change([])
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useNextRewardCard(): WaitingCard | null {
  return useSyncExternalStore(subscribe, () => cards[0] ?? null)
}
