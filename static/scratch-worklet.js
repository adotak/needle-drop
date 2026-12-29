// Plays a song the way a record does: at whatever speed the disc is turning,
// backwards included. Runs on the browser's audio thread.
class Scratch extends AudioWorkletProcessor {
  constructor() {
    super();
    this.channels = null;
    this.at = 0;            // position in samples. Everything on screen follows this.
    this.speed = 0;         // 1 = normal, 0 = stopped, -1 = backwards
    this.target = 0;
    this.grip = 0;          // how quickly speed reaches target
    this.blocks = 0;
    this.port.onmessage = ({ data }) => {
      if (data.load) { this.channels = data.load; this.at = 0; this.speed = 0; this.target = 0; this.ended = false; }
      if (data.seek !== undefined) { this.at = data.seek * sampleRate; this.ended = false; }
      if (data.speed !== undefined) {
        this.target = data.speed;
        this.playing = !data.hand && data.speed > 0;
        // A hand grabs the disc at once. The motor needs a moment.
        this.grip = 1 - Math.exp(-1 / (sampleRate * (data.hand ? 0.012 : 0.13)));
      }
    };
  }

  process(_, [out]) {
    if (!this.channels) return true;
    const end = this.channels[0].length - 2;
    for (let i = 0; i < out[0].length; i++) {
      this.speed += (this.target - this.speed) * this.grip;
      this.at = Math.min(end, Math.max(0, this.at + this.speed));
      const whole = Math.floor(this.at), part = this.at - whole;
      // Fade as the disc stops, or a held record would hum.
      const volume = Math.min(1, Math.abs(this.speed) * 4);
      for (let c = 0; c < out.length; c++) {
        const song = this.channels[Math.min(c, this.channels.length - 1)];
        out[c][i] = (song[whole] + (song[whole + 1] - song[whole]) * part) * volume;
      }
    }
    if (++this.blocks % 5 === 0) this.port.postMessage({ at: this.at / sampleRate, speed: this.speed });
    if (this.at >= end && !this.ended && this.playing) {
      this.ended = true;
      this.port.postMessage({ ended: true });
    }
    return true;
  }
}
registerProcessor("scratch", Scratch);
