const guestAdjectives = [
  'Calm',
  'Quiet',
  'Steady',
  'Bright',
  'Stellar',
  'Bold',
  'Keen',
  'Drifting',
  'Patient',
  'Clever',
] as const

const guestNouns = [
  'Prospector',
  'Navigator',
  'Tinkerer',
  'Surveyor',
  'Dockhand',
  'Miner',
  'Operator',
  'Wayfarer',
  'Mechanist',
  'Warden',
] as const

export const builtinCommanderIconIds = Array.from(
  { length: 16 },
  (_, index) => `player_commander_${String(index + 1).padStart(2, '0')}`,
)

export const commanderIconFallbackId = builtinCommanderIconIds[0]
export const commanderIconFallbackPath = `/assets/icons/players/${commanderIconFallbackId}.png`

const builtinCommanderIconIdSet = new Set(builtinCommanderIconIds)

function pickOne<T>(values: readonly T[], random: () => number): T {
  const scaledIndex = Math.floor(random() * values.length)
  const index = Math.min(values.length - 1, Math.max(0, scaledIndex))
  return values[index] as T
}

export function buildRandomGuestIdentity(random: () => number = Math.random): {
  displayName: string
  selectedProfileImageId: string
} {
  const adjective = pickOne(guestAdjectives, random)
  const noun = pickOne(guestNouns, random)
  const suffix = String(1000 + Math.floor(random() * 9000))

  return {
    displayName: `${adjective} ${noun} ${suffix}`,
    selectedProfileImageId: pickOne(builtinCommanderIconIds, random),
  }
}

export function normalizeCommanderIconId(iconId: string): string {
  return builtinCommanderIconIdSet.has(iconId) ? iconId : commanderIconFallbackId
}

export function getCommanderIconPath(iconId: string): string {
  return `/assets/icons/players/${normalizeCommanderIconId(iconId)}.png`
}
