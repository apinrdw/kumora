declare global {
  interface Window {
    // The starting frequency of each note the page played, in Hz.
    __notes?: Array<number>
  }
}

// Stands in for WebAudio: each note the page plays is written down by its
// starting frequency. A sound's first note names its side (`BUY_FIRST_NOTE`).
// As in a browser, a context starts suspended until the page's click resumes
// it.
export const recordNotes = () => {
  const notes: Array<number> = []
  window.__notes = notes
  const param = (record?: (hz: number) => void) => ({
    setValueAtTime: (value: number) => record?.(value),
    exponentialRampToValueAtTime: () => undefined,
  })
  const node = <T extends object>(fields: T) => ({
    ...fields,
    connect: <N>(next: N) => next,
  })
  class RecordingAudioContext {
    state = "suspended"
    currentTime = 0
    destination = {}
    resume = () => {
      this.state = "running"
      return Promise.resolve()
    }
    createOscillator = () =>
      node({
        type: "sine",
        frequency: param((hz) => notes.push(hz)),
        start: () => undefined,
        stop: () => undefined,
      })
    createGain = () => node({ gain: param() })
  }
  window.AudioContext = RecordingAudioContext as unknown as typeof AudioContext
}
// A buy's first note, as `NOTES.buy` in
// apps/dashboard/src/components/market-live/sweep-alert-sound.ts.
export const BUY_FIRST_NOTE = 1047
