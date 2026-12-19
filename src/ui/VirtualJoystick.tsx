import { useRef, useState } from 'react'
import { driveInput } from '../portfolio/driveControls'

const MAX_RADIUS = 42

export function VirtualJoystick() {
  const baseRef = useRef<HTMLDivElement>(null)
  const [knob, setKnob] = useState({ x: 0, y: 0 })
  const activePointerId = useRef<number | null>(null)

  const updateFromPointer = (clientX: number, clientY: number) => {
    const el = baseRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    const cx = rect.left + rect.width / 2
    const cy = rect.top + rect.height / 2

    let dx = clientX - cx
    let dy = clientY - cy
    const dist = Math.hypot(dx, dy)

    if (dist > MAX_RADIUS) {
      const scale = MAX_RADIUS / dist
      dx *= scale
      dy *= scale
    }

    setKnob({ x: dx, y: dy })
    const deadzone = (value: number) => (Math.abs(value) < 0.05 ? 0 : value)
    driveInput.steer = deadzone(-dx / MAX_RADIUS)
    driveInput.throttle = deadzone(-dy / MAX_RADIUS)
  }

  const resetStick = () => {
    activePointerId.current = null
    setKnob({ x: 0, y: 0 })
    driveInput.steer = 0
    driveInput.throttle = 0
    driveInput.joystickActive = false
  }

  return (
    <div
      ref={baseRef}
      className="virtual-joystick"
      aria-label="Virtual driving joystick"
      onPointerDown={(e) => {
        e.preventDefault()
        e.currentTarget.setPointerCapture(e.pointerId)
        activePointerId.current = e.pointerId
        driveInput.joystickActive = true
        updateFromPointer(e.clientX, e.clientY)
      }}
      onPointerMove={(e) => {
        if (activePointerId.current !== e.pointerId) return
        updateFromPointer(e.clientX, e.clientY)
      }}
      onPointerUp={resetStick}
      onPointerCancel={resetStick}
      onLostPointerCapture={resetStick}
    >
      <div
        className="virtual-joystick-knob"
        style={{ transform: `translate(${knob.x}px, ${knob.y}px)` }}
      />
    </div>
  )
}
