import { useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import {
  CuboidCollider,
  CylinderCollider,
  RigidBody,
} from '@react-three/rapier'
import type { Group } from 'three'
import { islandMotion } from '../portfolio/islandMotion'
import { LANDMARKS, type LandmarkData } from '../portfolio/landmarks'
import {
  DECK_RADIUS,
  RAMP_LENGTH as SCALED_RAMP_LENGTH,
  WORLD_SCALE,
} from '../portfolio/worldScale'
import { PlayerVehicle } from './PlayerVehicle'

type FloatingIslandSceneProps = {
  nearbyLandmarkId: string | null
  onNearbyChange: (landmark: LandmarkData | null) => void
}

const DECK_CENTER_Y = 0.15 * WORLD_SCALE
const DECK_HEIGHT = 0.5 * WORLD_SCALE
const DECK_TOP_Y = DECK_CENTER_Y + DECK_HEIGHT / 2
const RAMP_LENGTH = SCALED_RAMP_LENGTH
const RAMP_THICKNESS = 0.25 * WORLD_SCALE
const RAMP_EDGE_INSET = 0.03 * WORLD_SCALE
const DECK_APOTHEM = DECK_RADIUS * Math.cos(Math.PI / 7)
const RAMP_WIDTH = 0.85 * 2 * DECK_RADIUS * Math.sin(Math.PI / 7)

type RampConfig = {
  entryPosition: [number, number, number]
  yaw: number
  pitch: number
}

const RAMPS: RampConfig[] = Array.from({ length: 7 }, (_, index) => {
  const angle = (2 * Math.PI * (index + 0.5)) / 7
  const entryRadius = DECK_APOTHEM - RAMP_EDGE_INSET

  const entryPosition: [number, number, number] = [
    Math.sin(angle) * entryRadius,
    DECK_TOP_Y,
    Math.cos(angle) * entryRadius,
  ]

  return {
    entryPosition,
    yaw: Math.PI + angle,
    pitch: -0.26,
  }
})

function PathSegment({ to }: { to: [number, number, number] }) {
  const length = Math.hypot(to[0], to[2])
  const angle = Math.atan2(-to[0], -to[2])

  return (
    <mesh
      position={[to[0] / 2, 0.425 * WORLD_SCALE, to[2] / 2]}
      rotation={[-Math.PI / 2, 0, angle]}
      receiveShadow
    >
      <planeGeometry args={[0.45 * WORLD_SCALE, length]} />
      <meshStandardMaterial color="#d8d2c2" transparent opacity={0.45} />
    </mesh>
  )
}

function getLandmarkSize(landmark: LandmarkData): [number, number, number] {
  return landmark.id === 'contact'
    ? [0.9 * WORLD_SCALE, 2.4 * WORLD_SCALE, 0.9 * WORLD_SCALE]
    : [1.4 * WORLD_SCALE, 1.1 * WORLD_SCALE, 1.4 * WORLD_SCALE]
}

function Landmark({ landmark }: { landmark: LandmarkData }) {
  const size = getLandmarkSize(landmark)
  return (
    <mesh position={landmark.position} castShadow receiveShadow>
      <boxGeometry args={size} />
      <meshStandardMaterial color={landmark.color} flatShading />
    </mesh>
  )
}

function RampCollider({
  entryPosition,
  yaw,
  pitch,
}: (typeof RAMPS)[number]) {
  return (
    <RigidBody
      type="fixed"
      position={entryPosition}
      rotation={[0, yaw, 0]}
      colliders={false}
    >
      <group rotation={[pitch, 0, 0]}>
        <CuboidCollider
          position={[0, -RAMP_THICKNESS / 2, -RAMP_LENGTH / 2]}
          args={[RAMP_WIDTH / 2, RAMP_THICKNESS / 2, RAMP_LENGTH / 2]}
          friction={0.25}
          restitution={0}
        />
      </group>
    </RigidBody>
  )
}

export function FloatingIslandScene({
  nearbyLandmarkId,
  onNearbyChange,
}: FloatingIslandSceneProps) {
  const visualIsland = useRef<Group>(null)
  const bobPhase = useRef(0)

  useFrame((_, rawDelta) => {
    bobPhase.current += Math.min(rawDelta, 0.05) * 0.55
    const nextY = Math.sin(bobPhase.current) * 0.12 * WORLD_SCALE
    islandMotion.deltaY = nextY - islandMotion.bobY
    islandMotion.bobY = nextY
    if (visualIsland.current) visualIsland.current.position.y = nextY
  })

  return (
    <>
      <RigidBody type="fixed" position={[0, 0, 0]} colliders={false}>
        <CylinderCollider
          position={[0, DECK_CENTER_Y, 0]}
          args={[DECK_HEIGHT / 2, DECK_RADIUS]}
          friction={1.1}
          restitution={0}
        />
        {LANDMARKS.map((landmark) => {
          const size = getLandmarkSize(landmark)
          return (
            <CuboidCollider
              key={landmark.id}
              position={landmark.position}
              args={[size[0] / 2, size[1] / 2, size[2] / 2]}
              friction={0.8}
              restitution={0}
            />
          )
        })}
      </RigidBody>
      {RAMPS.map((ramp, index) => (
        <RampCollider key={index} {...ramp} />
      ))}

      <group ref={visualIsland}>
        <mesh position={[0, -2.1 * WORLD_SCALE, 0]} castShadow receiveShadow>
          <coneGeometry args={[6.3 * WORLD_SCALE, 4.2 * WORLD_SCALE, 7]} />
          <meshStandardMaterial color="#3f3f46" flatShading />
        </mesh>
        <mesh position={[0, DECK_CENTER_Y, 0]} castShadow receiveShadow>
          <cylinderGeometry
            args={[DECK_RADIUS, 6.6 * WORLD_SCALE, DECK_HEIGHT, 7]}
          />
          <meshStandardMaterial color="#2d6a4f" flatShading />
        </mesh>

        {RAMPS.map((ramp, index) => (
          <group
            key={index}
            position={ramp.entryPosition}
            rotation={[0, ramp.yaw, 0]}
          >
            <group rotation={[ramp.pitch, 0, 0]}>
              <mesh
                position={[
                  0,
                  -RAMP_THICKNESS / 2,
                  -RAMP_LENGTH / 2,
                ]}
                castShadow
                receiveShadow
              >
                <boxGeometry
                  args={[RAMP_WIDTH, RAMP_THICKNESS, RAMP_LENGTH]}
                />
                <meshStandardMaterial color="#94a3b8" flatShading />
              </mesh>
            </group>
          </group>
        ))}

        {LANDMARKS.map((landmark) => {
          const isNearby = landmark.id === nearbyLandmarkId

          return (
            <group key={landmark.id}>
              {landmark.id !== 'welcome' && (
                <PathSegment to={landmark.position} />
              )}
              <Landmark landmark={landmark} />
              <mesh
                position={[
                  landmark.position[0],
                  0.44 * WORLD_SCALE,
                  landmark.position[2],
                ]}
                rotation={[-Math.PI / 2, 0, 0]}
              >
                <ringGeometry
                  args={[landmark.radius * 0.72, landmark.radius * 0.86, 32]}
                />
                <meshStandardMaterial
                  color={landmark.color}
                  emissive={landmark.color}
                  emissiveIntensity={isNearby ? 1.4 : 0.35}
                  transparent
                  opacity={isNearby ? 0.95 : 0.5}
                />
              </mesh>
            </group>
          )
        })}
      </group>
      <PlayerVehicle onNearbyChange={onNearbyChange} />
    </>
  )
}
