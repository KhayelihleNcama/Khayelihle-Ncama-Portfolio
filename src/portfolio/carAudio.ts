export const MUTE_STORAGE_KEY = 'portfolio:carAudio:muted:v1'

function readStoredMute(): boolean {
  if (typeof window === 'undefined') return false

  try {
    return window.localStorage.getItem(MUTE_STORAGE_KEY) === 'true'
  } catch (error) {
    console.warn('Could not read the saved audio preference.', error)
    return false
  }
}

function writeStoredMute(muted: boolean): void {
  if (typeof window === 'undefined') return

  try {
    window.localStorage.setItem(MUTE_STORAGE_KEY, String(muted))
  } catch (error) {
    console.warn('Could not save the audio preference.', error)
  }
}

class CarAudio {
  private ctx: AudioContext | null = null
  private engineOsc: OscillatorNode | null = null
  private engineGain: GainNode | null = null
  private muted = readStoredMute()

  unlock() {
    if (typeof window === 'undefined') return
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
      if (!AudioCtx) return
      this.ctx = new AudioCtx()

      this.engineOsc = this.ctx.createOscillator()
      this.engineOsc.type = 'sawtooth'
      this.engineOsc.frequency.value = 55

      const filter = this.ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 240

      this.engineGain = this.ctx.createGain()
      this.engineGain.gain.value = 0.0001

      this.engineOsc.connect(filter)
      filter.connect(this.engineGain)
      this.engineGain.connect(this.ctx.destination)
      this.engineOsc.start()
    }
    if (this.ctx.state === 'suspended') {
      void this.ctx.resume()
    }
  }

  setMuted(muted: boolean, options?: { persist?: boolean }) {
    this.muted = muted
    if (options?.persist !== false) {
      writeStoredMute(muted)
    }
    if (this.engineGain && this.ctx) {
      this.engineGain.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05)
    }
  }

  applyExternalMute(muted: boolean): boolean {
    this.setMuted(muted, { persist: false })
    return this.muted
  }

  toggleMute(): boolean {
    this.unlock()
    this.setMuted(!this.muted)
    return this.muted
  }

  isMuted() {
    return this.muted
  }

  updateEngine(speedRatio: number, boosting: boolean) {
    if (!this.ctx || !this.engineOsc || !this.engineGain) return
    const now = this.ctx.currentTime
    if (this.muted) {
      this.engineGain.gain.setTargetAtTime(0.0001, now, 0.05)
      return
    }
    const clamped = Math.max(0, Math.min(1.4, speedRatio))
    const targetFreq = 52 + clamped * 95 + (boosting ? 28 : 0)
    const targetGain = 0.015 + clamped * 0.035 + (boosting ? 0.015 : 0)
    this.engineOsc.frequency.setTargetAtTime(targetFreq, now, 0.06)
    this.engineGain.gain.setTargetAtTime(targetGain, now, 0.08)
  }

  playHonk() {
    this.unlock()
    if (!this.ctx || this.muted) return
    const now = this.ctx.currentTime

    const oscA = this.ctx.createOscillator()
    const oscB = this.ctx.createOscillator()
    const gain = this.ctx.createGain()

    oscA.type = 'triangle'
    oscB.type = 'sawtooth'
    oscA.frequency.setValueAtTime(420, now)
    oscB.frequency.setValueAtTime(525, now)

    gain.gain.setValueAtTime(0.0001, now)
    gain.gain.linearRampToValueAtTime(0.08, now + 0.02)
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.24)

    oscA.connect(gain)
    oscB.connect(gain)
    gain.connect(this.ctx.destination)

    oscA.start(now)
    oscB.start(now)
    oscA.stop(now + 0.25)
    oscB.stop(now + 0.25)
  }
}

export const carAudio = new CarAudio()
