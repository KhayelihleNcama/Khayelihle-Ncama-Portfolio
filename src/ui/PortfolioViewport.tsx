import { Canvas } from '@react-three/fiber'
import { Physics } from '@react-three/rapier'
import { useCallback, useEffect, useRef, useState } from 'react'
import { carAudio, MUTE_STORAGE_KEY } from '../portfolio/carAudio'
import { driveInput } from '../portfolio/driveControls'
import { portfolioProfile } from '../portfolio/profile'
import { LANDMARKS, type LandmarkData } from '../portfolio/landmarks'
import { WORLD_GRAVITY, WORLD_SCALE } from '../portfolio/worldScale'
import { FloatingIslandScene } from './FloatingIslandScene'
import { VirtualJoystick } from './VirtualJoystick'

function getParkingSpot(item: LandmarkData) {
  const [landmarkX, , landmarkZ] = item.position
  const distance = Math.hypot(landmarkX, landmarkZ)
  const directionX = distance > 0.001 ? landmarkX / distance : 0
  const directionZ = distance > 0.001 ? landmarkZ / distance : 1
  const standoff = item.radius + 0.8 * WORLD_SCALE
  const x = distance > 0.001 ? landmarkX + directionX * standoff : 0
  const z = distance > 0.001 ? landmarkZ + directionZ * standoff : standoff
  const yaw = Math.atan2(x - landmarkX, z - landmarkZ)

  return { x, z, yaw }
}

