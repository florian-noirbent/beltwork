import { FILE, IdSet, resourceIds, type ReferenceRule } from './shared.js'

export const shopReferencesExist: ReferenceRule = {
  name: 'shop-references-exist',
  description:
    'Every deal and the daily gift of shop.json are unlocked by an objective of objectives.json and hold resources of resources.json, and a whole number of units of each resource of the daily gift fits its value range.',
  check(config) {
    const resources = resourceIds(config)
    const objectives = new IdSet(
      'objective',
      FILE.objectives,
      config.objectives.objectives.map((objective) => objective.id),
    )
    const gift = config.shop.daily_gift
    const values = new Map(
      config.resources.resources.map((resource) => [resource.id, resource.base_value_credits]),
    )
    const giftIssues = gift.resource_keys.flatMap((key, index) => {
      const path = ['daily_gift', 'resource_keys', index]
      const value = values.get(key)
      if (value === undefined) {
        return resources.check(key, FILE.shop, path)
      }
      const fits =
        Math.ceil(gift.min_value_credits / value) <= Math.floor(gift.max_value_credits / value)
      return fits
        ? []
        : [
            {
              file: FILE.shop,
              path,
              message: `no whole number of units of "${key}" is worth ${gift.min_value_credits} to ${gift.max_value_credits} credits`,
            },
          ]
    })
    const dealIssues = config.shop.deals.flatMap((deal, index) => [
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
    return [
      ...objectives.check(gift.unlock_objective_id, FILE.shop, [
        'daily_gift',
        'unlock_objective_id',
      ]),
      ...giftIssues,
      ...dealIssues,
    ]
  },
}
