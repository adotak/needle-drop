// Sound: the song itself, plus a little vinyl crackle underneath.

export const TURN = 200;    // degrees per second at 33⅓ rpm

export class Player extends EventTarget {
  at = 0;                   // seconds into the song
  length = 30;
  playing = false;

  // Browsers only allow sound after a click, so this is called from one.
  wake() {
    this.ready ??= this.#build();
    this.audio.resume();
    return this.ready;
  }

  async #build() {
    this.audio = new AudioContext();
    await this.audio.audioWorklet.addModule("/static/scratch-worklet.js");
    this.node = new AudioWorkletNode(this.audio, "scratch", { outputChannelCount: [2] });
    this.node.connect(this.audio.destination);
    this.node.port.onmessage = ({ data }) => {
      if (data.ended) this.dispatchEvent(new Event("ended"));
      else if (!this.loading) this.at = data.at;
    };
    this.crackle = this.audio.createGain();
    this.crackle.gain.value = 0;
    this.crackle.connect(this.audio.destination);
    const noise = this.audio.createBufferSource();
    noise.buffer = makeCrackle(this.audio);
    noise.loop = true;
    noise.connect(this.crackle);
    noise.start();
  }

  async fetchSong(url) {
    const answer = await fetch(url);
    if (!answer.ok) throw new Error(`Preview answered ${answer.status}`);
    return this.audio.decodeAudioData(await answer.arrayBuffer());
  }

  load(song) {
    const channels = Array.from({ length: song.numberOfChannels }, (_, i) => song.getChannelData(i).slice());
    this.length = song.duration;
    this.at = 0;
    this.node.port.postMessage({ load: channels }, channels.map(c => c.buffer));
  }

  play() { this.playing = true; this.spin(1); this.#hiss(0.05, 0.4); }
  stop() { this.playing = false; if (this.node) { this.spin(0); this.#hiss(0, 0.2); } }
  needle() { this.#hiss(0.5, 0.02); }           // the thump as the needle lands
  spin(speed, hand = false) { this.node.port.postMessage({ speed, hand }); }
  seek(seconds) { this.at = Math.max(0, Math.min(this.length - 0.1, seconds)); this.node.port.postMessage({ seek: this.at }); }

  #hiss(volume, time) {
    this.crackle.gain.cancelScheduledValues(this.audio.currentTime);
    this.crackle.gain.setTargetAtTime(volume, this.audio.currentTime, time);
  }
}

function makeCrackle(audio) {
  const rate = audio.sampleRate, buffer = audio.createBuffer(1, rate * 3, rate), out = buffer.getChannelData(0);
  let smooth = 0;
  for (let i = 0; i < out.length; i++) {
    smooth += (Math.random() * 2 - 1 - smooth) * 0.2;
    out[i] = smooth * 0.05;
  }
  for (let pop = 0; pop < 45; pop++) {
    const start = Math.floor(Math.random() * (out.length - 200)), loud = Math.random() ** 3 * 0.9 + 0.08;
    for (let i = 0; i < 120; i++) out[start + i] += (Math.random() * 2 - 1) * loud * Math.exp(-i / 18);
  }
  return buffer;
}
