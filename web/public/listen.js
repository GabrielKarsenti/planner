// Passes the microphone's sound on in quarter seconds. It runs beside the page, so a busy page loses nothing.
registerProcessor('listen', class extends AudioWorkletProcessor {
  constructor() { super(); this.kept = new Float32Array(Math.round(sampleRate / 4)); this.n = 0 }
  process([input]) {
    const sound = input[0]
    if (sound) for (const x of sound) { this.kept[this.n++] = x; if (this.n === this.kept.length) { this.port.postMessage(this.kept.slice()); this.n = 0 } }
    return true
  }
})
