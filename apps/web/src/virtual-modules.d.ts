/**
 * The icons whose source PNG exists, served by `build/optimizedImages.ts`: paths under
 * `public/assets/icons` without extension, such as `asteroids/ast_icy_rare_v2`. Empty under Vitest.
 */
declare module 'virtual:beltwork-icons' {
  export const availableIcons: readonly string[]
}
