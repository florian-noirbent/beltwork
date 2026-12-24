import { stationFactors, type StationFactors } from './efficiency.js'
import { FULL_STATION_PERMILLE } from './factory.js'
import type { FloorBurn } from './floor-burn.js'
import type { FloorInventory } from './floor-inventory.js'
import type { FloorJob } from './floor-job.js'
import { buildingDissipationMhps, buildingHeatMhps } from './heat.js'
import { isBuiltLifeSupport } from './life-support.js'
import { buildingDrawW, buildingGenerationW, isBuildingActive } from './power.js'
import type { StationRules } from './rules.js'
import { stationRigsAway, type StationBuildingState, type StationState } from './state.js'

/** What one or more buildings draw, produce in heat and generate. */
interface Load {
  drawW: number
  heatMhps: number
  generationW: number
}

interface JobLoads {
  readonly job: FloorJob
  readonly idle: Readonly<Load>
  readonly active: Readonly<Load>
}

interface GeneratorLoads {
  /** The resources it consumes, by index. */
  readonly resources: readonly number[]
  readonly supplied: Readonly<Load>
  readonly dry: Readonly<Load>
}

/** The bits of a whole number that a `number` holds exactly. */
const MAX_STATE_BITS = 52

function addLoad(total: Load, load: Readonly<Load>): void {
  total.drawW += load.drawW
  total.heatMhps += load.heatMhps
  total.generationW += load.generationW
}

/**
 * The factors of `stationEfficiency` on a `FactoryFloor`. On the floor they depend only on which
 * jobs run a cycle and which resources are dry, so the load of every building in each of its states
 * is computed once, and a factor sums them instead of reading every building's rules at every start.
 */
export class FloorEfficiency {
  private readonly burn: FloorBurn
  private readonly floorPermille: number
  /** The loads of every building that no factory step changes. */
  private readonly fixed: Load = { drawW: 0, heatMhps: 0, generationW: 0 }
  private readonly dissipationMhps: number
  private readonly jobs: readonly JobLoads[]
  private readonly generators: GeneratorLoads[] = []
  /** Every resource that built life support consumes: it is dry while one of them is. */
  private readonly lifeSupportResources: readonly number[]
  /** Every resource that a generator or life support consumes. */
  private readonly vitalResources: readonly number[]
  private readonly fullWhileSupplied: boolean
  /** The factors of each combination of states met so far: a long run meets only a few. */
  private readonly known = new Map<number, StationFactors>()

  constructor(
    state: StationState,
    rules: StationRules,
    jobs: readonly FloorJob[],
    inventory: FloorInventory,
    burn: FloorBurn,
  ) {
    this.burn = burn
    this.floorPermille = rules.efficiencyFloorPermille
    const rigsAway = stationRigsAway(state)
    const loadOf = (building: StationBuildingState, active: boolean): Load => ({
      drawW: buildingDrawW(building, rules, active, rigsAway),
      heatMhps: buildingHeatMhps(building, rules, active),
      generationW: buildingGenerationW(building, rules, active),
    })
    const resourcesOf = (building: StationBuildingState): number[] =>
      (rules.consumption.get(building.buildingType) ?? []).map(({ resourceKey }) =>
        inventory.indexOf(resourceKey),
      )

    let dissipationMhps = 0
    const lifeSupport = new Set<number>()
    for (const building of state.buildings) {
      dissipationMhps += buildingDissipationMhps(building, rules)
      if (isBuiltLifeSupport(building, rules.lifeSupport)) {
        resourcesOf(building).forEach((resource) => lifeSupport.add(resource))
      }
      if (building.job !== null) {
        continue
      }
      if (
        building.level >= 1 &&
        rules.power.buildings.get(building.buildingType)?.role.kind === 'generator'
      ) {
        this.generators.push({
          resources: resourcesOf(building),
          supplied: loadOf(building, true),
          dry: loadOf(building, false),
        })
      } else {
        addLoad(this.fixed, loadOf(building, isBuildingActive(building, state, rules, rigsAway)))
      }
    }
    this.dissipationMhps = dissipationMhps
    this.jobs = jobs.map((job) => ({
      job,
      idle: loadOf(job.building, false),
      active: loadOf(job.building, true),
    }))
    this.lifeSupportResources = [...lifeSupport]
    this.vitalResources = [
      ...new Set([...lifeSupport, ...this.generators.flatMap(({ resources }) => resources)]),
    ]
    this.fullWhileSupplied = this.isFullAtWorst()
  }

  /**
   * Whether the station runs at full speed whichever jobs run, which needs no factor: it does at
   * the largest load of its jobs, and nothing that generates or supports life is dry.
   */
  isFullForAnyJobs(): boolean {
    return this.fullWhileSupplied && this.burn.areSupplied(this.vitalResources)
  }

  /** The factors with each job's building and each generator in its state. */
  factors(): StationFactors {
    const lifeSupportDry = !this.burn.areSupplied(this.lifeSupportResources)
    const states = this.states(lifeSupportDry)
    const known = states === null ? undefined : this.known.get(states)
    if (known !== undefined) {
      return known
    }
    const total = { ...this.fixed }
    for (const { job, idle, active } of this.jobs) {
      addLoad(total, job.status === 'running' ? active : idle)
    }
    for (const { resources, supplied, dry } of this.generators) {
      addLoad(total, this.burn.areSupplied(resources) ? supplied : dry)
    }
    const factors = this.factorsOf(total, lifeSupportDry)
    if (states !== null) {
      this.known.set(states, factors)
    }
    return factors
  }

  /** What `factors` depends on, one bit each, or `null` when it takes too many bits. */
  private states(lifeSupportDry: boolean): number | null {
    if (this.jobs.length + this.generators.length + 1 > MAX_STATE_BITS) {
      return null
    }
    let states = lifeSupportDry ? 1 : 0
    for (const { job } of this.jobs) {
      states = states * 2 + (job.status === 'running' ? 1 : 0)
    }
    for (const { resources } of this.generators) {
      states = states * 2 + (this.burn.areSupplied(resources) ? 1 : 0)
    }
    return states
  }

  private isFullAtWorst(): boolean {
    const worst = { ...this.fixed }
    for (const { idle, active } of this.jobs) {
      addLoad(worst, {
        drawW: Math.max(idle.drawW, active.drawW),
        heatMhps: Math.max(idle.heatMhps, active.heatMhps),
        generationW: Math.min(idle.generationW, active.generationW),
      })
    }
    for (const { supplied } of this.generators) {
      addLoad(worst, supplied)
    }
    return this.factorsOf(worst, false).stationPermille === FULL_STATION_PERMILLE
  }

  private factorsOf(load: Readonly<Load>, lifeSupportDry: boolean): StationFactors {
    return stationFactors(
      { generationW: load.generationW, demandW: load.drawW },
      { productionMhps: load.heatMhps, dissipationMhps: this.dissipationMhps },
      lifeSupportDry,
      this.floorPermille,
    )
  }
}
