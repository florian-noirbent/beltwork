/**
 * The images whose source PNG exists, served by `build/optimizedImages.ts`: their name, such as
 * `icons/asteroids/ast_icy_rare_v2`, and the hash of their WebP copy. Empty under Vitest.
 */
declare module 'virtual:beltwork-images' {
  export const imageVersions: Readonly<Record<string, string>>
}
