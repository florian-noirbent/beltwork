/**
 * Pure game rules of Beltwork. Nothing here reads a file, the network, the database, the clock or
 * a random source of its own: every input, including time and randomness, is a parameter. ESLint
 * enforces this (`beltwork/domain` in `eslint.config.mjs`).
 */
export { DOMAIN_ERROR_CODES, DomainError, isDomainError, type DomainErrorCode } from './errors.js'
export { distanceUnits, type Point } from './geometry/point.js'
export {
  findConstrainedPoint,
  findPointWithFallback,
  isFarEnoughFromPoints,
  randomIntInRange,
  type DistanceRule,
  type PlacementOptions,
  type Random01,
  type WorldBounds,
} from './map/placement.js'
export { evaluateStat, findLevelScaling } from './buildings/level-scaling.js'
export {
  constructionBlockers,
  type ConstructionBlocker,
  type ConstructionGate,
  type ConstructionSite,
} from './construction/blockers.js'
export {
  constructionCost,
  constructionDurationMs,
  type ConstructionCurve,
  type ResourceQuantities,
} from './construction/level-cost.js'
export {
  isPrerequisiteMet,
  parsePrerequisite,
  unmetPrerequisites,
  type BuildingLevels,
} from './construction/prerequisites.js'
export {
  CONSTRUCTION_QUEUE_SLOTS,
  constructionJobCount,
  isConstructionQueueFull,
  type BuildingStatus,
} from './construction/queue.js'
export { allocateResourceBreakdown } from './mining/cargo.js'
export { minedQuantityByElapsedMs, miningDurationMs, travelDurationMs } from './mining/durations.js'
export { miningRigCapacityForLevel } from './mining/rig-capacity.js'
export {
  assertHubCommodityParameters,
  assertHubStock,
  type HubCommodityParameters,
} from './hub/parameters.js'
export {
  askPrice,
  bidPrice,
  curveValue,
  priceRange,
  purchaseValue,
  quotePurchase,
  quoteSale,
  saleValue,
  spotPrice,
  tradableQuantities,
  valueErrorBound,
  type LineQuote,
  type LineQuoteResult,
  type PriceRange,
  type StockLimitRefusal,
  type TradableQuantities,
} from './hub/pricing.js'
export {
  quoteTrip,
  saleCommission,
  type HubCommodityState,
  type HubState,
  type QuotedTradeLine,
  type StockLimitBreach,
  type TradeLine,
  type TradeSide,
  type TripQuote,
  type TripQuoteResult,
  type TripRefusal,
} from './hub/trip.js'
