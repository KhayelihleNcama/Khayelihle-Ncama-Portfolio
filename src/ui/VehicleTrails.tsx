import { useEffect, useLayoutEffect, useMemo, useRef, type RefObject } from 'react'
import { useFrame } from '@react-three/fiber'
import type { RapierRigidBody } from '@react-three/rapier'
import * as THREE from 'three'
import { islandMotion } from '../portfolio/islandMotion'
import { WORLD_SCALE as S } from '../portfolio/worldScale'

const MAX_PUFFS = 120
const MAX_MARKS = 240

type Props = {
  bodyRef: RefObject<RapierRigidBody | null>
  rearWheelContactsRef: RefObject<THREE.Vector3[]> // all 4 wheels, 2 and 3 are rear
  rearWheelGroundedRef: RefObject<boolean[]> // all 4 wheels
  rearNormalsRef: RefObject<[THREE.Vector3, THREE.Vector3]>
  driftingRef: RefObject<boolean>
  resetSignalRef: RefObject<number>
}

function makeSoftTexture() {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = 64
  const ctx = canvas.getContext('2d')
  if (ctx) {
    const g = ctx.createRadialGradient(32, 32, 0, 32, 32, 32)
    g.addColorStop(0, 'rgba(255,255,255,1)')
    g.addColorStop(0.5, 'rgba(255,255,255,0.6)')
    g.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = g
    ctx.fillRect(0, 0, 64, 64)
  }
  return new THREE.CanvasTexture(canvas)
}

const SMOKE = new THREE.Color('#d7d5ce')
const DIRT = new THREE.Color('#7b5f45')

