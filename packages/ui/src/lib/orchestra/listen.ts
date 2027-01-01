/** The orchestra for the ear: one soft note for each real stroke. Work that overlaps sounds out of tune, and a bell says that somebody needs you. */
const ROOTS = [146.8, 196, 220, 293.7, 329.6, 392, 440, 587.3]
/** More than this in a moment is noise. */
const TOGETHER = 6

export function createListening() {
  const audio = new AudioContext()
  const out = audio.createGain()
  const echo = audio.createDelay(1)
  const back = audio.createGain()
  out.gain.value = 0.5
  echo.delayTime.value = 0.31
  back.gain.value = 0.42
  out.connect(audio.destination)
  out.connect(echo)
  echo.connect(back)
  back.connect(echo)
  back.connect(audio.destination)
  let sounding = 0

  const note = (pitch: number, seconds: number, volume: number, type: OscillatorType, brightness: number, wait = 0) => {
    const at = audio.currentTime + 0.02 + wait
    const tone = audio.createOscillator()
    const level = audio.createGain()
    const filter = audio.createBiquadFilter()
    tone.type = type
    tone.frequency.value = pitch
    filter.frequency.value = brightness
    level.gain.setValueAtTime(0, at)
    level.gain.linearRampToValueAtTime(volume, at + seconds * 0.35)
    level.gain.linearRampToValueAtTime(0, at + seconds)
    tone.connect(filter).connect(level).connect(out)
    tone.start(at)
    tone.stop(at + seconds)
  }

  return {
    /** `voice`: the place of its section, so each project has its own pitch. */
    stroke(voice: number, sour: boolean) {
      if (sounding >= TOGETHER) return
      sounding += 1
      setTimeout(() => (sounding -= 1), 1500)
      const pitch = ROOTS[voice % ROOTS.length]!
      note(pitch, 1.5, 0.03, "sawtooth", 900)
      if (sour) note(pitch * 1.055, 1.5, 0.02, "sawtooth", 900)
    },
    bell() {
      note(1174.7, 1.4, 0.05, "sine", 4000)
      note(880, 1.6, 0.04, "sine", 4000, 0.5)
    },
    close: () => void audio.close(),
  }
}
