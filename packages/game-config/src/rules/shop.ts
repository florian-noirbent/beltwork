import { FILE, IdSet, resourceIds, type ReferenceRule } from './shared.js'

export const shopReferencesExist: ReferenceRule = {
  name: 'shop-references-exist',
  description:
    'Every deal of shop.json is unlocked by an objective of objectives.json and holds resources of resources.json.',
  check(config) {
    const resources = resourceIds(config)
    const objectives = new IdSet(
      'objective',
      FILE.objectives,
      config.objectives.objectives.map((objective) => objective.id),
    )
    return config.shop.deals.flatMap((deal, index) => [
      ...objectives.check(deal.unlock_objective_id, FILE.shop, [
        'deals',
        index,
        'unlock_objective_id',
      ]),
      ...deal.contents.resources.flatMap((line, lineIndex) =>
        resources.check(line.resource_key, FILE.shop, [
          'deals',
          index,
          'contents',
          'resources',
          lineIndex,
          'resource_key',
        ]),
      ),
    ])
  },
}
