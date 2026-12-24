import { z } from 'zod'
import { idSchema, outputBackgroundSchema, reportDuplicates, textSchema } from './common.js'

/** `<width>x<height>` in pixels. */
const imageSizeSchema = z
  .string()
  .regex(/^[1-9][0-9]*x[1-9][0-9]*$/, 'must have the form "<width>x<height>", such as "1024x1024"')

const assetOutputPathSchema = z
  .string()
  .regex(/^[a-z0-9_-]+(\/[a-z0-9_.-]+)*\.png$/i, 'must be a relative POSIX path to a .png file')
  .refine((path) => !path.split('/').includes('..'), 'must not contain ".." segments')

const generatedAssetSchema = z.strictObject({
  id: idSchema,
  output_path: assetOutputPathSchema,
  size: imageSizeSchema,
  output_background: outputBackgroundSchema,
  master_prompt: textSchema,
  asset_visual_description: textSchema,
  /**
   * The number of images to generate (`<id>_v1` to `<id>_v<n>`), of which the client picks one per
   * entity. Absent means one image, at `output_path`.
   */
  variants: z.int().positive().optional(),
})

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

export const gameAssetsConfigSchema = z
  .strictObject({ game_assets: z.array(generatedAssetSchema) })
  .superRefine((config, ctx) => reportDuplicateAssets(ctx, config.game_assets, 'game_assets'))

export const pageAssetsConfigSchema = z
  .strictObject({ page_assets: z.array(generatedAssetSchema) })
  .superRefine((config, ctx) => reportDuplicateAssets(ctx, config.page_assets, 'page_assets'))

type GeneratedAsset = z.infer<typeof generatedAssetSchema>
