import { useEffect, useRef } from 'react'
import { useFrame, useThree } from '@react-three/fiber'
import {
  CuboidCollider,
  RigidBody,
  useRapier,
  useBeforePhysicsStep,
  type RapierRigidBody,
} from '@react-three/rapier'
import { Quaternion, Vector2, Vector3 } from 'three'
import type { Group, Mesh } from 'three'
import { carAudio } from '../portfolio/carAudio'
import { driveInput, type TeleportTarget } from '../portfolio/driveControls'
import { islandMotion } from '../portfolio/islandMotion'
import { LANDMARKS, type LandmarkData } from '../portfolio/landmarks'
import {
  PLAYABLE_RADIUS,
  WORLD_GRAVITY,
  WORLD_SCALE,
} from '../portfolio/worldScale'
import { VehicleTrails } from './VehicleTrails'

const ISLAND_RADIUS = PLAYABLE_RADIUS
const START_POS = { x: 0, y: 1.13 * WORLD_SCALE, z: 5 * WORLD_SCALE }
const CAR_MASS = 1.4 * WORLD_SCALE ** 3
const GRAVITY = WORLD_GRAVITY

type WheelConfig = {
  name: string
  localMount: [number, number, number]
  steers: boolean
}

const WHEELS: WheelConfig[] = [
  {
    name: 'fl',
    localMount: [
      -0.52 * WORLD_SCALE,
      -0.1 * WORLD_SCALE,
      -0.52 * WORLD_SCALE,
    ],
    steers: true,
  },
  {
    name: 'fr',
    localMount: [
      0.52 * WORLD_SCALE,
      -0.1 * WORLD_SCALE,
      -0.52 * WORLD_SCALE,
    ],
    steers: true,
  },
  {
    name: 'rl',
    localMount: [
      -0.52 * WORLD_SCALE,
      -0.1 * WORLD_SCALE,
      0.52 * WORLD_SCALE,
    ],
    steers: false,
  },
  {
    name: 'rr',
    localMount: [
      0.52 * WORLD_SCALE,
      -0.1 * WORLD_SCALE,
      0.52 * WORLD_SCALE,
    ],
    steers: false,
  },
]

const WHEEL_RADIUS = 0.28 * WORLD_SCALE
const REST_LENGTH = 0.35 * WORLD_SCALE
const MAX_RAY_DIST = REST_LENGTH + WHEEL_RADIUS + 0.15 * WORLD_SCALE
const REST_SAG = 0.175 * WORLD_SCALE
const DAMPING_RATIO = 0.8
const WHEEL_STATIC_LOAD = (CAR_MASS * GRAVITY) / 4
const MAX_SUSPENSION_FORCE = WHEEL_STATIC_LOAD * 2.5
const WHEEL_SPRING_K = WHEEL_STATIC_LOAD / REST_SAG
const WHEEL_DAMPER_C =
  2 * DAMPING_RATIO * Math.sqrt(WHEEL_SPRING_K * (CAR_MASS / 4))
const RECOVERY_DELAY = 0.45
const WORLD_UP = new Vector3(0, 1, 0)
const WORLD_DOWN = new Vector3(0, -1, 0)

function lerpAngle(current: number, target: number, alpha: number) {
  const difference = Math.atan2(
    Math.sin(target - current),
    Math.cos(target - current),
  )
  return current + difference * alpha
}

function getYaw(rotation: { x: number; y: number; z: number; w: number }) {
  return Math.atan2(
    2 * (rotation.w * rotation.y + rotation.x * rotation.z),
    1 - 2 * (rotation.y * rotation.y + rotation.z * rotation.z),
  )
}