export function VehicleTrails({
  bodyRef,
  rearWheelContactsRef,
  rearWheelGroundedRef,
  rearNormalsRef,
  driftingRef,
  resetSignalRef,
}: Props) {
  const puffMesh = useRef<THREE.InstancedMesh>(null)
  const markMesh = useRef<THREE.InstancedMesh>(null)

  const assets = useMemo(() => {
    const texture = makeSoftTexture()
    return {
      texture,
      puffGeo: new THREE.PlaneGeometry(1, 1),
      markGeo: new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2),
      puffMat: new THREE.MeshBasicMaterial({
        map: texture,
        transparent: true,
        opacity: 0.7,
        depthWrite: false,
      }),
      markMat: new THREE.MeshBasicMaterial({
        color: '#4a3d31',
        transparent: true,
        opacity: 0.45,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
      }),
    }
  }, [])

  useEffect(
    () => () => {
      Object.values(assets).forEach((asset) => asset.dispose())
    },
    [assets],
  )

  const sim = useMemo(
    () => ({
      puffs: Array.from({ length: MAX_PUFFS }, () => ({
        life: 0,
        max: 0,
        size: 0,
        smoke: false,
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
      })),
      marks: Array.from({ length: MAX_MARKS }, () => ({
        life: 0,
        max: 0,
        length: 0,
        pos: new THREE.Vector3(),
        quat: new THREE.Quaternion(),
      })),
      last: [new THREE.Vector3(), new THREE.Vector3()],
      hasLast: [false, false],
      puffNext: 0,
      markNext: 0,
      timer: 0,
      reset: 0,
      dummy: new THREE.Object3D(),
      tangent: new THREE.Vector3(),
      right: new THREE.Vector3(),
      basis: new THREE.Matrix4(),
    }),
    [],
  )

  // Hide every instance and create the colour buffer before the first render
  useLayoutEffect(() => {
    const zero = new THREE.Matrix4().makeScale(0, 0, 0)
    for (let i = 0; i < MAX_PUFFS; i++) {
      puffMesh.current?.setMatrixAt(i, zero)
      puffMesh.current?.setColorAt(i, SMOKE)
    }
    for (let i = 0; i < MAX_MARKS; i++) markMesh.current?.setMatrixAt(i, zero)
  }, [])

  useFrame(({ camera }, rawDelta) => {
    const body = bodyRef.current
    const puffs = puffMesh.current
    const marks = markMesh.current
    if (!body || !puffs || !marks) return
    const dt = Math.min(rawDelta, 0.05)
    const { dummy, tangent, right, basis } = sim

    if (sim.reset !== resetSignalRef.current) {
      sim.reset = resetSignalRef.current
      sim.puffs.forEach((p) => (p.max = 0))
      sim.marks.forEach((m) => (m.max = 0))
      sim.hasLast = [false, false]
    }

    const velocity = body.linvel()
    const speed = Math.hypot(velocity.x, velocity.z)
    const drifting = driftingRef.current
    sim.timer += dt
    const emitPuff = sim.timer >= (drifting ? 0.03 : 0.07)
    if (emitPuff) sim.timer = 0

    for (let side = 0; side < 2; side++) {
      const wheel = side + 2
      const contact = rearWheelContactsRef.current[wheel]
      if (!rearWheelGroundedRef.current[wheel] || speed < 1.2 * S) {
        sim.hasLast[side] = false
        continue
      }
      const normal = rearNormalsRef.current[side]
      const last = sim.last[side]

      if (!sim.hasLast[side]) {
        last.copy(contact)
        sim.hasLast[side] = true
      } else {
        const distance = last.distanceTo(contact)
        if (distance > 2 * S) {
          last.copy(contact) // jumped: start a new trail
        } else if (distance > 0.18 * S) {
          tangent.subVectors(contact, last)
          tangent.addScaledVector(normal, -tangent.dot(normal)).normalize()
          right.crossVectors(normal, tangent).normalize()
          basis.makeBasis(right, normal, tangent)

          const mark = sim.marks[sim.markNext]
          sim.markNext = (sim.markNext + 1) % MAX_MARKS
          mark.life = 0
          mark.max = drifting ? 3 : 1.6
          mark.length = distance * 1.15
          mark.quat.setFromRotationMatrix(basis)
          mark.pos
            .addVectors(last, contact)
            .multiplyScalar(0.5)
            .addScaledVector(normal, 0.02 * S)
          last.copy(contact)
        }
      }

      if (emitPuff) {
        const p = sim.puffs[sim.puffNext]
        sim.puffNext = (sim.puffNext + 1) % MAX_PUFFS
        p.smoke = drifting || Math.random() > 0.65
        p.life = 0
        p.max = p.smoke ? 0.8 : 0.45
        p.size = (p.smoke ? (drifting ? 0.5 : 0.32) : 0.14) * S
        p.pos.copy(contact).addScaledVector(normal, 0.08 * S)
        p.vel.set(
          (Math.random() - 0.5) * 0.6 * S,
          (p.smoke ? 0.7 : 1.5) * S,
          (Math.random() - 0.5) * 0.6 * S,
        )
        puffs.setColorAt(sim.puffNext === 0 ? MAX_PUFFS - 1 : sim.puffNext - 1, p.smoke ? SMOKE : DIRT)
        if (puffs.instanceColor) puffs.instanceColor.needsUpdate = true
      }
    }

    sim.puffs.forEach((p, i) => {
      p.life += dt
      const t = p.max > 0 ? p.life / p.max : 1
      if (t < 1) {
        p.pos.addScaledVector(p.vel, dt)
        if (p.smoke) p.vel.multiplyScalar(0.96)
        else p.vel.y -= 5 * S * dt
      }
      const size = t >= 1 ? 0 : p.smoke ? p.size * (1 + 2 * t) * (1 - t * t) : p.size * (1 - t)
      dummy.position.copy(p.pos)
      dummy.quaternion.copy(camera.quaternion)
      dummy.scale.setScalar(size)
      dummy.updateMatrix()
      puffs.setMatrixAt(i, dummy.matrix)
    })

    sim.marks.forEach((m, i) => {
      m.life += dt
      const fade = m.max > 0 ? Math.max(0, 1 - m.life / m.max) : 0
      dummy.position.copy(m.pos)
      dummy.quaternion.copy(m.quat)
      dummy.scale.set(0.2 * S * Math.sqrt(fade), 1, fade > 0 ? m.length : 0)
      dummy.updateMatrix()
      marks.setMatrixAt(i, dummy.matrix)
    })

    puffs.instanceMatrix.needsUpdate = true
    marks.instanceMatrix.needsUpdate = true
    // Follow the island's visual bob, as the car model does
    if (puffs.parent) puffs.parent.position.y = islandMotion.bobY
  })

  return (
    <group>
      <instancedMesh
        ref={puffMesh}
        args={[assets.puffGeo, assets.puffMat, MAX_PUFFS]}
        frustumCulled={false}
      />
      <instancedMesh
        ref={markMesh}
        args={[assets.markGeo, assets.markMat, MAX_MARKS]}
        frustumCulled={false}
      />
    </group>
  )
}