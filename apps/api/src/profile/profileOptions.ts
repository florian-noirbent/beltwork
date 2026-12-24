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

export const builtinProfileImageIds = Array.from(
  { length: 16 },
  (_, index) => `player_commander_${String(index + 1).padStart(2, '0')}`,
)

const builtinProfileImageIdSet = new Set(builtinProfileImageIds)

function pickOne<T>(values: readonly T[], random: () => number): T {
  const scaledIndex = Math.floor(random() * values.length)
  const index = Math.min(values.length - 1, Math.max(0, scaledIndex))
  return values[index] as T
}

export function buildGuestDisplayName(random: () => number = Math.random): string {
  const adjective = pickOne(guestAdjectives, random)
  const noun = pickOne(guestNouns, random)
  const suffix = String(1000 + Math.floor(random() * 9000))
  return `${adjective} ${noun} ${suffix}`
}

export function getRandomProfileImageId(random: () => number = Math.random): string {
  return pickOne(builtinProfileImageIds, random)
}

export function isBuiltinProfileImageId(value: string): boolean {
  return builtinProfileImageIdSet.has(value)
}
