import { z } from 'zod'
import { idSchema, outputBackgroundSchema, reportDuplicates, textSchema } from './common.js'

/** Image size as `<width>x<height>` in pixels, such as `1024x1024`. */
export const imageSizeSchema = z
  .string()
  .regex(/^[1-9][0-9]*x[1-9][0-9]*$/, 'must have the form "<width>x<height>", such as "1024x1024"')

/** Repository-relative POSIX path of a generated PNG, without `..` segments. */
export const assetOutputPathSchema = z
  .string()
  .regex(/^[a-z0-9_-]+(\/[a-z0-9_.-]+)*\.png$/i, 'must be a relative POSIX path to a .png file')
  .refine((path) => !path.split('/').includes('..'), 'must not contain ".." segments')

/**
 * A standalone generated image (not tied to a resource, building, blueprint or asteroid entry).
 * Read by `scripts/generate-assets.mjs`; the game does not read these files.
 */
export const generatedAssetSchema = z.strictObject({
  id: idSchema,
  output_path: assetOutputPathSchema,
  size: imageSizeSchema,
  output_background: outputBackgroundSchema,
  master_prompt: textSchema,
  asset_visual_description: textSchema,
  /**
   * How many versions of the image to generate, with different seeds: `<id>_v1` to `<id>_v<n>`, at
   * `output_path` with `_v<n>` before `.png`. The client picks one per entity from a hash of its
   * id. Absent means one image, at `output_path`.
   */
  variants: z.int().positive().optional(),
})

/**
 * Reports duplicate ids and duplicate output paths in one list of generated assets.
 *
 * @param ctx Refinement context of the file schema.
 * @param assets Assets of the list.
 * @param key Name of the list in the file, used as the first path segment.
 */
function reportDuplicateAssets(
  ctx: z.RefinementCtx,
  assets: readonly GeneratedAsset[],
  key: string,
): void {
  reportDuplicates(
    ctx,
    assets.map((asset) => asset.id),
    (index) => [key, index, 'id'],
    'asset id',
  )
  reportDuplicates(
    ctx,
    assets.map((asset) => asset.output_path),
    (index) => [key, index, 'output_path'],
    'output path',
  )
}

/** Schema of `gameconfig/game_assets.json`: in-game images without a catalog entry. */
export const gameAssetsConfigSchema = z
  .strictObject({ game_assets: z.array(generatedAssetSchema) })
  .superRefine((config, ctx) => reportDuplicateAssets(ctx, config.game_assets, 'game_assets'))

/** Schema of `gameconfig/page-assets.json`: page backgrounds. */
export const pageAssetsConfigSchema = z
  .strictObject({ page_assets: z.array(generatedAssetSchema) })
  .superRefine((config, ctx) => reportDuplicateAssets(ctx, config.page_assets, 'page_assets'))

export type GeneratedAsset = z.infer<typeof generatedAssetSchema>
export type GameAssetsConfig = z.infer<typeof gameAssetsConfigSchema>
export type PageAssetsConfig = z.infer<typeof pageAssetsConfigSchema>