export function PortfolioViewport() {
  const viewportRef = useRef<HTMLElement>(null)
  const modalCloseRef = useRef<HTMLButtonElement>(null)
  const wasLandmarkOpen = useRef(false)
  const [nearbyLandmark, setNearbyLandmark] = useState<LandmarkData | null>(null)
  const [activeLandmark, setActiveLandmark] = useState<LandmarkData | null>(null)
  const [menuOpen, setMenuOpen] = useState(false)
  const [muted, setMuted] = useState(() => carAudio.isMuted())
  const [touchBoostActive, setTouchBoostActive] = useState(false)
  const [touchDriftActive, setTouchDriftActive] = useState(false)
  const [isTouchControls, setIsTouchControls] = useState(() => {
    if (typeof window === 'undefined') return false
    return window.matchMedia(
      '(hover: none) and (pointer: coarse), (max-width: 768px)',
    ).matches
  })
  const [physicsDebug, setPhysicsDebug] = useState(() => {
    if (typeof window === 'undefined') return false
    return new URLSearchParams(window.location.search).get('debugPhysics') === '1'
  })

  const handleToggleMute = useCallback(() => {
    setMuted(carAudio.toggleMute())
  }, [])

  const focusDrivingViewport = useCallback(() => {
    viewportRef.current?.focus({ preventScroll: true })
  }, [])

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      const isEditableTarget =
        target instanceof HTMLElement &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)

      if (event.code === 'KeyB') {
        if (
          event.repeat ||
          event.metaKey ||
          event.ctrlKey ||
          event.altKey ||
          isEditableTarget ||
          activeLandmark
        ) {
          return
        }
        setPhysicsDebug((previous) => !previous)
      } else if (event.code === 'KeyR' && !event.repeat && !activeLandmark) {
        if (isEditableTarget) return
        event.preventDefault()
        driveInput.resetRequested = true
        driveInput.teleportTo = null
        driveInput.throttle = 0
        driveInput.steer = 0
        driveInput.boost = false
        driveInput.drift = false
        driveInput.joystickActive = false
        setTouchBoostActive(false)
        setTouchDriftActive(false)
        setMenuOpen(false)
        focusDrivingViewport()
      } else if (event.code === 'KeyL' && !event.repeat) {
        event.preventDefault()
        handleToggleMute()
      } else if (
        event.code === 'Enter' &&
        nearbyLandmark &&
        !activeLandmark
      ) {
        event.preventDefault()
        setActiveLandmark(nearbyLandmark)
      } else if (event.code === 'Escape' && activeLandmark) {
        event.preventDefault()
        setActiveLandmark(null)
      } else if (event.code === 'Escape' && menuOpen) {
        event.preventDefault()
        setMenuOpen(false)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [
    nearbyLandmark,
    activeLandmark,
    menuOpen,
    handleToggleMute,
    focusDrivingViewport,
  ])

  useEffect(() => {
    driveInput.controlsPaused = Boolean(activeLandmark)
    if (activeLandmark) {
      driveInput.throttle = 0
      driveInput.steer = 0
      driveInput.boost = false
      driveInput.drift = false
      driveInput.joystickActive = false
      wasLandmarkOpen.current = true
      modalCloseRef.current?.focus()
    } else if (wasLandmarkOpen.current) {
      wasLandmarkOpen.current = false
      focusDrivingViewport()
    }

    return () => {
      driveInput.controlsPaused = false
    }
  }, [activeLandmark, focusDrivingViewport])

  useEffect(() => {
    const touchMode = window.matchMedia(
      '(hover: none) and (pointer: coarse), (max-width: 768px)',
    )
    const syncTouchMode = () => {
      setIsTouchControls(touchMode.matches)
      if (touchMode.matches) return

      driveInput.throttle = 0
      driveInput.steer = 0
      driveInput.boost = false
      driveInput.drift = false
      driveInput.joystickActive = false
      setTouchBoostActive(false)
      setTouchDriftActive(false)
    }

    touchMode.addEventListener('change', syncTouchMode)
    return () => touchMode.removeEventListener('change', syncTouchMode)
  }, [])

  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      let localStorageArea: Storage
      try {
        localStorageArea = window.localStorage
      } catch (error) {
        console.warn('Could not access local storage for audio sync.', error)
        return
      }

      if (event.storageArea && event.storageArea !== localStorageArea) return
      if (event.key !== null && event.key !== MUTE_STORAGE_KEY) return

      const nextMuted = event.newValue === 'true'
      setMuted(carAudio.applyExternalMute(nextMuted))
    }

    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  return (
    <main
      ref={viewportRef}
      className="portfolio-viewport"
      tabIndex={0}
    >
      <Canvas
        shadows
        dpr={[1, 2]}
        camera={{ position: [0, 5.5, 11], fov: 48 }}
        gl={{ antialias: true }}
      >
        <color attach="background" args={['#141824']} />
        <fog
          attach="fog"
          args={['#141824', 16 * WORLD_SCALE, 42 * WORLD_SCALE]}
        />
        <ambientLight intensity={0.65} />
        <directionalLight
          position={[7 * WORLD_SCALE, 11 * WORLD_SCALE, 6 * WORLD_SCALE]}
          intensity={1.6}
          castShadow
          shadow-mapSize={[1024, 1024]}
        />
        <Physics
          gravity={[0, -WORLD_GRAVITY, 0]}
          timeStep={1 / 60}
          debug={physicsDebug}
        >
          <FloatingIslandScene
            nearbyLandmarkId={nearbyLandmark?.id ?? null}
            onNearbyChange={setNearbyLandmark}
          />
        </Physics>
      </Canvas>

      <div className="portfolio-bottom-dock">
        {nearbyLandmark && !activeLandmark && (
          <button
            type="button"
            className="landmark-prompt"
            onMouseDown={(event) => event.preventDefault()}
            onClick={(event) => {
              event.currentTarget.blur()
              setActiveLandmark(nearbyLandmark)
            }}
          >
            <strong>Enter</strong> / Tap to inspect{' '}
            <span>{nearbyLandmark.label}</span>
          </button>
        )}
        <div className="portfolio-controls-hint">
          <span>
            <strong>WASD / Arrows</strong> Drive
          </span>
          <span>
            <strong>Shift</strong> Boost
          </span>
          <span>
            <strong>Space</strong> Drift
          </span>
          <span>
            <strong>R</strong> Reset game
          </span>
          <span>
            <strong>H</strong> Honk
          </span>
          <span>
            <strong>L</strong> Mute
          </span>
          <span>
            <strong>B</strong> Physics Debug
          </span>
          <span className="gamepad-controls-hint">
            <strong>R2</strong> Drive · <strong>L2</strong> Reverse ·{' '}
            <strong>×</strong> Boost
          </span>
        </div>
        <div className="portfolio-mobile-status" aria-live="polite">
          Wireframes: {physicsDebug ? 'On' : 'Off'} · Reset game: R
        </div>
      </div>

      {activeLandmark && (
        <div
          className="landmark-modal-backdrop"
          onClick={() => setActiveLandmark(null)}
        >
          <article
            className="landmark-modal"
            role="dialog"
            aria-modal="true"
            aria-labelledby="landmark-modal-title"
            onClick={(event) => event.stopPropagation()}
          >
            <h2 id="landmark-modal-title">{activeLandmark.label}</h2>
            <p>{activeLandmark.summary}</p>
            <div className="landmark-modal-actions">
              {activeLandmark.ctaHref && (
                <a
                  href={activeLandmark.ctaHref}
                  target="_blank"
                  rel="noreferrer"
                >
                  {activeLandmark.ctaLabel ?? 'Open'}
                </a>
              )}
              <button
                ref={modalCloseRef}
                type="button"
                autoFocus
                onClick={() => setActiveLandmark(null)}
              >
                Close (Esc)
              </button>
            </div>
          </article>
        </div>
      )}

      {isTouchControls && (
        <>
          <div
            className="touch-thumb-zone touch-thumb-zone--left"
            role="group"
            aria-label="Steering and throttle"
          >
            <VirtualJoystick />
          </div>
          <div
            className="touch-thumb-zone touch-thumb-zone--right"
            role="group"
            aria-label="Driving actions"
          >
            <div className="portfolio-touch-buttons">
              <button
                type="button"
                className={`touch-action-btn${touchBoostActive && !activeLandmark ? ' touch-action-btn--active' : ''}`}
                aria-label="Boost speed"
                aria-pressed={touchBoostActive && !activeLandmark}
                onMouseDown={(event) => event.preventDefault()}
                onPointerDown={(event) => {
                  event.preventDefault()
                  event.currentTarget.setPointerCapture(event.pointerId)
                  driveInput.boost = true
                  setTouchBoostActive(true)
                }}
                onPointerUp={() => {
                  driveInput.boost = false
                  setTouchBoostActive(false)
                }}
                onPointerCancel={() => {
                  driveInput.boost = false
                  setTouchBoostActive(false)
                }}
                onLostPointerCapture={() => {
                  driveInput.boost = false
                  setTouchBoostActive(false)
                }}
                onClick={(event) => {
                  event.currentTarget.blur()
                  focusDrivingViewport()
                }}
              >
                Boost
              </button>
              <button
                type="button"
                className={`touch-action-btn${touchDriftActive && !activeLandmark ? ' touch-action-btn--active' : ''}`}
                aria-label="Drift"
                aria-pressed={touchDriftActive && !activeLandmark}
                onMouseDown={(event) => event.preventDefault()}
                onPointerDown={(event) => {
                  event.preventDefault()
                  event.currentTarget.setPointerCapture(event.pointerId)
                  driveInput.drift = true
                  setTouchDriftActive(true)
                }}
                onPointerUp={() => {
                  driveInput.drift = false
                  setTouchDriftActive(false)
                }}
                onPointerCancel={() => {
                  driveInput.drift = false
                  setTouchDriftActive(false)
                }}
                onLostPointerCapture={() => {
                  driveInput.drift = false
                  setTouchDriftActive(false)
                }}
                onClick={(event) => {
                  event.currentTarget.blur()
                  focusDrivingViewport()
                }}
              >
                Drift
              </button>
              <button
                type="button"
                className="touch-action-btn"
                aria-label="Honk horn"
                onMouseDown={(event) => event.preventDefault()}
                onPointerDown={(event) => {
                  event.preventDefault()
                  carAudio.playHonk()
                }}
                onClick={(event) => {
                  event.currentTarget.blur()
                  focusDrivingViewport()
                }}
              >
                Honk
              </button>
              <button
                type="button"
                className="touch-action-btn"
                aria-label="Reset game"
                onMouseDown={(event) => event.preventDefault()}
                onPointerDown={(event) => {
                  event.preventDefault()
                  driveInput.resetRequested = true
                }}
                onClick={(event) => {
                  event.currentTarget.blur()
                  focusDrivingViewport()
                }}
              >
                Reset Game
              </button>
            </div>
          </div>
        </>
      )}

      <section
        className="portfolio-intro portfolio-intro--compact"
        aria-label="Portfolio introduction"
      >
        <p className="portfolio-eyebrow">Interactive portfolio</p>
        <h1>{portfolioProfile.name}</h1>
        <p>{portfolioProfile.title}</p>
      </section>

      <div className="portfolio-top-actions">
        <button
          type="button"
          className="portfolio-mute-toggle"
          aria-pressed={muted}
          aria-label={muted ? 'Unmute car audio' : 'Mute car audio'}
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.currentTarget.blur()
            handleToggleMute()
            focusDrivingViewport()
          }}
        >
          {muted ? 'Muted' : 'Audio On'}
        </button>

        <button
          type="button"
          className="portfolio-menu-toggle"
          aria-expanded={menuOpen}
          aria-controls="portfolio-drawer"
          onMouseDown={(event) => event.preventDefault()}
          onClick={(event) => {
            event.currentTarget.blur()
            setMenuOpen((open) => !open)
            focusDrivingViewport()
          }}
        >
          {menuOpen ? 'Close' : 'Menu'}
        </button>
      </div>

      {menuOpen && (
        <nav
          id="portfolio-drawer"
          className="portfolio-drawer"
          aria-label="Quick section jump"
        >
          {LANDMARKS.map((landmark) => (
            <button
              key={landmark.id}
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onClick={(event) => {
                event.currentTarget.blur()
                driveInput.teleportTo = getParkingSpot(landmark)
                setActiveLandmark(landmark)
                setMenuOpen(false)
              }}
            >
              {landmark.label}
            </button>
          ))}
        </nav>
      )}
    </main>
  )
}
