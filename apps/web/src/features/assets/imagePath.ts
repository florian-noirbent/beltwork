import { imageVersions } from 'virtual:beltwork-images'

const IMAGE_ROOT = '/img'

/**
 * The address of a WebP copy that `build/optimizedImages.ts` writes. It carries the hash of the
 * file, so the browser keeps the image until a release changes it (`apps/web/nginx.conf`).
 *
 * @param name The image without its extension, such as `station/platform`.
 */
export function getImagePath(
  name: string,
  versions: Readonly<Record<string, string>> = imageVersions,
): string {
  const path = `${IMAGE_ROOT}/${name}.webp`
  const version = versions[name]
  return version === undefined ? path : `${path}?v=${version}`
}
