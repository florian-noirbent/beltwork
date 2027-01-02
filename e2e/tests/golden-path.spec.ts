import { expect, test } from '@playwright/test'
import { recordContentSecurityPolicyViolations } from '../support/contentSecurityPolicy'
import { GameApi, type ClockStepping } from '../support/gameApi'
import { MapScreen } from '../support/mapScreen'
import {
  assignFreeSlots,
  blueprintOf,
  constructionCost,
  cycleInputs,
  holds,
  hubBuying,
  isBuilt,
  largestSurplus,
  nameOf,
  nearestAsteroidInScanRange,
  totalOf,
  unitsHeld,
  type ResourceLines,
} from '../support/snapshots'
import { StationScreen } from '../support/stationScreen'

/** As the page writes it in English. */
const formatCredits = (credits: number) => `${credits.toLocaleString('en-US')} cr`

/** Ids in `gameconfig/buildings.json`. */
const LIFE_SUPPORT = 'life_support'
const RADIATORS = 'radiators'
const REFINERY = 'refinery'
const TRADE_DOCK = 'trade_dock'

/** From `gameconfig/blueprints.json`. */
const METAL_PLATES_BLUEPRINT = 'refine_metal_plates'

/** All of `gameconfig/objectives.json` but the two upgrades. */
const GOLDEN_PATH_OBJECTIVES = [
  'send_rig',
  'build_life_support',
  'build_radiators',
  'build_refinery',
  'refine_plates',
  'build_trade_dock',
  'first_sale',
]

/** Clock steps for a construction or a factory cycle: a few minutes each. */
const MINUTES: ClockStepping = { stepSeconds: 60, maxSteps: 30 }
/** Clock steps for a rig's round trip or a freighter's leg: up to an hour. */
const HOUR: ClockStepping = { stepSeconds: 120, maxSteps: 30 }

/** Rig trips the test allows before it decides the belt cannot pay for the first buildings. */
const MAX_RIG_TRIPS = 12

/**
 * A new player starts, mines, refines, sends a freighter to a hub and sees the credits. It plays
 * through the web app, with the API clock moved forward instead of waiting. The objectives on the
 * way must show as done, and the Content-Security-Policy of the build must refuse nothing.
 */
