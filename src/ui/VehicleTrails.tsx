import { useEffect, useMemo, useRef } from 'react'
import type { RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import type { RapierRigidBody } from '@react-three/rapier'
import {
  CanvasTexture,
  Color,
  InstancedMesh,
  Matrix4,
  MeshBasicMaterial,
  Object3D,
  PlaneGeometry,
  Quaternion,
  Vector3,
} from 'three'
import { islandMotion } from '../portfolio/islandMotion'
import { WORLD_SCALE } from '../portfolio/worldScale'

const MAX_PUFFS = 120
const MAX_TRAILS = 180
const REAR_WHEEL_INDICES = [2, 3] as const

type Puff = {
  active: boolean
  life: number
  maxLife: number
  bobY: number
  pos: Vector3
  vel: Vector3
  scale: number
  isSmoke: boolean
}

type Trail = {
  active: boolean
  life: number
  maxLife: number
  bobY: number
  pos: Vector3
  quat: Quaternion
  width: number
  length: number
}

type VehicleTrailsProps = {
  bodyRef: RefObject<RapierRigidBody | null>
  rearWheelContactsRef: RefObject<Vector3[]>
  rearWheelGroundedRef: RefObject<boolean[]>
  rearNormalsRef: RefObject<[Vector3, Vector3]>
  driftingRef: RefObject<boolean>
  resetSignalRef: RefObject<number>
}

export function VehicleTrails({
  bodyRef,
  rearWheelContactsRef,
  rearWheelGroundedRef,
  rearNormalsRef,
  driftingRef,
  resetSignalRef,
}: VehicleTrailsProps) {
  const puffMeshRef = useRef<InstancedMesh>(null)
  const trailMeshRef = useRef<InstancedMesh>(null)
  const puffs = useRef<Puff[]>(
    Array.from({ length: MAX_PUFFS }, () => ({
      active: false,
      life: 0,
      maxLife: 0.8,
      bobY: 0,
      pos: new Vector3(),
      vel: new Vector3(),
      scale: 0.2,
      isSmoke: false,
    })),
  )
  const trails = useRef<Trail[]>(
    Array.from({ length: MAX_TRAILS }, () => ({
      active: false,
      life: 0,
      maxLife: 2.2,
      bobY: 0,
      pos: new Vector3(),
      quat: new Quaternion(),
      width: 0.26,
      length: 0.5,
    })),
  )
  const puffCursor = useRef(0)
  const trailCursor = useRef(0)
  const emitAccum = useRef(0)
  const lastWheelPos = useRef([new Vector3(), new Vector3()])
  const hasLastPos = useRef([false, false])
  const lastSurfaceNormals = useRef([new Vector3(0, 1, 0), new Vector3(0, 1, 0)])
  const hasLastNormal = useRef([false, false])
  const previousResetSignal = useRef(0)
  const previousBodyPos = useRef(new Vector3())
  const hasPreviousBodyPos = useRef(false)

  const dummy = useMemo(() => new Object3D(), [])
  const color = useMemo(() => new Color(), [])
  const bodyPosition = useMemo(() => new Vector3(), [])
  const tangent = useMemo(() => new Vector3(), [])
  const right = useMemo(() => new Vector3(), [])
  const normal = useMemo(() => new Vector3(0, 1, 0), [])
  const basisMatrix = useMemo(() => new Matrix4(), [])
  const puffGeometry = useMemo(() => new PlaneGeometry(1, 1), [])
  const smokeTexture = useMemo(() => {
    const size = 128
    const canvas = document.createElement('canvas')
    canvas.width = size
    canvas.height = size
    const context = canvas.getContext('2d')
    if (!context) {
      throw new Error('Unable to create the vehicle smoke texture')
    }

    const center = size / 2
    const gradient = context.createRadialGradient(
      center,
      center,
      0,
      center,
      center,
      center,
    )
    gradient.addColorStop(0, 'rgba(255, 255, 255, 1)')
    gradient.addColorStop(0.35, 'rgba(255, 255, 255, 0.75)')
    gradient.addColorStop(0.7, 'rgba(255, 255, 255, 0.2)')
    gradient.addColorStop(1, 'rgba(255, 255, 255, 0)')
    context.fillStyle = gradient
    context.fillRect(0, 0, size, size)

    const texture = new CanvasTexture(canvas)
    texture.needsUpdate = true
    return texture
  }, [])
  const trailGeometry = useMemo(() => {
    const geometry = new PlaneGeometry(1, 1)
    geometry.rotateX(-Math.PI / 2)
    return geometry
  }, [])
  const puffMaterial = useMemo(
    () =>
      new MeshBasicMaterial({
        map: smokeTexture,
        color: '#ffffff',
        transparent: true,
        opacity: 0.65,
        depthWrite: false,
      }),
    [smokeTexture],
  )
  const trailMaterial = useMemo(
    () =>
      new MeshBasicMaterial({
        color: '#4a3d31',
        transparent: true,
        opacity: 0.36,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -1,
      }),
    [],
  )

  useEffect(() => {
    return () => smokeTexture.dispose()
  }, [smokeTexture])

  useFrame((state, rawDelta) => {
    const dt = Math.min(rawDelta, 0.05)
    const body = bodyRef.current
    const puffMesh = puffMeshRef.current
    const trailMesh = trailMeshRef.current
    if (!puffMesh || !trailMesh) return

    if (resetSignalRef.current !== previousResetSignal.current) {
      previousResetSignal.current = resetSignalRef.current
      hasLastPos.current.fill(false)
      hasLastNormal.current.fill(false)
      hasPreviousBodyPos.current = false
      emitAccum.current = 0
    }

    if (body) {
      const translation = body.translation()
      const velocity = body.linvel()
      const speed = Math.hypot(velocity.x, velocity.z)
      bodyPosition.set(translation.x, translation.y, translation.z)

      if (
        hasPreviousBodyPos.current &&
        bodyPosition.distanceToSquared(previousBodyPos.current) > 2.25
      ) {
        hasLastPos.current.fill(false)
      }
      previousBodyPos.current.copy(bodyPosition)
      hasPreviousBodyPos.current = true

      const isDrifting = driftingRef.current
      const grounded = rearWheelGroundedRef.current
      if (speed > 1.2 * WORLD_SCALE && (grounded[0] || grounded[1])) {
        emitAccum.current += dt
        const emitInterval = isDrifting ? 0.03 : 0.06
        if (emitAccum.current >= emitInterval) {
          emitAccum.current %= emitInterval
          const contacts = rearWheelContactsRef.current
          const normals = rearNormalsRef.current

          for (let i = 0; i < REAR_WHEEL_INDICES.length; i++) {
            if (!grounded[i]) {
              hasLastPos.current[i] = false
              continue
            }

            const wheelIndex = REAR_WHEEL_INDICES[i]
            const wheelWorld = contacts[wheelIndex]
            normal.copy(normals[i])
            if (normal.lengthSq() < 0.001) normal.set(0, 1, 0)
            normal.normalize()

            const puff = puffs.current[puffCursor.current]
            const puffIndex = puffCursor.current
            puffCursor.current = (puffCursor.current + 1) % MAX_PUFFS
            puff.active = true
            puff.life = 0
            puff.isSmoke = isDrifting || (i === 0 && Math.random() > 0.5)
            puff.maxLife = puff.isSmoke
              ? 0.75 + Math.random() * 0.3
              : 0.4 + Math.random() * 0.2
            puff.bobY = islandMotion.bobY
            puff.pos
              .copy(wheelWorld)
              .addScaledVector(normal, 0.06 * WORLD_SCALE)
            puff.pos.y += islandMotion.bobY
            puff.vel.set(
              (Math.random() - 0.5) * 0.45 * WORLD_SCALE,
              puff.isSmoke
                ? (0.65 + Math.random() * 0.45) * WORLD_SCALE
                : (0.9 + Math.random() * 0.55) * WORLD_SCALE,
              (Math.random() - 0.5) * 0.45 * WORLD_SCALE,
            )
            puff.scale = puff.isSmoke
              ? (0.38 + Math.random() * 0.12) * WORLD_SCALE
              : (0.18 + Math.random() * 0.1) * WORLD_SCALE
            color.set(puff.isSmoke ? '#d7d5ce' : '#7b5f45')
            puffMesh.setColorAt(puffIndex, color)

            if (hasLastPos.current[i]) {
              const previous = lastWheelPos.current[i]
              tangent.subVectors(wheelWorld, previous)
              const distance = tangent.length()
              if (distance > 0.18 && distance < 2) {
                if (hasLastNormal.current[i]) {
                  normal.lerp(lastSurfaceNormals.current[i], 0.4).normalize()
                }
                lastSurfaceNormals.current[i].copy(normal)
                hasLastNormal.current[i] = true

                tangent.addScaledVector(normal, -tangent.dot(normal))
                const projectedLength = tangent.length()
                if (projectedLength > 0.001) {
                  tangent.normalize()
                  right.crossVectors(normal, tangent).normalize()
                  basisMatrix.makeBasis(right, normal, tangent)

                  const trail = trails.current[trailCursor.current]
                  trailCursor.current = (trailCursor.current + 1) % MAX_TRAILS
                  trail.active = true
                  trail.life = 0
                  trail.maxLife = isDrifting ? 3.2 : 1.8
                  trail.bobY = islandMotion.bobY
                  trail.pos
                    .copy(previous)
                    .add(wheelWorld)
                    .multiplyScalar(0.5)
                    .addScaledVector(normal, 0.025 * WORLD_SCALE)
                  trail.pos.y += islandMotion.bobY
                  trail.quat.setFromRotationMatrix(basisMatrix)
                  trail.width = isDrifting ? 0.32 : 0.22
                  trail.length = Math.min(1, Math.max(0.25, projectedLength))
                }
              }
            }

            lastWheelPos.current[i].copy(wheelWorld)
            hasLastPos.current[i] = true
          }
        }
      } else {
        emitAccum.current = 0
        hasLastPos.current.fill(false)
      }
    }

    for (let i = 0; i < MAX_PUFFS; i++) {
      const puff = puffs.current[i]
      if (puff.active) {
        puff.life += dt
        if (puff.life >= puff.maxLife) {
          puff.active = false
          dummy.scale.set(0, 0, 0)
        } else {
          const progress = puff.life / puff.maxLife
          puff.pos.addScaledVector(puff.vel, dt)
          puff.pos.y += islandMotion.bobY - puff.bobY
          puff.bobY = islandMotion.bobY
          if (puff.isSmoke) {
            puff.vel.multiplyScalar(0.98)
          } else {
            puff.vel.y -= 3.8 * dt * WORLD_SCALE
          }
          const size = puff.isSmoke
            ? puff.scale * (0.7 + progress * 2.1) * (1 - progress * 0.65)
            : puff.scale * (1 - progress)
          dummy.position.copy(puff.pos)
          dummy.quaternion.copy(state.camera.quaternion)
          dummy.rotateZ(progress * (puff.isSmoke ? 1.2 : 3.5))
          dummy.scale.set(
            Math.max(0.001, size),
            Math.max(0.001, size),
            1,
          )
          color.set(puff.isSmoke ? '#d7d5ce' : '#7b5f45')
          puffMesh.setColorAt(i, color)
        } 
      } else {
        dummy.scale.set(0, 0, 0)
      }
      dummy.updateMatrix()
      puffMesh.setMatrixAt(i, dummy.matrix)
    }
    puffMesh.instanceMatrix.needsUpdate = true
    if (puffMesh.instanceColor) puffMesh.instanceColor.needsUpdate = true

    for (let i = 0; i < MAX_TRAILS; i++) {
      const trail = trails.current[i]
      if (trail.active) {
        trail.life += dt
        if (trail.life >= trail.maxLife) {
          trail.active = false
        } else {
          const fade = 1 - trail.life / trail.maxLife
          trail.pos.y += islandMotion.bobY - trail.bobY
          trail.bobY = islandMotion.bobY
          dummy.position.copy(trail.pos)
          dummy.quaternion.copy(trail.quat)
          dummy.scale.set(trail.width * fade, 1, trail.length * fade)
        }
      } else {
        dummy.scale.set(0, 1, 0)
      }
      dummy.updateMatrix()
      trailMesh.setMatrixAt(i, dummy.matrix)
    }
    trailMesh.instanceMatrix.needsUpdate = true
  })

  return (
    <group>
      <instancedMesh
        ref={puffMeshRef}
        args={[puffGeometry, puffMaterial, MAX_PUFFS]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={trailMeshRef}
        args={[trailGeometry, trailMaterial, MAX_TRAILS]}
        frustumCulled={false}
      />
    </group>
  )
}
