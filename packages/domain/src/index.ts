/**
 * Pure game rules of Beltwork. Nothing here reads a file, the network, the database, the clock or a
 * random source of its own: every input is a parameter. ESLint enforces this (`beltwork/domain`).
 */
export { DOMAIN_ERROR_CODES, DomainError, isDomainError, type DomainErrorCode } from './errors.js'
export { toQuantity, type Quantity } from './quantity.js'
export { distanceUnits, portableDistanceUnits, type Point } from './geometry/point.js'
export { findNearestPointWithFallback } from './map/nearest-point.js'
export {
  findPointWithFallback,
  isFarEnoughFromPoints,
  type DistanceRule,
  type Random01,
  type WorldBounds,
} from './map/placement.js'
export {
  stationArrivalAt,
  stationKeptPlaces,
  stationParkingSpot,
  stationPositionAt,
  type DriftingStation,
  type StationCourse,
} from './map/station-course.js'
export {
  dailyPeriod,
  drawDailyGift,
  type DailyGift,
  type DailyGiftRules,
} from './gift/daily-gift.js'
export {
  drawHelpCrates,
  helpReputation,
  helpRequestExpiresAt,
  type HelpCrate,
  type HelpCrateLine,
  type HelpRules,
} from './help/crates.js'
export { stationSpawnBounds, stationSpawnRules, type SpawnDistances } from './map/spawn-rules.js'
export { evaluateStat, findLevelScaling } from './buildings/level-scaling.js'
export { constructionBlockers } from './construction/blockers.js'
export {
  constructionCost,
  constructionDurationMs,
  type ConstructionCurve,
  type ResourceQuantities,
} from './construction/level-cost.js'
export { allowedFactoryLevel } from './construction/factory-gate.js'
export {
  parsePrerequisite,
  unmetLevelPrerequisites,
  unmetPrerequisites,
  type BuildingLevels,
} from './construction/prerequisites.js'
export {
  BUILDING_STATUSES,
  isConstructionQueueFull,
  type BuildingStatus,
} from './construction/queue.js'
export {
  assertStationState,
  findBuiltStationBuilding,
  findStationBuilding,
  isConstructionRunning,
  isTradeTripActive,
  replaceMiningOperation,
  stationBuildingLevels,
  stationBuildingStatus,
  hasRigAtAsteroid,
  stationRigsAway,
  withMiningOperation,
  type ConsumptionRemainders,
  type IncomingCrate,
  type StationBuildingState,
  type StationState,
} from './station/state.js'
export {
  FACTORY_BLOCKED_REASONS,
  factoryCycleDurationMs,
  removeUnrunnableFactoryJobs,
  type FactoryBlockedReason,
  type FactoryJob,
  type FactoryJobStatus,
} from './station/factory.js'
export {
  startFactoryJob,
  stopFactoryJob,
  type FactoryJobOrder,
  type FactoryJobStartRefusal,
  type FactoryJobStopRefusal,
} from './station/production.js'
export {
  stationRulesFromCatalog,
  type FactoryBlueprint,
  type StationRules,
} from './station/rules.js'
export {
  buildingCapacityCm3,
  isStationOverCapacity,
  storageCapacityCm3,
  storageUseCm3,
  type StorageRules,
} from './station/storage.js'
export type { WaitingBuild } from './construction/waiting-build.js'
export type { LockedAsteroid, WaitingTrip } from './mining/waiting-trip.js'
export { plannedBuildingLevels } from './station/construction-queue.js'
export {
  cancelRunningConstruction,
  cancelWaitingConstruction,
  orderBuild,
  orderUpgrade,
} from './station/commands/order-construction.js'
export {
  cancelWaitingTrip,
  moveAsteroidUnits,
  orderMiningTrip,
  waitingTripLimit,
} from './station/commands/mining-trip.js'
export { waitingTripAsteroidIds } from './station/terms/waiting-trips.js'
export { arrivalAsteroidIds } from './station/terms/mining-phase-end.js'
export {
  miningDocksCapacity,
  type MiningDocksCapacity,
  type MiningDocksRules,
} from './mining/docks.js'
export {
  buildStationBuilding,
  type BuildOrder,
  type BuildingConstruction,
} from './station/commands/build.js'
export { cancelStationConstruction } from './station/commands/cancel.js'
export { discardGoods, type DiscardRefusal } from './station/commands/discard.js'
export { moveStationBuilding } from './station/commands/move.js'
export { receiveGoods } from './station/commands/receive.js'
export {
  commitTradeTrip,
  tradeTripLegMs,
  tradeTripStationRefusal,
  type TradeTripCommitRefusal,
  type TradeTripRules,
} from './station/commands/trade-trip.js'
export {
  commitDeliveryTrip,
  deliveryTripStationRefusal,
  type DeliveryCargoLine,
  type DeliveryTripRules,
  type DeliveryTripStationRefusal,
} from './station/commands/delivery-trip.js'
export { commitHelpTrip, type HelpTripRefusal } from './station/commands/help-trip.js'
export { isVip } from './station/vip.js'
export { launchedCraft, stationBuildSpeed, type VipRules } from './station/vip-speed.js'
export { upgradeStationBuilding } from './station/commands/upgrade.js'
export {
  essentialDemandWithNewRigW,
  isLaunchUnderpowered,
  powerPermille,
  stationPowerBalance,
} from './station/power.js'
export { heatPermille, stationHeatBalance } from './station/heat.js'
export {
  SLOWDOWN_REASONS,
  stationEfficiency,
  stationSlowdownReason,
  type SlowdownReason,
  type StationEfficiency,
} from './station/efficiency.js'
export { BUILDING_LEVEL_EFFECT_KINDS, buildingLevelEffects } from './station/level-effects.js'
export { factoryLevelGate } from './station/life-support.js'
export { burnedResources, burnRates } from './station/water.js'
export { driftAbility, type DriftAbility } from './station/drift.js'
export {
  courseEnd,
  parkingArea,
  setStationCourse,
  type ParkingArea,
  type ParkingDistances,
} from './station/commands/set-course.js'
export { stationStatus, type StationStatus } from './station/status.js'
export type {
  FactoryBatchFinishedEntry,
  FactoryFirstCycleFinishedEntry,
  FactoryBlockedEntry,
  ResourceDryEntry,
  StationConditionClearedEntry,
  StationJournalEntry,
  StationThrottledEntry,
  StorageOverCapacityEntry,
} from './station/journal.js'
export {
  STATION_CONDITION_HOLD_MS,
  STATION_CONDITION_KINDS,
  stationConditionKey,
  type StationCondition,
  type StationConditionKind,
  type StationConditionRecord,
} from './station/conditions.js'
export { nextChangeAt } from './station/next-change.js'
export { nextWakeAt } from './station/wake.js'
export { runStartPass, simulateStation } from './station/simulate.js'
export { allocateResourceBreakdown } from './mining/cargo.js'
export { travelDurationMs } from './mining/durations.js'
export { asteroidOccupiedUntil, type AsteroidVisit } from './mining/occupancy.js'
export { miningOperationHomeAt } from './mining/home-at.js'
export { previewMiningTrip, type MiningTripPreview } from './mining/trip-preview.js'
export {
  miningRateAtAsteroid,
  miningRateMultiplierForLevel,
  miningRateUnitsPerMin,
} from './mining/rate.js'
export { miningRigCapacityForLevel } from './mining/rig-capacity.js'
export { miningRigCargoForLevel } from './mining/rig-cargo.js'
export {
  assertMiningOperation,
  isMiningOperationActive,
  type MiningOperation,
  type MiningPhase,
  type MiningReturnReason,
  type MiningRig,
} from './mining/operation.js'
export {
  launchMiningOperation,
  recallMiningOperation,
  type AsteroidUnitsChange,
  type MiningLaunchRefusal,
  type MiningLaunchResult,
  type MiningLaunchTarget,
  type MiningTransition,
} from './mining/transitions.js'
export type { MiningArrivalOutcome, MiningJournalEntry } from './mining/journal.js'
export {
  isInScanArea,
  levelOneScanRangeUnits,
  scannerRulesFromCatalog,
  scanRangeUnits,
  scanRefusal,
  stationScanArea,
  type ScanArea,
  type ScannerRules,
} from './scanner/range.js'
export { stationTier } from './station/tier.js'
export {
  assertHubCommodityParameters,
  hubBuysCommodity,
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
  spotPrice,
  tradableQuantities,
  valueErrorBound,
} from './hub/pricing.js'
export {
  isDeliveryTrip,
  isDeliveryTripLine,
  isHelpTrip,
  quoteTrip,
  TRADE_TRIP_PHASES,
  tradeTripCommitCredits,
  tradeTripTransitCredits,
  type HubState,
  type QuotedTradeLine,
  type DeliveryTrip,
  type DeliveryTripLine,
  type HelpTrip,
  type HelpTripLine,
  type HubTradeTrip,
  type HubTradeTripLine,
  type TradeTrip,
  type TradeTripPhase,
  type TripQuote,
  type TripRefusal,
} from './hub/trip.js'
export {
  maxActiveFreighters,
  saleCommissionRate,
  stationTradeDockLevel,
  tradeDockLevelStats,
  tradeDockRulesFromCatalog,
  type Freighter,
  type TradeDockRules,
} from './hub/trade-dock.js'
export {
  isDeliveryLine,
  TRIP_LINE_SIDES,
  type DeliveryLine,
  type TradeLine,
  type TradeSide,
  type TripLine,
  type TripLineSide,
} from './trip/lines.js'
export { seededRandom01 } from './random/seeded.js'
export {
  planAsteroidBeltTopUp,
  type StationScanGuaranteeRule,
} from './world/asteroid-generation.js'

