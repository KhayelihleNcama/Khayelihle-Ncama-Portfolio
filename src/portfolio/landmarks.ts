import { WORLD_SCALE } from './worldScale'

export type LandmarkData = {
  id: string
  label: string
  summary: string
  position: [number, number, number]
  color: string
  radius: number
  ctaLabel?: string
  ctaHref?: string
}

export const LANDMARKS: LandmarkData[] = [
  {
    id: 'welcome',
    label: 'Welcome House',
    summary: 'Creative developer focused on interactive web experiences, 3D graphics, and clean frontend engineering.',
    position: [0, 0.9 * WORLD_SCALE, 0],
    color: '#f59e0b',
    radius: 2.0 * WORLD_SCALE,
  },
  {
    id: 'lab',
    label: 'Developer Lab',
    summary: 'Core stack: TypeScript, React, Three.js, React Three Fiber, Blender, and modern CSS.',
    position: [-3.2 * WORLD_SCALE, 0.8 * WORLD_SCALE, -1.5 * WORLD_SCALE],
    color: '#38bdf8',
    radius: 1.9 * WORLD_SCALE,
  },
  {
    id: 'projects',
    label: 'Project Gallery',
    summary: 'Explore featured builds, interactive prototypes, and source repositories.',
    position: [3.2 * WORLD_SCALE, 0.8 * WORLD_SCALE, -1.2 * WORLD_SCALE],
    color: '#a78bfa',
    radius: 1.9 * WORLD_SCALE,
    ctaLabel: 'View GitHub',
    ctaHref: 'https://github.com/KhayelihleNcama/',
  },
  {
    id: 'learning',
    label: 'Learning Centre',
    summary: 'Currently diving deeper into real-time 3D physics, shaders, and web performance.',
    position: [-2.4 * WORLD_SCALE, 0.8 * WORLD_SCALE, 2.8 * WORLD_SCALE],
    color: '#34d399',
    radius: 1.9 * WORLD_SCALE,
  },
  {
    id: 'contact',
    label: 'Communication Tower',
    summary: 'Open to collaborations, creative dev work, and interesting conversations.',
    position: [2.6 * WORLD_SCALE, 1.4 * WORLD_SCALE, 2.6 * WORLD_SCALE],
    color: '#fb7185',
    radius: 2.0 * WORLD_SCALE,
    ctaLabel: 'Send an Email',
    ctaHref: 'mailto:hello@example.com',
  },
]
