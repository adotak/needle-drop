// Guess the cover: a song plays, and you pick the album it's from.
// Uses the previews only. Spotify doesn't allow its music in games.

import { burst } from "/static/eyes.js";
import { $ } from "/static/util.js";

const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const TIME = 15;            // seconds to answer
const RETRY = 4;            // albums to try before giving up on finding a song

const shuffled = list => {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
};

export class Game {
  #round = 0; #streak = 0; #best = 0; #ends = 0; #answer = null; #next = null; #used = []; #picked = null;

  // albums() lists what we have, player plays previews. onPick is called when the game closes,
  // with an album's id if the person wants to hear it, or null.
  constructor(albums, player, onPick) {
    this.albums = albums;
    this.player = player;
    try { this.#best = +localStorage.getItem("best") || 0; } catch {}
    $("gameNext").onclick = () => this.#play();
    $("gameQuit").onclick = () => $("game").close();
    $("gameAlbum").onclick = () => { this.#picked = this.#answer.album.id; $("game").close(); };
    $("game").addEventListener("close", () => {
      this.#round++;
      this.#ends = 0;
      this.#answer = this.#next = null;
      this.player.stop();
      onPick(this.#picked);
      this.#picked = null;
    });
  }

  get open() { return $("game").open; }

  start() {
    this.#streak = 0;
    $("game").showModal();
    this.#play();
  }

  // Chooses four covers by different artists and fetches a song from one of them.
  async #prepare() {
    for (let i = 0; i < RETRY; i++) {
      const artists = new Set(), choices = [];
      for (const album of shuffled(this.albums())) {
        if (choices.length === 4) break;
        if (artists.has(album.artist) || (!choices.length && this.#used.includes(album.id))) continue;
        artists.add(album.artist);
        choices.push(album);
      }
      if (choices.length < 4) throw new Error("The game needs albums by four artists. Wait for more covers to load.");
      const album = choices[0], answer = await fetch(`/api/album/${album.id}`);
      const songs = answer.ok ? (await answer.json()).songs : [];
      if (!songs.length) { this.#used.push(album.id); continue; }
      const song = songs[Math.floor(Math.random() * songs.length)];
      await this.player.wake();
      return { album, song, choices: shuffled(choices), sound: await this.player.fetchSong(`/api/preview/${album.id}/${song.id}`) };
    }
    throw new Error("Couldn't get a song from Apple. Check your internet, then try again.");
  }

  async #play() {
    const mine = ++this.#round, ready = this.#next ?? this.#prepare();
    this.#next = this.#answer = null;
    this.player.stop();
    $("covers").replaceChildren();
    $("gameText").textContent = "Finding a song...";
    $("gameNext").hidden = $("gameAlbum").hidden = true;
    $("gameDisc").classList.remove("on");
    this.#score();
    let round;
    try { round = await ready; } catch (e) {
      if (mine !== this.#round) return;
      $("gameText").textContent = e.message;
      $("gameNext").textContent = "Try again";
      $("gameNext").hidden = false;
      return;
    }
    if (mine !== this.#round || !this.open) return;
    this.#answer = round;
    this.#used = [...this.#used, round.album.id].slice(-30);
    $("gameNext").textContent = "Next song";
    $("gameText").textContent = "Which album is this from?";
    $("covers").replaceChildren(...round.choices.map((album, i) => {
      const button = document.createElement("button"), img = new Image();
      img.src = `/api/cover/${album.id}`;
      img.alt = `${album.title} by ${album.artist}`;
      button.append(img);
      button.onclick = () => this.#guess(album.id);
      if (!reduced) button.animate([{ opacity: 0, transform: "translateY(14px)" }, { opacity: 1, transform: "none" }], { duration: 260, delay: i * 50, fill: "backwards", easing: "ease-out" });
      return button;
    }));
    this.player.load(round.sound);
    this.player.play();
    $("gameDisc").classList.add("on");
    this.#ends = performance.now() + TIME * 1000;
    // Get the next one ready while you think.
    this.#next = this.#prepare();
    this.#next.catch(() => {});
  }

  #guess(id) {
    if (!this.#answer || !this.#ends) return;
    const { album, song } = this.#answer, right = id === album.id;
    this.#ends = 0;
    this.#streak = right ? this.#streak + 1 : 0;
    this.#best = Math.max(this.#best, this.#streak);
    try { localStorage.setItem("best", this.#best); } catch {}
    [...$("covers").children].forEach((button, i) => {
      const its = this.#answer.choices[i].id;
      button.disabled = true;
      button.classList.toggle("right", its === album.id);
      button.classList.toggle("wrong", its === id && !right);
    });
    if (right) {
      const box = $("covers").querySelector(".right").getBoundingClientRect();
      burst(box.left + box.width / 2, box.top + box.height / 2);
    }
    $("gameText").textContent = `${right ? "Yes!" : id ? "Not that one." : "Time's up."} It's ${song.title} by ${album.artist}, from ${album.title}.`;
    this.#score();
    $("gameNext").hidden = $("gameAlbum").hidden = false;
    $("gameNext").focus();
  }

  #score() {
    $("gameScore").textContent = this.#streak ? `${this.#streak} in a row` : this.#best ? `Best: ${this.#best} in a row` : "";
  }

  draw(now) {
    if (!this.#ends) return;
    const left = Math.max(0, (this.#ends - now) / 1000);
    $("gameDisc").style.setProperty("--left", left / TIME);
    if (!left) this.#guess(null);
  }
}
