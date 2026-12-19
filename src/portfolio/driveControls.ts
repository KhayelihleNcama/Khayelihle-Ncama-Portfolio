export type TeleportTarget = {
  x: number
  z: number
  yaw?: number
}

export type DriveInput = {
  throttle: number // -1 (reverse) to 1 (forward)
  steer: number    // -1 (right) to 1 (left)
  boost: boolean
  drift: boolean
  joystickActive: boolean
  resetRequested: boolean
  teleportTo: TeleportTarget | null
  controlsPaused: boolean
}

export const driveInput: DriveInput = {
  throttle: 0,
  steer: 0,
  boost: false,
  drift: false,
  joystickActive: false,
  resetRequested: false,
  teleportTo: null,
  controlsPaused: false,
}
