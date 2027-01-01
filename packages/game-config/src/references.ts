import type { GameConfig } from './files.js'
import type { GameConfigIssue } from './issues.js'
import { assetIdsUnique } from './rules/assets.js'
import {
  blueprintBuildingsExist,
  blueprintBuildingsScaleSpeed,
  blueprintResourcesExist,
} from './rules/blueprints.js'
import { botStrategiesExist } from './rules/bots.js'
import {
  buildingCostsHoldNoCredits,
  buildingLevelsReachable,
  buildingPrerequisitesAcyclic,
  buildingPrerequisitesExist,
  buildingResourcesExist,
  factoryLevelsWithinGate,
  statIncreaseCostsArePaid,
  statReferencesExist,
} from './rules/buildings.js'
import {
  contractBudgetsFillTargetBand,
  contractGateIsTradeDockLevel,
  contractIssuersExist,
  contractResourcesExist,
  contractSeedPricesInRange,
} from './rules/contracts.js'
import { helpCratesFit } from './rules/help.js'
import {
  startupBuildingPrerequisitesMet,
  startupBuildingsExist,
  startupResourcesExist,
} from './rules/new-station.js'
import {
  contractStepsEndAtContractGate,
  objectiveGoalsReachable,
  objectiveReferencesExist,
  objectivesFollowPrerequisites,
  objectivesStayBelowContractGate,
} from './rules/objectives.js'
import {
  buildingHeatKeysMatchRole,
  buildingPowerKeysMatchRole,
  generatorsConsumeAboveBaseline,
  launchBaselineCoversEssentialDemand,
} from './rules/power.js'
import { shopReferencesExist } from './rules/shop.js'
import { stationThrustersDefined } from './rules/thrusters.js'
import {
  freighterOutrunsCycler,
  tradeDockDefined,
  tradeDockScalesItsStats,
} from './rules/trade-dock.js'
import {
  asteroidCompositionResourcesExist,
  hubCommodityResourcesExist,
  hubDistanceLeavesRoom,
  hubPositionsInsideWorld,
  scanRangeGrows,
  stationScanGuaranteeFits,
  stationSpawnAreaHasRoom,
} from './rules/world.js'
import type { ReferenceRule } from './rules/shared.js'

/** Every reference rule, in the order they run. The rules live in `rules/`, by subject. */
export const REFERENCE_RULES: readonly ReferenceRule[] = [
  startupResourcesExist,
  startupBuildingsExist,
  startupBuildingPrerequisitesMet,
  asteroidCompositionResourcesExist,
  buildingResourcesExist,
  buildingPrerequisitesExist,
  buildingPrerequisitesAcyclic,
  buildingLevelsReachable,
  blueprintBuildingsExist,
  blueprintResourcesExist,
  statReferencesExist,
  blueprintBuildingsScaleSpeed,
  buildingPowerKeysMatchRole,
  buildingHeatKeysMatchRole,
  generatorsConsumeAboveBaseline,
  launchBaselineCoversEssentialDemand,
  factoryLevelsWithinGate,
  statIncreaseCostsArePaid,
  buildingCostsHoldNoCredits,
  tradeDockDefined,
  tradeDockScalesItsStats,
  stationThrustersDefined,
  scanRangeGrows,
  stationScanGuaranteeFits,
  hubCommodityResourcesExist,
  hubPositionsInsideWorld,
  hubDistanceLeavesRoom,
  stationSpawnAreaHasRoom,
  contractIssuersExist,
  contractResourcesExist,
  contractSeedPricesInRange,
  contractBudgetsFillTargetBand,
  contractGateIsTradeDockLevel,
  freighterOutrunsCycler,
  contractStepsEndAtContractGate,
  objectiveReferencesExist,
  objectiveGoalsReachable,
  objectivesFollowPrerequisites,
  objectivesStayBelowContractGate,
  shopReferencesExist,
  helpCratesFit,
  botStrategiesExist,
  assetIdsUnique,
]

/**
 * Runs reference rules on a schema-valid config.
 *
 * @param config Config whose files all passed their schema.
 * @param rules Rules to run. Defaults to {@link REFERENCE_RULES}.
 * @returns Every issue found by every rule.
 */
export function checkReferences(
  config: GameConfig,
  rules: readonly ReferenceRule[] = REFERENCE_RULES,
): GameConfigIssue[] {
  return rules.flatMap((rule) => rule.check(config))
}
