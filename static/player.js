// Sound: the song itself, plus a little vinyl crackle underneath.

export const TURN = 200;    // degrees per second at 33⅓ rpm

export class Player extends EventTarget {
  at = 0;                   // seconds into the song
  length = 30;
  playing = false;
  canScratch = true;
  rate = 1;                 // the speed fader: 1 = 33⅓ rpm
  #volume = 0.85;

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
    this.out = this.audio.createGain();
    this.out.gain.value = this.#volume;
    this.wall = this.audio.createBiquadFilter();    // muffles the song, like a wall would
    this.wall.type = "lowpass";
    this.wall.frequency.value = 20000;
    this.node.connect(this.wall);
    this.wall.connect(this.out);
    this.ear = this.audio.createAnalyser();         // so that the page can move to the music
    this.ear.fftSize = 1024;
    this.ear.smoothingTimeConstant = 0.55;
    this.heard = new Uint8Array(this.ear.frequencyBinCount);
    this.wall.connect(this.ear);
    this.out.connect(this.audio.destination);
    this.node.port.onmessage = ({ data }) => {
      if (data.ended) this.dispatchEvent(new Event("ended"));
      else if (!this.loading) this.at = data.at;
    };
    this.crackle = this.audio.createGain();
    this.crackle.gain.value = 0;
    this.crackle.connect(this.out);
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

  // How loud each of `count` groups of notes is right now, low to high, 0..1.
  bands(count) {
    if (!this.ear || !this.playing) return null;
    this.ear.getByteFrequencyData(this.heard);
    const out = this.levels ??= new Float32Array(count), peak = this.peaks ??= new Float32Array(count).fill(90);
    for (let i = 0; i < count; i++) {
      const from = Math.floor(1.6 ** i), to = Math.max(from + 1, Math.floor(1.6 ** (i + 1)));
      let top = 0;
      for (let k = from; k < to && k < this.heard.length; k++) top = Math.max(top, this.heard[k]);
      // Measured against how loud it usually gets, so quiet songs move too.
      peak[i] = Math.max(60, top, peak[i] * 0.998);
      out[i] = Math.max(0, top / peak[i] * 2.2 - 1.2);
    }
    return out;
  }

  play() { this.playing = true; this.spin(this.rate); this.#hiss(0.05, 0.4); }
  stop() { this.playing = false; if (this.node) { this.spin(0); this.#hiss(0, 0.2); } }
  needle() { this.#hiss(0.5, 0.02); }           // the thump as the needle lands
  spin(speed, hand = false) { this.node.port.postMessage({ speed, hand }); }
  seek(seconds) { this.at = Math.max(0, Math.min(this.length - 0.1, seconds)); this.node.port.postMessage({ seek: this.at }); }

  setRate(rate) { this.rate = rate; if (this.playing) this.spin(rate); }
  setVolume(volume) { this.#volume = volume; this.out?.gain.setTargetAtTime(volume, this.audio.currentTime, 0.02); }

  muffle(on) {
    if (!this.wall) return;
    const now = this.audio.currentTime;
    this.wall.frequency.cancelScheduledValues(now);
    this.wall.frequency.setTargetAtTime(on ? 240 : 20000, now, on ? 0.12 : 0.05);
    this.wall.Q.setTargetAtTime(on ? 4 : 0.7, now, 0.1);
  }

  #hiss(volume, time) {
    this.crackle.gain.cancelScheduledValues(this.audio.currentTime);
    this.crackle.gain.setTargetAtTime(volume, this.audio.currentTime, time);
  }
}

// The song's loudness over time, 0..1, `perSecond` numbers for each second.
export function loudness(song, perSecond) {
  const data = song.getChannelData(0), step = Math.floor(song.sampleRate / perSecond), out = [];
  for (let start = 0; start + step <= data.length; start += step) {
    let sum = 0;
    for (let i = start; i < start + step; i += 4) sum += data[i] ** 2;
    out.push(Math.sqrt(sum / (step / 4)));
  }
  const most = out.reduce((a, b) => Math.max(a, b), 1e-6);
  return out.map(v => v / most);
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
