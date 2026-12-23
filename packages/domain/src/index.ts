/**
 * Pure game rules of Beltwork. Nothing here reads a file, the network, the database, the clock or
 * a random source of its own: every input, including time and randomness, is a parameter. A rule
 * that needs randomness takes a source, or a seed for `seededRandom01`, which is a pure function of
 * it. ESLint enforces this (`beltwork/domain` in `eslint.config.mjs`).
 */
export { DOMAIN_ERROR_CODES, DomainError, isDomainError, type DomainErrorCode } from './errors.js'
export {
  addQuantities,
  consumeContinuously,
  isQuantity,
  MILLIONTHS_PER_UNIT,
  subtractQuantities,
  toQuantity,
  ZERO_QUANTITY,
  type ContinuousStock,
  type Quantity,
} from './quantity.js'
export { distanceUnits, portableDistanceUnits, type Point } from './geometry/point.js'
export {
  findNearestPoint,
  findNearestPointWithFallback,
  type FallbackNearestPointOptions,
  type NearestPointOptions,
} from './map/nearest-point.js'
export {
  findConstrainedPoint,
  findPointWithFallback,
  isFarEnoughFromPoints,
  randomIntInRange,
  type Disk,
  type DistanceRule,
  type FallbackPlacementOptions,
  type PlacementOptions,
  type Random01,
  type WorldBounds,
} from './map/placement.js'
export {
  asteroidSpawnRules,
  stationSpawnBounds,
  stationSpawnRules,
  type OccupiedMap,
  type SpawnDistances,
} from './map/spawn-rules.js'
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
  allowedFactoryLevel,
  buildingFactoryGate,
  type FactoryGateScaling,
} from './construction/factory-gate.js'
export {
  isPrerequisiteMet,
  parsePrerequisite,
  unmetPrerequisites,
  type BuildingLevels,
} from './construction/prerequisites.js'
export {
  CONSTRUCTION_QUEUE_SLOTS,
  BUILDING_STATUSES,
  constructionJobCount,
  isConstructionQueueFull,
  type BuildingStatus,
} from './construction/queue.js'
export {
  assertStationState,
  findBuiltStationBuilding,
  findStationBuilding,
  isTradeTripActive,
  replaceMiningOperation,
  stationBuildingLevels,
  stationBuildingStatus,
  stationRigsAway,
  withMiningOperation,
  type BuildingUpgrade,
  type ConsumptionRemainders,
  type StationBuildingState,
  type StationInventory,
  type StationState,
} from './station/state.js'
export {
  cycleOutput,
  FACTORY_BLOCKED_REASONS,
  factoryCycleDurationMs,
  factoryOutputPermille,
  FULL_STATION_PERMILLE,
  PERMILLE_PER_UNIT,
  removeUnrunnableFactoryJobs,
  type BlockedFactoryJob,
  type CompletedFactoryJob,
  type FactoryBlockedReason,
  type FactoryCycle,
  type FactoryJob,
  type FactoryJobStatus,
  type PendingFactoryJob,
  type RunningFactoryJob,
} from './station/factory.js'
export {
  startFactoryJob,
  stopFactoryJob,
  type FactoryJobCommandResult,
  type FactoryJobOrder,
  type FactoryJobStartRefusal,
  type FactoryJobStopRefusal,
} from './station/production.js'
export {
  stationRulesFromCatalog,
  type FactoryBlueprint,
  type FactoryBuildingRules,
  type RecipeLine,
  type StationRules,
  type StationRulesCatalog,
} from './station/rules.js'
export {
  buildingCapacityCm3,
  CUBIC_CENTIMETRES_PER_CUBIC_METRE,
  cubicMetresToWholeCm3,
  isStationOverCapacity,
  storageCapacityCm3,
  storageUseCm3,
  type StorageRules,
} from './station/storage.js'
export {
  buildStationBuilding,
  type BuildOrder,
  type BuildRefusal,
  type BuildResult,
  type BuildingConstruction,
} from './station/commands/build.js'
export {
  cancelStationConstruction,
  type CancelRefusal,
  type CancelResult,
} from './station/commands/cancel.js'
export { debitCost, refundCost, resourceShortfall } from './station/commands/cost.js'
export {
  discardGoods,
  type DiscardRefusal,
  type DiscardResult,
} from './station/commands/discard.js'
export {
  commitTradeTrip,
  tradeTripLegMs,
  tradeTripStationRefusal,
  type TradeTripCargoLine,
  type TradeTripCommitRefusal,
  type TradeTripCommitResult,
  type TradeTripOrder,
  type TradeTripRules,
  type TradeTripStationRefusal,
} from './station/commands/trade-trip.js'
export {
  commitDeliveryTrip,
  deliveryTripStationRefusal,
  type DeliveryCargoLine,
  type DeliveryTripCommitResult,
  type DeliveryTripOrder,
  type DeliveryTripRules,
  type DeliveryTripStationRefusal,
} from './station/commands/delivery-trip.js'
export { noFreeFreighterRefusal, type NoFreeFreighter } from './station/commands/freighter.js'
export {
  upgradeStationBuilding,
  type UpgradeRefusal,
  type UpgradeResult,
  type UpgradeRules,
} from './station/commands/upgrade.js'
export {
  buildingDrawW,
  buildingGenerationW,
  essentialDemandWithNewRigW,
  isBuildingActive,
  isLaunchUnderpowered,
  powerPermille,
  stationPowerBalance,
  wholeWatts,
  WATTS_PER_KILOWATT,
  type BuildingPowerRole,
  type BuildingPowerRules,
  type PowerBalance,
  type PowerRules,
} from './station/power.js'
export {
  buildingDissipationMhps,
  buildingHeatMhps,
  heatPermille,
  MILLI_HPS_PER_HPS,
  stationHeatBalance,
  wholeMilliHps,
  type BuildingActiveHeat,
  type BuildingHeatRules,
  type HeatBalance,
  type HeatRules,
} from './station/heat.js'
export {
  efficiencyFloorPermille,
  SLOWDOWN_REASONS,
  stationEfficiency,
  stationFactorPermille,
  stationSlowdownReason,
  type SlowdownReason,
  type StationEfficiency,
} from './station/efficiency.js'
export {
  BUILDING_LEVEL_EFFECT_KINDS,
  buildingLevelEffects,
  type BuildingLevelEffect,
  type BuildingLevelEffectKind,
} from './station/level-effects.js'
export { coveragePermille, PERMILLE } from './station/permille.js'
export {
  factoryLevelGate,
  isBuiltLifeSupport,
  isLifeSupportDry,
  type LifeSupportRules,
} from './station/life-support.js'
export {
  burnedResources,
  burnFor,
  burnRates,
  consumptionRateMillionthsPerMs,
  fuelMillionths,
  isBuildingSupplied,
  nextConsumptionChangeAt,
  type BurnedResource,
  type ConsumptionRate,
  type ConsumptionRules,
} from './station/water.js'
export { stationStatus, type StationStatus, type StorageStatus } from './station/status.js'
export type {
  BuildingConstructionCompletedEntry,
  BuildingUpgradeCompletedEntry,
  FactoryBatchFinishedEntry,
  FactoryBlockedEntry,
  DeliveryTripArrivedEntry,
  DeliveryTripReturnedEntry,
  ResourceDryEntry,
  StationConditionClearedEntry,
  StationJournalEntry,
  StationThrottledEntry,
  StorageOverCapacityEntry,
  TradeTripArrivedEntry,
  TradeTripReturnedEntry,
} from './station/journal.js'
export {
  STATION_CONDITION_HOLD_MS,
  STATION_CONDITION_KINDS,
  stationConditionKey,
  type StationCondition,
  type StationConditionKind,
  type StationConditionRecord,
  type StationConditionRecords,
} from './station/conditions.js'
export type { StationSimulation } from './station/term.js'
export { nextChangeAt } from './station/next-change.js'
export { nextWakeAt, STATION_WAKE_WINDOW_MS, wakeWindowEnd } from './station/wake.js'
export { runStartPass, simulateStation } from './station/simulate.js'
export { allocateResourceBreakdown } from './mining/cargo.js'
export { minedQuantityByElapsedMs, miningDurationMs, travelDurationMs } from './mining/durations.js'
export { miningHaulUnits } from './mining/haul.js'
export { miningOperationHomeAt, type MiningHomeAtInput } from './mining/home-at.js'
export {
  previewMiningTrip,
  type MiningTripPreview,
  type MiningTripPreviewInput,
} from './mining/trip-preview.js'
export {
  miningRateAtAsteroid,
  miningRateMultiplierForLevel,
  miningRateUnitsPerMin,
  type MiningRateFactors,
} from './mining/rate.js'
export { miningRigCapacityForLevel } from './mining/rig-capacity.js'
export { miningRigCargoForLevel } from './mining/rig-cargo.js'
export {
  assertMiningOperation,
  isMiningOperationActive,
  MINING_PHASES,
  MINING_RETURN_REASONS,
  miningPhaseEndsAt,
  type MiningOperation,
  type MiningPhase,
  type MiningReturnReason,
  type MiningRig,
} from './mining/operation.js'
export { endDueMiningPhases, type MiningPhaseEnds, type MiningRules } from './mining/phase-ends.js'
export {
  arriveAtAsteroid,
  completeMining,
  depletesAsteroid,
  launchMiningOperation,
  miningRecallRefusal,
  miningTravelMs,
  recallMiningOperation,
  returnHome,
  type AsteroidUnitsChange,
  type MiningLaunchInput,
  type MiningLaunchRefusal,
  type MiningLaunchResult,
  type MiningLaunchTarget,
  type MiningRecallInput,
  type MiningRecallRefusal,
  type MiningRecallResult,
  type MiningRoute,
  type MiningTransition,
} from './mining/transitions.js'
export type {
  MiningArrivalOutcome,
  MiningJournalEntry,
  MiningRigArrivedEntry,
  MiningRigReturnedEntry,
} from './mining/journal.js'
export {
  isInScanArea,
  levelOneScanRangeUnits,
  scannerRulesFromCatalog,
  scanRangeUnits,
  scanRefusal,
  stationScanArea,
  type ScanArea,
  type ScannerRules,
  type ScannerRulesCatalog,
  type ScanRefusal,
} from './scanner/range.js'
export { stationTier, type StationTierRule } from './station/tier.js'
export {
  assertHubCommodityParameters,
  assertHubStock,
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
  isDeliveryTrip,
  isDeliveryTripLine,
  quoteTrip,
  saleCommission,
  TRADE_TRIP_PHASES,
  tradeTripCargoHome,
  tradeTripCommitCredits,
  tradeTripNextChangeAt,
  tradeTripTransitCredits,
  type HubCommodityState,
  type HubState,
  type QuantityLimitBreach,
  type QuotedTradeLine,
  type DeliveryTrip,
  type DeliveryTripLine,
  type HubTradeTrip,
  type HubTradeTripLine,
  type TradeTrip,
  type TradeTripCommitCredits,
  type TradeTripLine,
  type TradeTripPhase,
  type TripQuote,
  type TripQuoteResult,
  type TripRefusal,
} from './hub/trip.js'
export {
  maxActiveFreighters,
  saleCommissionRate,
  stationTradeDockLevel,
  tradeDockLevelStats,
  tradeDockRulesFromCatalog,
  type Freighter,
  type TradeDockLevelStats,
  type TradeDockRules,
  type TradeDockRulesCatalog,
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
  selectWeightedTemplate,
  type AsteroidBeltTopUp,
  type AsteroidBeltTopUpInput,
  type AsteroidSpawnTemplate,
  type BeltAsteroid,
  type BeltStation,
  type GeneratedAsteroid,
  type StationScanGuaranteeRule,
} from './world/asteroid-generation.js'