function isInteractiveTarget(target: EventTarget | null) {
  if (!(target instanceof HTMLElement)) return false

  return (
    target.isContentEditable ||
    ['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(target.tagName)
  )
}

function applyUprightStabilization(
  body: RapierRigidBody,
  dt: number,
  bodyQuat: Quaternion,
  bodyUp: Vector3,
  correctionAxis: Vector3,
) {
  const rotation = body.rotation()
  const angularVelocity = body.angvel()

  bodyQuat.set(rotation.x, rotation.y, rotation.z, rotation.w)
  bodyUp.set(0, 1, 0).applyQuaternion(bodyQuat).normalize()
  correctionAxis.crossVectors(bodyUp, WORLD_UP)
  const tiltAngle = Math.atan2(
    correctionAxis.length(),
    Math.max(-1, bodyUp.y),
  )

  if (tiltAngle > 0.03 && correctionAxis.lengthSq() > 0.000001) {
    correctionAxis.normalize()
    const springTorque = tiltAngle * 18 * WORLD_SCALE ** 5
    body.applyTorqueImpulse(
      {
        x: correctionAxis.x * springTorque * dt,
        y: 0,
        z: correctionAxis.z * springTorque * dt,
      },
      true,
    )
  }
  body.applyTorqueImpulse(
    {
      x: -angularVelocity.x * 4.5 * WORLD_SCALE ** 5 * dt,
      y: 0,
      z: -angularVelocity.z * 4.5 * WORLD_SCALE ** 5 * dt,
    },
    true,
  )
}

function applyLateralTireGrip(
  body: RapierRigidBody,
  groundedCount: number,
  isDrifting: boolean,
  dt: number,
  bodyQuat: Quaternion,
  rightAxis: Vector3,
) {
  if (groundedCount === 0) return

  const rotation = body.rotation()
  const velocity = body.linvel()
  bodyQuat.set(rotation.x, rotation.y, rotation.z, rotation.w)
  rightAxis.set(1, 0, 0).applyQuaternion(bodyQuat)
  rightAxis.y = 0
  if (rightAxis.lengthSq() < 0.000001) return
  rightAxis.normalize()

  const lateralSpeed = velocity.x * rightAxis.x + velocity.z * rightAxis.z
  const gripRate = isDrifting ? 4.2 : 9.5
  const blend = Math.min(1, gripRate * dt)
  const impulseMagnitude = -lateralSpeed * blend * body.mass()

  body.applyImpulse(
    {
      x: rightAxis.x * impulseMagnitude,
      y: 0,
      z: rightAxis.z * impulseMagnitude,
    },
    true,
  )

}

function applySlopeAwareThrottle(
  body: RapierRigidBody,
  throttle: number,
  isBoosting: boolean,
  averageGroundNormal: Vector3,
  groundedCount: number,
  dt: number,
  rotation: Quaternion,
  slopeForward: Vector3,
  slopeNormal: Vector3,
) {
  if (Math.abs(throttle) < 0.02) return

  const bodyRotation = body.rotation()
  rotation.set(
    bodyRotation.x,
    bodyRotation.y,
    bodyRotation.z,
    bodyRotation.w,
  )
  slopeForward.set(0, 0, -1).applyQuaternion(rotation)

  if (groundedCount > 0) {
    slopeNormal.copy(averageGroundNormal).normalize()
    const intoSlope = slopeForward.dot(slopeNormal)
    slopeForward.addScaledVector(slopeNormal, -intoSlope)
  } else {
    slopeForward.y = 0
  }

  if (slopeForward.lengthSq() < 0.000001) return
  slopeForward.normalize()

  const climbFactor =
    groundedCount > 0 && averageGroundNormal.y < 0.985 ? 1.35 : 1
  const baseAcceleration = (isBoosting ? 30 : 18) * WORLD_SCALE
  const impulseMagnitude =
    throttle * baseAcceleration * climbFactor * body.mass() * dt * 0.65

  body.applyImpulse(
    {
      x: slopeForward.x * impulseMagnitude,
      y: slopeForward.y * impulseMagnitude,
      z: slopeForward.z * impulseMagnitude,
    },
    true,
  )
}

function applyVelocityAlignmentTorque(
  body: RapierRigidBody,
  groundedCount: number,
  isDrifting: boolean,
  throttleInput: number,
  dt: number,
  alignQuat: Quaternion,
  alignForward: Vector3,
) {
  if (groundedCount === 0 || throttleInput < -0.15) return

  const velocity = body.linvel()
  const speedSq = velocity.x * velocity.x + velocity.z * velocity.z
  if (speedSq < (2.5 * WORLD_SCALE) ** 2) return

  const rotation = body.rotation()
  alignQuat.set(rotation.x, rotation.y, rotation.z, rotation.w)
  alignForward.set(0, 0, -1).applyQuaternion(alignQuat)
  alignForward.y = 0
  if (alignForward.lengthSq() < 0.000001) return
  alignForward.normalize()

  const speed = Math.sqrt(speedSq)
  const velocityX = velocity.x / speed
  const velocityZ = velocity.z / speed
  const crossY = alignForward.x * velocityZ - alignForward.z * velocityX
  const dot = alignForward.x * velocityX + alignForward.z * velocityZ
  const angleError = Math.atan2(crossY, dot)
  if (Math.abs(angleError) < 0.08) return

  const speedFactor = Math.min(
    1,
    (speed - 2.5 * WORLD_SCALE) / (6 * WORLD_SCALE),
  )
  const strength = (isDrifting ? 3.2 : 1.1) * WORLD_SCALE ** 2
  const torqueImpulse = angleError * strength * speedFactor * body.mass() * dt
  body.applyTorqueImpulse({ x: 0, y: torqueImpulse, z: 0 }, true)
}

function applyYawDamping(
  body: RapierRigidBody,
  groundedCount: number,
  isDrifting: boolean,
  steerInput: number,
  dt: number,
) {
  if (groundedCount === 0) return

  const angularVelocity = body.angvel()
  const baseDamping = isDrifting ? 6.5 : 2.2
  const steerRelief = Math.abs(steerInput) > 0.25 ? 0.65 : 1
  const blend = Math.min(1, baseDamping * steerRelief * dt)
  const yawTorqueImpulse =
    -angularVelocity.y * blend * body.mass() * 0.45 * WORLD_SCALE ** 2

  body.applyTorqueImpulse({ x: 0, y: yawTorqueImpulse, z: 0 }, true)

  const maxYawRate = isDrifting ? 3.2 : 4.5
  if (Math.abs(angularVelocity.y) > maxYawRate) {
    body.setAngvel(
      {
        x: angularVelocity.x,
        y: Math.sign(angularVelocity.y) * maxYawRate,
        z: angularVelocity.z,
      },
      true,
    )
  }
}

type PlayerVehicleProps = {
  onNearbyChange: (landmark: LandmarkData | null) => void
}

export function PlayerVehicle({ onNearbyChange }: PlayerVehicleProps) {
  const bodyRef = useRef<RapierRigidBody>(null)
  const visualVehicle = useRef<Group>(null)
  const { rapier } = useRapier()
  const { camera } = useThree()
  const keys = useRef<Record<string, boolean>>({})
  const glideTarget = useRef<TeleportTarget | null>(null)
  const glideVec = useRef(new Vector3())
  const skipPhysicsTicks = useRef(0)
  const activeIdRef = useRef<string | null>(null)
  const audioUnlocked = useRef(false)
  const trailResetSignal = useRef(0)
  const driftingRef = useRef(false)
  const upsideDownTime = useRef(0)
  const wheelMeshes = useRef<(Mesh | null)[]>([])
  const wheelSpin = useRef(0)
  const alignForward = useRef(new Vector3())
  const prevCompression = useRef<number[]>([0, 0, 0, 0])
  const wheelWasGrounded = useRef<boolean[]>([false, false, false, false])
  const missFrames = useRef<number[]>([0, 0, 0, 0])
  const physicsTick = useRef(0)
  const lastHitPoints = useRef(WHEELS.map(() => new Vector3()))
  const lastHitNormals = useRef(WHEELS.map(() => new Vector3(0, 1, 0)))
  const rearNormalsRef = useRef<[Vector3, Vector3]>([
    new Vector3(0, 1, 0),
    new Vector3(0, 1, 0),
  ])
  const ownColliderHandles = useRef(new Set<number>())
  const cachedColliderBodyHandle = useRef<number | null>(null)
  const cachedColliderCount = useRef(-1)
  const groundedWheelCount = useRef(0)
  const controls = useRef({
    throttle: 0,
    steer: 0,
    boost: false,
    isDrifting: false,
  })

  const bodyQuat = useRef(new Quaternion())
  const bodyUp = useRef(new Vector3())
  const correctionAxis = useRef(new Vector3())
  const downDir = useRef(new Vector3())
  const forwardDir = useRef(new Vector3())
  const rightDir = useRef(new Vector3())
  const slopeForward = useRef(new Vector3())
  const slopeNormal = useRef(new Vector3())
  const averageGroundNormal = useRef(new Vector3(0, 1, 0))
  const mountWorld = useRef(new Vector3())
  const hitPoint = useRef(new Vector3())
  const suspensionDirection = useRef(new Vector3())
  const vehicleWorldPosition = useRef(new Vector3())
  const vehicleBackward = useRef(new Vector3())
  const desiredCamPos = useRef(new Vector3())
  const desiredLookTarget = useRef(new Vector3())
  const smoothedLookTarget = useRef(new Vector3())
  const cameraInitialized = useRef(false)
  const mouseCameraTarget = useRef(new Vector2())
  const mouseCameraOffset = useRef(new Vector2())

  const resetVehicleForTeleport = (
    targetPos: { x: number; y: number; z: number },
    yaw: number,
  ) => {
    driveInput.teleportTo = null
    driveInput.throttle = 0
    driveInput.steer = 0
    driveInput.boost = false
    driveInput.drift = false
    driveInput.joystickActive = false
    driveInput.resetRequested = false
    trailResetSignal.current++
    driftingRef.current = false
    for (const code of Object.keys(keys.current)) {
      keys.current[code] = false
    }
    controls.current = {
      throttle: 0,
      steer: 0,
      boost: false,
      isDrifting: false,
    }

    const body = bodyRef.current
    if (body) {
      const halfYaw = yaw * 0.5
      body.setTranslation(
        { x: targetPos.x, y: targetPos.y, z: targetPos.z },
        true,
      )
      body.setRotation(
        { x: 0, y: Math.sin(halfYaw), z: 0, w: Math.cos(halfYaw) },
        true,
      )
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    }

    prevCompression.current.fill(0)
    wheelWasGrounded.current.fill(false)
    missFrames.current.fill(0)
    for (let i = 0; i < WHEELS.length; i++) {
      const wheelMesh = wheelMeshes.current[i]
      if (wheelMesh) {
        wheelMesh.position.set(
          WHEELS[i].localMount[0],
          WHEELS[i].localMount[1] - REST_LENGTH * 0.5,
          WHEELS[i].localMount[2],
        )
      }
    }
    groundedWheelCount.current = 0
    skipPhysicsTicks.current = 2
  }

  useEffect(() => {
    const unlockOnce = () => {
      if (audioUnlocked.current) return
      audioUnlocked.current = true
      carAudio.unlock()
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (isInteractiveTarget(event.target)) return
      if (
        event.code === 'Space' ||
        event.code === 'ArrowUp' ||
        event.code === 'ArrowDown' ||
        event.code === 'ArrowLeft' ||
        event.code === 'ArrowRight'
      ) {
        event.preventDefault()
      }

      unlockOnce()
      keys.current[event.code] = true

      if (!event.repeat && event.code === 'KeyH') carAudio.playHonk()
      if (!event.repeat && !driveInput.controlsPaused) {
        const body = bodyRef.current
        if (
          event.code === 'KeyJ' &&
          body &&
          groundedWheelCount.current >= 3
        ) {
          body.applyImpulse(
            { x: 0, y: body.mass() * 4 * WORLD_SCALE, z: 0 },
            true,
          )
        }
        if (event.code === 'KeyR') driveInput.resetRequested = true
      }
    }
    const onKeyUp = (event: KeyboardEvent) => {
      if (isInteractiveTarget(event.target)) {
        keys.current[event.code] = false
        return
      }
      if (
        event.code === 'Space' ||
        event.code === 'ArrowUp' ||
        event.code === 'ArrowDown' ||
        event.code === 'ArrowLeft' ||
        event.code === 'ArrowRight'
      ) {
        event.preventDefault()
      }
      keys.current[event.code] = false
    }
    const onMouseMove = (event: MouseEvent) => {
      mouseCameraTarget.current.set(
        (event.clientX / window.innerWidth) * 2 - 1,
        (event.clientY / window.innerHeight) * 2 - 1,
      )
    }
    const onMouseLeave = () => {
      mouseCameraTarget.current.set(0, 0)
    }

    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('mousemove', onMouseMove)
    window.addEventListener('blur', onMouseLeave)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('mousemove', onMouseMove)
      window.removeEventListener('blur', onMouseLeave)
    }
  }, [])

  useBeforePhysicsStep((physicsWorld) => {
    const body = bodyRef.current
    if (!body) return
    physicsTick.current++

    if (import.meta.env.DEV && physicsTick.current === 1) {
      console.debug('[wheel-ray body]', {
        matchesBodyRef: body === bodyRef.current,
        matchesBodyHandle: body.handle === bodyRef.current?.handle,
        bodyHandle: body.handle,
        colliderCount: body.numColliders(),
      })
    }

    if (skipPhysicsTicks.current > 0) {
      skipPhysicsTicks.current--
      groundedWheelCount.current = 0
      return
    }

    if (driveInput.resetRequested || driveInput.teleportTo || glideTarget.current) {
      groundedWheelCount.current = 0
      return
    }

    const dt = physicsWorld.timestep || 1 / 60
    const colliderCount = body.numColliders()
    if (
      cachedColliderBodyHandle.current !== body.handle ||
      cachedColliderCount.current !== colliderCount
    ) {
      ownColliderHandles.current.clear()
      for (let i = 0; i < colliderCount; i++) {
        ownColliderHandles.current.add(body.collider(i).handle)
      }
      cachedColliderBodyHandle.current = body.handle
      cachedColliderCount.current = colliderCount
    }

    const rotation = body.rotation()
    bodyQuat.current.set(rotation.x, rotation.y, rotation.z, rotation.w)
    downDir.current.copy(WORLD_DOWN)
    groundedWheelCount.current = 0
    averageGroundNormal.current.set(0, 0, 0)
    const translation = body.translation()
    const bodyVelocity = body.linvel()
    const bodyAngularVelocity = body.angvel()
    const bodyCenterOfMass = body.worldCom()
    const maxWheelImpulse = (body.mass() * GRAVITY * dt * 1.4) / 4
    const logRayDiagnostics =
      import.meta.env.DEV &&
      physicsTick.current <= 30 &&
      Math.abs(controls.current.throttle) < 0.02 &&
      Math.abs(controls.current.steer) < 0.02 &&
      !controls.current.boost &&
      !controls.current.isDrifting
    const rayDiagnostics: {
      wheel: string
      toi: number | null
      colliderHandle: number | null
      parentHandle: number | null
    }[] = []

    for (let i = 0; i < WHEELS.length; i++) {
      const wheel = WHEELS[i]
      mountWorld.current
        .set(...wheel.localMount)
        .applyQuaternion(bodyQuat.current)
      mountWorld.current.x += translation.x
      mountWorld.current.y += translation.y
      mountWorld.current.z += translation.z

      const ray = new rapier.Ray(
        mountWorld.current,
        downDir.current,
      )
      const hit = physicsWorld.castRayAndGetNormal(
        ray,
        MAX_RAY_DIST,
        true,
        rapier.QueryFilterFlags.EXCLUDE_DYNAMIC |
          rapier.QueryFilterFlags.EXCLUDE_SENSORS,
        undefined,
        colliderCount > 0 ? body.collider(0) : undefined,
        body,
        (collider) =>
          collider.parent()?.handle !== body.handle &&
          !ownColliderHandles.current.has(collider.handle),
      )
      const wheelMesh = wheelMeshes.current[i]
      const hitParentHandle = hit?.collider.parent()?.handle ?? null
      if (logRayDiagnostics) {
        rayDiagnostics.push({
          wheel: wheel.name,
          toi: hit?.timeOfImpact ?? null,
          colliderHandle: hit?.collider.handle ?? null,
          parentHandle: hitParentHandle,
        })
      }
      if (import.meta.env.DEV && hit && hitParentHandle === body.handle) {
        console.warn('[wheel-ray] self-hit', {
          wheel: wheel.name,
          toi: hit.timeOfImpact,
          bodyHandle: body.handle,
          colliderHandle: hit.collider.handle,
        })
      }

      if (hit) {
        missFrames.current[i] = 0
        groundedWheelCount.current++
        averageGroundNormal.current.add(hit.normal)
        lastHitNormals.current[i].copy(hit.normal)
        if (i >= 2) {
          rearNormalsRef.current[i - 2]
            .set(hit.normal.x, hit.normal.y, hit.normal.z)
            .normalize()
        }

        const distance = hit.timeOfImpact
        const compression = Math.max(
          0,
          REST_LENGTH + WHEEL_RADIUS - distance,
        )
        hitPoint.current.set(
          mountWorld.current.x + downDir.current.x * distance,
          mountWorld.current.y + downDir.current.y * distance,
          mountWorld.current.z + downDir.current.z * distance,
        )
        lastHitPoints.current[i].copy(hitPoint.current)
        prevCompression.current[i] = compression
        wheelWasGrounded.current[i] = true

        const offsetX = hitPoint.current.x - bodyCenterOfMass.x
        const offsetY = hitPoint.current.y - bodyCenterOfMass.y
        const offsetZ = hitPoint.current.z - bodyCenterOfMass.z
        const pointVelocityX =
          bodyVelocity.x +
          bodyAngularVelocity.y * offsetZ -
          bodyAngularVelocity.z * offsetY
        const pointVelocityY =
          bodyVelocity.y +
          bodyAngularVelocity.z * offsetX -
          bodyAngularVelocity.x * offsetZ
        const pointVelocityZ =
          bodyVelocity.z +
          bodyAngularVelocity.x * offsetY -
          bodyAngularVelocity.y * offsetX
        const velocityAlongNormal =
          pointVelocityX * hit.normal.x +
          pointVelocityY * hit.normal.y +
          pointVelocityZ * hit.normal.z
        const springForce = compression * WHEEL_SPRING_K
        const damperForce = -velocityAlongNormal * WHEEL_DAMPER_C

        const force = Math.min(
          MAX_SUSPENSION_FORCE,
          Math.max(
          0,
            springForce + damperForce,
          ),
        )
        const impulseMagnitude = Math.min(
          force * dt,
          maxWheelImpulse,
        )
        suspensionDirection.current
          .copy(WORLD_UP)
          .lerp(hit.normal, 0.25)
          .normalize()
        if (force > 0.01) {
          body.applyImpulseAtPoint(
            {
              x: suspensionDirection.current.x * impulseMagnitude,
              y: suspensionDirection.current.y * impulseMagnitude,
              z: suspensionDirection.current.z * impulseMagnitude,
            },
            hitPoint.current,
            true,
          )
        }

        if (wheelMesh) {
          const visualDrop = Math.min(
            REST_LENGTH,
            Math.max(0, distance - WHEEL_RADIUS),
          )
          wheelMesh.position.set(
            wheel.localMount[0],
            wheel.localMount[1] - visualDrop,
            wheel.localMount[2],
          )
        }
      } else {
        missFrames.current[i]++
        if (missFrames.current[i] <= 2 && wheelWasGrounded.current[i]) {
          prevCompression.current[i] *= 0.75
          groundedWheelCount.current++
          averageGroundNormal.current.add(lastHitNormals.current[i])

          const graceForce = Math.min(
            prevCompression.current[i] * WHEEL_SPRING_K,
            MAX_SUSPENSION_FORCE,
          )
          const impulseMagnitude = Math.min(
            graceForce * dt,
            maxWheelImpulse,
          )
          suspensionDirection.current
            .copy(WORLD_UP)
            .lerp(lastHitNormals.current[i], 0.25)
            .normalize()
          if (graceForce > 0.01) {
            body.applyImpulseAtPoint(
              {
                x: suspensionDirection.current.x * impulseMagnitude,
                y: suspensionDirection.current.y * impulseMagnitude,
                z: suspensionDirection.current.z * impulseMagnitude,
              },
              lastHitPoints.current[i],
              true,
            )
          }
        } else {
          prevCompression.current[i] = 0
          wheelWasGrounded.current[i] = false
          if (wheelMesh) {
            wheelMesh.position.set(
              wheel.localMount[0],
              wheel.localMount[1] - REST_LENGTH,
              wheel.localMount[2],
            )
          }
        }
      }

      if (logRayDiagnostics) {
        console.debug('[wheel-ray diagnostics]', {
          tick: physicsTick.current,
          bodyHandle: body.handle,
          chassisColliderHandle: body.collider(0).handle,
          wheels: rayDiagnostics,
        })
      }

    }

    if (groundedWheelCount.current > 0) {
      averageGroundNormal.current
        .multiplyScalar(1 / groundedWheelCount.current)
        .normalize()
    } else {
      averageGroundNormal.current.set(0, 1, 0)
    }

    if (
      import.meta.env.DEV &&
      physicsTick.current % 15 === 0 &&
      Math.abs(controls.current.throttle) < 0.02 &&
      Math.abs(controls.current.steer) < 0.02 &&
      !controls.current.boost &&
      !controls.current.isDrifting &&
      !driveInput.joystickActive
    ) {
      const velocity = body.linvel()
      const angularVelocity = body.angvel()
      console.debug('[car idle]', {
        throttle: Number(controls.current.throttle.toFixed(3)),
        velocity: [velocity.x, velocity.y, velocity.z].map((value) =>
          Number(value.toFixed(3)),
        ),
        angularVelocity: [angularVelocity.x, angularVelocity.z].map((value) =>
          Number(value.toFixed(3)),
        ),
        compression: prevCompression.current.map((value) =>
          Number(value.toFixed(3)),
        ),
      })
    }

    applyLateralTireGrip(
      body,
      groundedWheelCount.current,
      controls.current.isDrifting,
      dt,
      bodyQuat.current,
      rightDir.current,
    )
    if (
      keys.current['KeyB'] &&
      !driveInput.controlsPaused &&
      groundedWheelCount.current > 0
    ) {
      const v = body.linvel()
      const slow = Math.exp(-6 * dt)
      body.setLinvel({ x: v.x * slow, y: v.y, z: v.z * slow }, true)
    }
  })

  useFrame((_, rawDelta) => {
    const body = bodyRef.current
    if (!body) return

    if (visualVehicle.current) {
      visualVehicle.current.position.y = islandMotion.bobY
    }

    const dt = Math.min(rawDelta, 0.05)
    const pads =
      typeof navigator !== 'undefined' ? navigator.getGamepads?.() : null
    const pad = pads?.find((gamepad) => gamepad?.connected)
    if (driveInput.controlsPaused) {
      for (const code of Object.keys(keys.current)) {
        keys.current[code] = false
      }
    }
    const deadzone = (value: number) => (Math.abs(value) < 0.15 ? 0 : value)
    const padSteer = !driveInput.controlsPaused && pad
      ? -deadzone(pad.axes[0] ?? 0)
      : 0
    const padThrottle = !driveInput.controlsPaused && pad
      ? (pad.buttons[7]?.value ?? 0) - (pad.buttons[6]?.value ?? 0)
      : 0
    const padBoost =
      !driveInput.controlsPaused && Boolean(pad?.buttons[0]?.pressed)

    const keyThrottle = driveInput.controlsPaused
      ? 0
      : (keys.current['KeyW'] || keys.current['ArrowUp'] ? 1 : 0) -
        (keys.current['KeyS'] || keys.current['ArrowDown'] ? 1 : 0)
    const keySteer = driveInput.controlsPaused
      ? 0
      : (keys.current['KeyA'] || keys.current['ArrowLeft'] ? 1 : 0) -
        (keys.current['KeyD'] || keys.current['ArrowRight'] ? 1 : 0)
    const keyBoost = Boolean(
      !driveInput.controlsPaused &&
        (keys.current['ShiftLeft'] || keys.current['ShiftRight']),
    )
    const throttle = Math.max(
      -1,
      Math.min(
        1,
        driveInput.controlsPaused
          ? 0
          : keyThrottle || driveInput.throttle || padThrottle,
      ),
    )
    const steer = Math.max(
      -1,
      Math.min(
        1,
        driveInput.controlsPaused
          ? 0
          : keySteer || driveInput.steer || padSteer,
      ),
    )
    const boost =
      !driveInput.controlsPaused &&
      (keyBoost || driveInput.boost || padBoost)
    const isDrifting =
      (!driveInput.controlsPaused &&
        (driveInput.drift || keys.current.Space)) ||
      (boost && Math.abs(steer) > 0.25)
    controls.current.throttle = throttle
    controls.current.steer = steer
    controls.current.boost = boost
    controls.current.isDrifting = isDrifting
    driftingRef.current = isDrifting || boost

    let teleportStarted = false
    if (driveInput.teleportTo) {
      const { x, z, yaw: targetYaw } = driveInput.teleportTo
      driveInput.teleportTo = null
      teleportStarted = true
      const distanceFromCenter = Math.hypot(x, z)
      const scale =
        distanceFromCenter > ISLAND_RADIUS
          ? ISLAND_RADIUS / distanceFromCenter
          : 1
      const rotation = body.rotation()
      const position = body.translation()
      resetVehicleForTeleport(position, getYaw(rotation))

      glideTarget.current = {
        x: x * scale,
        z: z * scale,
        yaw: targetYaw ?? getYaw(rotation),
      }
    }

    const userDriving =
      !teleportStarted &&
      (Math.abs(throttle) > 0.05 ||
        Math.abs(steer) > 0.05 ||
        driveInput.joystickActive)
    if (userDriving || driveInput.resetRequested) {
      glideTarget.current = null
    }

    const resetRequested = driveInput.resetRequested
    if (resetRequested) {
      glideTarget.current = null
      resetVehicleForTeleport(START_POS, 0)
      upsideDownTime.current = 0
    }

    const skipTeleportPhysics = skipPhysicsTicks.current > 0
    let isGliding = false
    if (!resetRequested && glideTarget.current && !userDriving) {
      const target = glideTarget.current
      const alpha = 1 - Math.exp(-5.5 * dt)
      const currentPosition = body.translation()
      const currentRotation = body.rotation()
      const currentYaw = getYaw(currentRotation)
      const targetYaw = target.yaw ?? currentYaw
      const nextX = currentPosition.x + (target.x - currentPosition.x) * alpha
      const nextZ = currentPosition.z + (target.z - currentPosition.z) * alpha
      const nextYaw = lerpAngle(currentYaw, targetYaw, alpha)

      glideVec.current.set(nextX, START_POS.y, nextZ)
      body.setTranslation(glideVec.current, true)
      bodyQuat.current.setFromAxisAngle(WORLD_UP, nextYaw)
      body.setRotation(
        {
          x: bodyQuat.current.x,
          y: bodyQuat.current.y,
          z: bodyQuat.current.z,
          w: bodyQuat.current.w,
        },
        true,
      )
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      isGliding = true

      const remainingDistance = Math.hypot(
        target.x - nextX,
        target.z - nextZ,
      )
      const remainingYaw = Math.atan2(
        Math.sin(targetYaw - nextYaw),
        Math.cos(targetYaw - nextYaw),
      )
      if (remainingDistance < 0.04 && Math.abs(remainingYaw) < 0.02) {
        body.setTranslation(
          { x: target.x, y: START_POS.y, z: target.z },
          true,
        )
        bodyQuat.current.setFromAxisAngle(WORLD_UP, targetYaw)
        body.setRotation(
          {
            x: bodyQuat.current.x,
            y: bodyQuat.current.y,
            z: bodyQuat.current.z,
            w: bodyQuat.current.w,
          },
          true,
        )
        glideTarget.current = null
      }
    }

    if (!isGliding && !resetRequested && !skipTeleportPhysics) {
      const steeringRotation = body.rotation()
      bodyQuat.current.set(
        steeringRotation.x,
        steeringRotation.y,
        steeringRotation.z,
        steeringRotation.w,
      )
      forwardDir.current.set(0, 0, -1).applyQuaternion(bodyQuat.current)
      const velocityBeforeDrive = body.linvel()
      const forwardSpeed =
        velocityBeforeDrive.x * forwardDir.current.x +
        velocityBeforeDrive.z * forwardDir.current.z

      applySlopeAwareThrottle(
        body,
        throttle,
        boost,
        averageGroundNormal.current,
        groundedWheelCount.current,
        dt,
        bodyQuat.current,
        slopeForward.current,
        slopeNormal.current,
      )

      if (Math.abs(steer) > 0.02 && Math.abs(forwardSpeed) > 0.1 * WORLD_SCALE) {
        const steerFactor = forwardSpeed >= 0 ? 1 : -1
        body.applyTorqueImpulse(
          {
            x: 0,
            y: steer * 2.2 * WORLD_SCALE ** 5 * steerFactor * dt,
            z: 0,
          },
          true,
        )
      }

      const velocity = body.linvel()
      const horizontalSpeed = Math.hypot(velocity.x, velocity.z)
      const maxSpeed = (boost ? 8.5 : 5) * WORLD_SCALE
      if (horizontalSpeed > maxSpeed) {
        const scale = maxSpeed / horizontalSpeed
        body.setLinvel(
          { x: velocity.x * scale, y: velocity.y, z: velocity.z * scale },
          true,
        )
      }

      applyVelocityAlignmentTorque(
        body,
        groundedWheelCount.current,
        isDrifting,
        throttle,
        dt,
        bodyQuat.current,
        alignForward.current,
      )
      applyYawDamping(body, groundedWheelCount.current, isDrifting, steer, dt)

      applyUprightStabilization(
        body,
        dt,
        bodyQuat.current,
        bodyUp.current,
        correctionAxis.current,
      )
    } else {
      groundedWheelCount.current = 0
      prevCompression.current.fill(0)
      wheelWasGrounded.current.fill(false)
      missFrames.current.fill(0)
    }

    const rotation = body.rotation()
    bodyQuat.current.set(rotation.x, rotation.y, rotation.z, rotation.w)
    bodyUp.current.set(0, 1, 0).applyQuaternion(bodyQuat.current).normalize()
    if (!skipTeleportPhysics && !isGliding && bodyUp.current.y < -0.25) {
      upsideDownTime.current += dt
      if (upsideDownTime.current >= RECOVERY_DELAY) {
        const position = body.translation()
        const currentYaw = getYaw(rotation)
        const velocity = body.linvel()
        body.setTranslation(
          {
            x: position.x,
            y: position.y + 0.6 * WORLD_SCALE,
            z: position.z,
          },
          true,
        )
        bodyQuat.current.setFromAxisAngle(WORLD_UP, currentYaw)
        body.setRotation(
          {
            x: bodyQuat.current.x,
            y: bodyQuat.current.y,
            z: bodyQuat.current.z,
            w: bodyQuat.current.w,
          },
          true,
        )
        body.setLinvel({ x: velocity.x * 0.4, y: 0, z: velocity.z * 0.4 }, true)
        body.setAngvel({ x: 0, y: 0, z: 0 }, true)
        prevCompression.current.fill(0)
        wheelWasGrounded.current.fill(false)
        missFrames.current.fill(0)
        upsideDownTime.current = 0
      }
    } else {
      upsideDownTime.current = 0
    }

    let position = body.translation()
    const distanceFromCenter = Math.hypot(position.x, position.z)
    if (distanceFromCenter > ISLAND_RADIUS) {
      const scale = ISLAND_RADIUS / distanceFromCenter
      body.setTranslation(
        { x: position.x * scale, y: position.y, z: position.z * scale },
        true,
      )
      const velocity = body.linvel()
      const outwardSpeed =
        (velocity.x * position.x + velocity.z * position.z) /
        distanceFromCenter
      if (outwardSpeed > 0) {
        body.setLinvel(
          {
            x: velocity.x - (position.x / distanceFromCenter) * outwardSpeed,
            y: velocity.y,
            z: velocity.z - (position.z / distanceFromCenter) * outwardSpeed,
          },
          true,
        )
      }
      position = body.translation()
    }

    let velocity = body.linvel()
    let speed = Math.hypot(velocity.x, velocity.z)
    if (
      !isGliding &&
      !resetRequested &&
      !skipTeleportPhysics &&
      groundedWheelCount.current > 0 &&
      Math.abs(throttle) < 0.02 &&
      Math.abs(steer) < 0.02 &&
      !boost &&
      !driveInput.drift &&
      speed < 0.08 * WORLD_SCALE
    ) {
      body.setLinvel({ x: 0, y: velocity.y, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      velocity = body.linvel()
      speed = Math.hypot(velocity.x, velocity.z)
    }
    carAudio.updateEngine(speed / (8.5 * WORLD_SCALE), boost)

    let closest: LandmarkData | null = null
    let minDistance = Infinity
    for (const landmark of LANDMARKS) {
      const distance = Math.hypot(
        position.x - landmark.position[0],
        position.z - landmark.position[2],
      )
      if (distance < landmark.radius && distance < minDistance) {
        minDistance = distance
        closest = landmark
      }
    }
    const nextId = closest?.id ?? null
    if (nextId !== activeIdRef.current) {
      activeIdRef.current = nextId
      onNearbyChange(closest)
    }

    const currentRotation = body.rotation()
    bodyQuat.current.set(
      currentRotation.x,
      currentRotation.y,
      currentRotation.z,
      currentRotation.w,
    )
    forwardDir.current.set(0, 0, -1).applyQuaternion(bodyQuat.current)
    forwardDir.current.y = 0
    if (forwardDir.current.lengthSq() > 0) forwardDir.current.normalize()
    else forwardDir.current.set(0, 0, -1)
    vehicleBackward.current.copy(forwardDir.current).negate()
    vehicleWorldPosition.current.set(
      position.x,
      position.y + islandMotion.bobY,
      position.z,
    )

    const rollSpeed =
      velocity.x * forwardDir.current.x + velocity.z * forwardDir.current.z
    wheelSpin.current -= (rollSpeed * dt) / WHEEL_RADIUS
    wheelMeshes.current.forEach((mesh, i) => {
      mesh?.rotation.set(
        wheelSpin.current,
        WHEELS[i].steers ? steer * 0.35 : 0,
        Math.PI / 2,
        'YXZ',
      )
    })

    const speedRatio = Math.min(speed / (8.5 * WORLD_SCALE), 1)
    const followDistance = (7.5 + speedRatio * 1.5) * WORLD_SCALE
    const cameraHeight = (4.2 + speedRatio * 0.5) * WORLD_SCALE
    const cameraBlend = 1 - Math.exp(-4.5 * dt)
    mouseCameraOffset.current.lerp(mouseCameraTarget.current, cameraBlend)
    vehicleBackward.current.applyAxisAngle(
      WORLD_UP,
      mouseCameraOffset.current.x * 0.3,
    )
    desiredCamPos.current
      .copy(vehicleWorldPosition.current)
      .addScaledVector(vehicleBackward.current, followDistance)
    desiredCamPos.current.y +=
      cameraHeight - mouseCameraOffset.current.y * 1.2 * WORLD_SCALE
    desiredLookTarget.current
      .copy(vehicleWorldPosition.current)
      .addScaledVector(forwardDir.current, 1.2 * WORLD_SCALE)
    desiredLookTarget.current.y +=
      (0.8 - mouseCameraOffset.current.y * 0.3) * WORLD_SCALE

    if (!cameraInitialized.current) {
      camera.position.copy(desiredCamPos.current)
      smoothedLookTarget.current.copy(desiredLookTarget.current)
      cameraInitialized.current = true
    } else {
      camera.position.lerp(desiredCamPos.current, 1 - Math.exp(-4.5 * dt))
      smoothedLookTarget.current.lerp(
        desiredLookTarget.current,
        1 - Math.exp(-7 * dt),
      )
    }
    camera.lookAt(smoothedLookTarget.current)
  })

  return (
    <>
      <RigidBody
        ref={bodyRef}
        type="dynamic"
        position={[START_POS.x, START_POS.y, START_POS.z]}
        colliders={false}
        mass={CAR_MASS}
        ccd
        canSleep={false}
        linearDamping={0.55}
        angularDamping={1.5}
        enabledRotations={[true, true, true]}
      >
        <CuboidCollider
          position={[0, -0.08 * WORLD_SCALE, 0]}
          args={[
            0.45 * WORLD_SCALE,
            0.22 * WORLD_SCALE,
            0.72 * WORLD_SCALE,
          ]}
          friction={0.2}
          restitution={0}
        />
        <group ref={visualVehicle}>
          <group scale={WORLD_SCALE}>
            {(
              [
                // [x, y, z, width, height, length, colour]
                [0, -0.02, 0, 0.9, 0.26, 1.44, '#e05a47'], // lower body
                [0, 0.27, -0.14, 0.82, 0.32, 0.52, '#e05a47'], // cab
                [0, 0.31, -0.14, 0.84, 0.17, 0.42, '#1f2937'], // side windows
                [0, 0.31, -0.14, 0.7, 0.17, 0.54, '#1f2937'], // front and back windows
                [-0.41, 0.18, 0.42, 0.08, 0.14, 0.6, '#e05a47'], // left bed wall
                [0.41, 0.18, 0.42, 0.08, 0.14, 0.6, '#e05a47'], // right bed wall
                [0, 0.18, 0.69, 0.9, 0.14, 0.06, '#e05a47'], // tailgate
                [0, -0.1, -0.74, 0.94, 0.1, 0.08, '#334155'], // front bumper
                [0, -0.1, 0.74, 0.94, 0.1, 0.08, '#334155'], // rear bumper
                [-0.3, 0.04, -0.73, 0.18, 0.09, 0.03, '#fef08a'], // headlights
                [0.3, 0.04, -0.73, 0.18, 0.09, 0.03, '#fef08a'],
                [-0.34, 0.04, 0.73, 0.14, 0.08, 0.03, '#991b1b'], // tail lights
                [0.34, 0.04, 0.73, 0.14, 0.08, 0.03, '#991b1b'],
              ] as const
            ).map(([x, y, z, w, h, l, color], i) => (
              <mesh key={i} position={[x, y, z]} castShadow receiveShadow>
                <boxGeometry args={[w, h, l]} />
                <meshStandardMaterial color={color} flatShading />
              </mesh>
            ))}
          </group>
          {WHEELS.map((wheel, index) => (
            <mesh
              key={wheel.name}
              ref={(mesh) => {
                wheelMeshes.current[index] = mesh
              }}
              position={[
                wheel.localMount[0],
                wheel.localMount[1] - REST_LENGTH * 0.5,
                wheel.localMount[2],
              ]}
              rotation={[0, 0, Math.PI / 2]}
              castShadow
            >
              <cylinderGeometry
                args={[WHEEL_RADIUS, WHEEL_RADIUS, 0.22 * WORLD_SCALE, 10]}
              />
              <meshStandardMaterial color="#1e293b" flatShading />
              <mesh>
                <boxGeometry
                  args={[
                    WHEEL_RADIUS * 1.4,
                    0.23 * WORLD_SCALE,
                    WHEEL_RADIUS * 0.25,
                  ]}
                />
                <meshStandardMaterial color="#cbd5e1" />
              </mesh>
            </mesh>
          ))}
        </group>
      </RigidBody>
      <VehicleTrails
        bodyRef={bodyRef}
        rearWheelContactsRef={lastHitPoints}
        rearWheelGroundedRef={wheelWasGrounded}
        rearNormalsRef={rearNormalsRef}
        driftingRef={driftingRef}
        resetSignalRef={trailResetSignal}
      />
    </>
  )
}
