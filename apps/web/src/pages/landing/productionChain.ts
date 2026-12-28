/**
 * The goods of the game as the landing page draws them. A visitor has no session, so no catalog:
 * `productionChain.test.ts` checks them against the game config.
 */

export type ChainGood = {
  id: string
  name: string
  icon: string
  /** What it is made from. */
  inputs: readonly string[]
}

export type ChainStep = { title: string; goods: readonly ChainGood[] }

export const productionChain: readonly ChainStep[] = [
  {
    title: 'Mine',
    goods: [
      { id: 'carbon_materials', name: 'Carbon Materials', icon: 'res_carbon', inputs: [] },
      { id: 'conductors', name: 'Conductors', icon: 'res_conductors', inputs: [] },
      { id: 'metals', name: 'Metals', icon: 'res_metals', inputs: [] },
      { id: 'water', name: 'Water', icon: 'res_water', inputs: [] },
    ],
  },
  {
    title: 'Refine',
    goods: [
      {
        id: 'polymer_parts',
        name: 'Polymer Parts',
        icon: 'cmp_polymer_parts',
        inputs: ['carbon_materials'],
      },
      {
        id: 'wire_spools',
        name: 'Wire Spools',
        icon: 'cmp_wire_spools',
        inputs: ['conductors'],
      },
      {
        id: 'metal_plates',
        name: 'Metal Plates',
        icon: 'cmp_metal_plates',
        inputs: ['metals'],
      },
      {
        id: 'coolant_cells',
        name: 'Coolant Cells',
        icon: 'cmp_coolant_cells',
        inputs: ['water', 'metals'],
      },
    ],
  },
  {
    title: 'Assemble',
    goods: [
      {
        id: 'rig_kits',
        name: 'Rig Kits',
        icon: 'adv_rig_kits',
        inputs: ['metal_plates', 'wire_spools', 'polymer_parts'],
      },
      {
        id: 'station_parts',
        name: 'Station Parts',
        icon: 'adv_station_parts',
        inputs: ['metal_plates', 'wire_spools', 'coolant_cells'],
      },
    ],
  },
]

const goodById = new Map(
  productionChain.flatMap((step) => step.goods.map((good) => [good.id, good] as const)),
)

/** The good and everything it is made from, down to the ore. */
export function goodsNeededFor(goodId: string): ReadonlySet<string> {
  const needed = new Set([goodId])
  for (const input of goodById.get(goodId)?.inputs ?? []) {
    goodsNeededFor(input).forEach((id) => needed.add(id))
  }
  return needed
}