export {
  ACCOUNT_KINDS,
  isPlayerAccountKind,
  PLAYER_ACCOUNT_KINDS,
  type AccountKind,
  type LedgerAccount,
  type PlayerAccountKind,
} from './ledger/accounts.js'
export {
  isAllowedMovement,
  LEDGER_ENTRY_KINDS,
  LEDGER_ENTRY_TAGS,
  ledgerEntryTag,
  moneySupplyChange,
  type LedgerEntryKind,
} from './ledger/entry-kinds.js'
export {
  accountBalanceChanges,
  ledgerPostings,
  type LedgerMovement,
  type LedgerPosting,
} from './ledger/transaction.js'
export { templateOfWeek, WEEK_MS, weekOf, type ContractWeek } from './contract/week.js'
export {
  CYCLER_DIRECTIONS,
  closestApproach,
  cyclerPath,
  cyclerPathFromRandom,
  cyclerPosition,
  cyclerVelocity,
  lastDeliveryInstant,
  meetCycler,
  type CyclerMeeting,
  type CyclerPath,
  type DrawnCyclerPath,
} from './contract/cycler.js'
export {
  contractBudget,
  contractDemand,
  contractPriceRange,
  nextReward,
  sizeContract,
  targetFillMs,
  type ContractControllerParameters,
  type ContractPriceRange,
  type ContractTerms,
  type PredecessorContract,
} from './contract/controller.js'
export {
  deliveryAllowed,
  quoteDeliveryTrip,
  type ContractState,
  type DeliveryTripQuote,
  type DeliveryTripRefusal,
  type DeliveryWeek,
} from './contract/delivery.js'
export { rankContributions } from './contract/leaderboard.js'
export {
  reputationBonus,
  reputationBonusPlaces,
  type ReputationBonusRules,
} from './contract/reputation.js'
export {
  netWorthCalculator,
  rankScores,
  stationNetWorthHoldings,
  type NetWorth,
  type NetWorthHoldings,
  type NetWorthValuation,
} from './net-worth/net-worth.js'
export { driftAt, driftOnLine, type DriftSpeedRange, type DriftVelocity } from './map/drift.js'