export {
  ACCOUNT_KINDS,
  isPlayerAccountKind,
  isSystemAccountKind,
  PLAYER_ACCOUNT_KINDS,
  SYSTEM_ACCOUNT_KINDS,
  type AccountKind,
  type LedgerAccount,
  type PlayerAccountKind,
  type SystemAccountKind,
} from './ledger/accounts.js'
export {
  isAllowedMovement,
  LEDGER_ENTRY_KIND_RULES,
  LEDGER_ENTRY_KINDS,
  LEDGER_ENTRY_TAGS,
  ledgerEntryTag,
  moneySupplyChange,
  type LedgerEntryKind,
  type LedgerEntryKindRule,
  type LedgerEntryKindRules,
  type LedgerEntryTag,
} from './ledger/entry-kinds.js'
export {
  accountBalanceChanges,
  ledgerPostings,
  type AccountBalanceChange,
  type LedgerMovement,
  type LedgerPosting,
} from './ledger/transaction.js'
export { WEEK_MS, weekOf, type ContractWeek } from './contract/week.js'
export {
  CYCLER_DIRECTIONS,
  closestApproach,
  cyclerPath,
  cyclerPathFromRandom,
  cyclerPosition,
  cyclerVelocity,
  lastDeliveryInstant,
  meetCycler,
  type CyclerDirection,
  type CyclerMeeting,
  type CyclerMeetingResult,
  type CyclerOutOfReach,
  type CyclerPath,
  type DrawnCyclerPath,
} from './contract/cycler.js'
export {
  activePlayerDays,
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
  type DeliveryFreighter,
  type DeliveryTripQuote,
  type DeliveryTripQuoteResult,
  type DeliveryTripRefusal,
  type DeliveryWeek,
  type DemandLimitBreach,
  type QuotedDeliveryLine,
} from './contract/delivery.js'
export {
  rankContributions,
  type ContractContribution,
  type RankedContribution,
} from './contract/leaderboard.js'
export {
  netWorthCalculator,
  paidBuildingLevel,
  rankNetWorths,
  stationNetWorthHoldings,
  type NetWorth,
  type NetWorthBuilding,
  type NetWorthHoldings,
  type NetWorthStanding,
  type NetWorthValuation,
  type RankedNetWorth,
} from './net-worth/net-worth.js'
