import type { GameConfigIssue } from '../issues.js'
import { FILE, type ReferenceRule } from './shared.js'

export const assetIdsUnique: ReferenceRule = {
  name: 'asset-ids-unique',
  description:
    'Icon ids and generated asset ids are unique across all files, as are asset output paths.',
  check(config) {
    type Owner = { file: string; path: PropertyKey[] }
    const sources: Array<{ file: string; key: string; entries: ReadonlyArray<{ icon: string }> }> =
      [
        { file: FILE.resources, key: 'resources', entries: config.resources.resources },
        { file: FILE.buildings, key: 'buildings', entries: config.buildings.buildings },
        { file: FILE.blueprints, key: 'blueprints', entries: config.blueprints.blueprints },
        {
          file: FILE.asteroids,
          key: 'asteroid_templates',
          entries: config.asteroids.asteroid_templates,
        },
      ]
    const assetLists = [
      { file: FILE.gameAssets, key: 'game_assets', assets: config.gameAssets.game_assets },
      { file: FILE.pageAssets, key: 'page_assets', assets: config.pageAssets.page_assets },
    ]

    const issues: GameConfigIssue[] = []
    const claim = (seen: Map<string, Owner>, value: string, owner: Owner, label: string) => {
      const first = seen.get(value)
      if (first === undefined) {
        seen.set(value, owner)
        return
      }
      // Duplicates inside one file are reported by that file's schema.
      if (first.file === owner.file) {
        return
      }
      issues.push({
        file: owner.file,
        path: owner.path,
        message: `${label} "${value}" is already used in ${first.file}`,
      })
    }

    const assetIds = new Map<string, Owner>()
    for (const source of sources) {
      source.entries.forEach((entry, index) =>
        claim(
          assetIds,
          entry.icon,
          { file: source.file, path: [source.key, index, 'icon'] },
          'asset id',
        ),
      )
    }
    const outputPaths = new Map<string, Owner>()
    for (const list of assetLists) {
      list.assets.forEach((asset, index) => {
        claim(assetIds, asset.id, { file: list.file, path: [list.key, index, 'id'] }, 'asset id')
        claim(
          outputPaths,
          asset.output_path,
          { file: list.file, path: [list.key, index, 'output_path'] },
          'output path',
        )
      })
    }
    return issues
  },
}