test('a new player mines, refines, sells at a hub and sees the credits', async ({ page }) => {
  const api = new GameApi(page.request)
  const stationScreen = new StationScreen(page)
  const mapScreen = new MapScreen(page)
  const policyViolations = recordContentSecurityPolicyViolations(page)

  await test.step('start as a guest', async () => {
    await page.goto('/')
    // The build's policy (apps/web/build/contentSecurityPolicy.ts) applies to every page.
    await expect(page.locator('meta[http-equiv="Content-Security-Policy"]')).toHaveAttribute(
      'content',
      /^default-src 'self'; /,
    )
    await page.getByRole('button', { name: 'Start now' }).first().click()
    await expect(page).toHaveURL(/\/station$/)
  })

  const catalog = await api.catalog()
  const station = await api.station()
  const slots = assignFreeSlots(station, [LIFE_SUPPORT, RADIATORS, REFINERY, TRADE_DOCK])

  /** A few trips empty an asteroid, which then leaves the map, so each trip looks for one again. */
  async function sendRig(): Promise<void> {
    const map = await api.map()
    const asteroid = nearestAsteroidInScanRange(map, station)
    const panel = await mapScreen.selectAsteroid(asteroid, station, map.world_bounds, map.scan_area)
    if (!asteroid.is_scanned) {
      await panel.getByRole('button', { name: 'Scan', exact: true }).click()
      await expect(panel.getByText('Scan completed')).toBeVisible()
    }
    await panel.getByRole('button', { name: 'Deploy mining rig' }).click()
    await expect(panel.getByText('Mining rig deployed')).toBeVisible()
  }

  async function mineOnce(): Promise<void> {
    await sendRig()
    await api.advanceClockUntil(
      'the rig is home',
      async () => (await api.station()).active_mining_operations.length === 0,
      HOUR,
    )
  }

  /**
   * The composition of the asteroids is random: one rich in ice fills the storage with water, and
   * over its capacity no rig launches and no factory runs.
   */
  async function makeRoom(needed: ResourceLines): Promise<void> {
    let current = await api.station()
    while (current.status.storage.over_capacity) {
      const { resourceId, units } = largestSurplus(current, needed)
      await stationScreen.open()
      await stationScreen.discard(nameOf(catalog, resourceId), Math.ceil(units / 2))
      current = await api.station()
    }
  }

  await test.step('scan the nearest asteroid and send a rig from the map', sendRig)

  await test.step('build life support and the radiators while the rig flies', async () => {
    await stationScreen.open()
    await stationScreen.build(slots[LIFE_SUPPORT], nameOf(catalog, LIFE_SUPPORT))
    await api.advanceClockUntil(
      'life support is built',
      async () => isBuilt(await api.station(), LIFE_SUPPORT),
      MINUTES,
    )

    await stationScreen.open()
    await stationScreen.build(slots[RADIATORS], nameOf(catalog, RADIATORS))
    await api.advanceClockUntil(
      'the radiators are built and the rig is home',
      async () => {
        const current = await api.station()
        return isBuilt(current, RADIATORS) && current.active_mining_operations.length === 0
      },
      HOUR,
    )
  })

  await test.step('mine until the station can pay for the refinery, the dock and one cycle', async () => {
    const current = await api.station()
    const needed = totalOf(
      constructionCost(current, REFINERY),
      constructionCost(current, TRADE_DOCK),
      cycleInputs(catalog, METAL_PLATES_BLUEPRINT),
    )
    for (let trip = 1; !holds(await api.station(), needed); trip += 1) {
      if (trip > MAX_RIG_TRIPS) {
        throw new Error(`the station still lacks ${JSON.stringify(needed)}`)
      }
      await makeRoom(needed)
      await mineOnce()
    }
  })

  await test.step('build the refinery and the Trade Dock', async () => {
    await stationScreen.open()
    await stationScreen.build(slots[REFINERY], nameOf(catalog, REFINERY))
    await api.advanceClockUntil(
      'the refinery is built',
      async () => isBuilt(await api.station(), REFINERY),
      MINUTES,
    )
    // The refinery unlocks the daily gift, which the game introduces once.
    await page.goto('/journal')
    const gift = page.getByRole('dialog', { name: 'Daily gift unlocked' })
    await gift.getByRole('button', { name: 'Open the gift' }).click()
    await expect(gift.getByText('You received:')).toBeVisible()
    await gift.getByRole('button', { name: 'Continue' }).click()

    await stationScreen.open()
    await stationScreen.build(slots[TRADE_DOCK], nameOf(catalog, TRADE_DOCK))
    await api.advanceClockUntil(
      'the Trade Dock is built',
      async () => isBuilt(await api.station(), TRADE_DOCK),
      MINUTES,
    )
  })

  const blueprint = blueprintOf(catalog, METAL_PLATES_BLUEPRINT)
  const [plates] = blueprint.outputs
  if (plates === undefined) {
    throw new Error(`${METAL_PLATES_BLUEPRINT} has no output`)
  }
  const platesName = nameOf(catalog, plates.resource_id)

  await test.step('refine one batch of metal plates', async () => {
    await makeRoom(cycleInputs(catalog, METAL_PLATES_BLUEPRINT))
    await stationScreen.open()
    await stationScreen.selectSlot(slots[REFINERY], `${nameOf(catalog, REFINERY)} (L1)`)
    const scene = stationScreen.scene
    await scene.getByRole('radio', { name: blueprint.name }).check()
    await scene.getByRole('radio', { name: 'Batch' }).check()
    await scene.getByLabel('Cycles').fill('1')
    await scene.getByRole('button', { name: 'Start production' }).click()
    await expect(scene.getByText('Idle: no blueprint is running.')).toBeHidden()
    // The first metal of a guest: the game asks them to save their account.
    await page
      .getByRole('dialog', { name: 'Save your account' })
      .getByRole('button', { name: 'Later' })
      .click()

    await api.advanceClockUntil(
      'the batch is finished',
      async () => unitsHeld(await api.station(), plates.resource_id) >= plates.amount,
      MINUTES,
    )
  })

  await test.step('send a freighter to sell the plates at a hub', async () => {
    const creditsBefore = (await api.wallet()).balance_credits
    const platesHeld = unitsHeld(await api.station(), plates.resource_id)
    // Not every hub buys every good.
    const hub = hubBuying(await api.hubs(), plates.resource_id, platesHeld)
    await page.goto('/market')
    await page.getByRole('region', { name: 'Hubs' }).getByRole('button', { name: hub.name }).click()
    await page.getByRole('button', { name: `Sell ${platesName}` }).click()

    const builder = page.getByRole('form', { name: 'Trip builder' })
    await builder.getByLabel(`Quantity of ${platesName}`).fill(String(platesHeld))
    await builder.getByRole('button', { name: 'Send freighter' }).click()
    await expect(page.getByRole('region', { name: 'Freighters' })).toContainText(
      `Sold ${platesHeld} ${platesName}`,
    )

    await api.advanceClockUntil(
      'the freighter is at the hub and the proceeds are in the wallet',
      async () => (await api.wallet()).balance_credits > creditsBefore,
      HOUR,
    )
  })

  await test.step('see the credits and the objectives of the path done', async () => {
    const balance = (await api.wallet()).balance_credits
    await stationScreen.open()
    await expect(page.getByRole('region', { name: 'Credits' })).toContainText(
      `Credits ${formatCredits(balance)}`,
    )

    const { objectives } = await api.objectives()
    const list = page.getByRole('region', { name: 'First session' })
    for (const id of GOLDEN_PATH_OBJECTIVES) {
      const objective = objectives.find((candidate) => candidate.id === id)
      expect(objective?.completed_at, `objective ${id}`).not.toBeNull()
      await expect(
        list.getByRole('listitem').filter({ hasText: objective?.title ?? id }),
      ).toContainText('(done)')
    }
  })

  await test.step('see that the Content-Security-Policy refused nothing on the way', () => {
    expect(policyViolations).toEqual([])
  })
})
