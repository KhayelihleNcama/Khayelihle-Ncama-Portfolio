export const WORLD_SCALE = 1.15
export const WORLD_GRAVITY = 18 * WORLD_SCALE
export const DECK_RADIUS = 6.2 * WORLD_SCALE
export const RAMP_LENGTH = 2.6 * WORLD_SCALE
export const PLAYABLE_RADIUS =
  DECK_RADIUS * Math.cos(Math.PI / 7) + RAMP_LENGTH + 0.8 * WORLD_SCALE
