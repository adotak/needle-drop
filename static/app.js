// Ties it together: what's playing, the page's colours and the crate's search box.

import { Camera } from "/static/camera.js";
import { Deck } from "/static/deck.js";
import { Player, loudness } from "/static/player.js";
import { Shelf } from "/static/shelf.js";
import { drawTitle, setTitle } from "/static/title.js";

const $ = id => document.getElementById(id);
const wait = ms => new Promise(done => setTimeout(done, ms));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

let current = null;         // the album on the turntable
let song = null;
let turn = 0;               // goes up with every new song, so slow older ones give up
let recent = [];            // songs already played from this album

const player = new Player();
const deck = new Deck(player, setPlaying);
const camera = new Camera(id => putOn(id, true), () => current?.id);
const shelf = new Shelf((id, box) => { player.wake(); if (id !== current?.id) putOn(id, false, box); });

$("open").onclick = () => { player.wake(); camera.open(); };
$("file").onchange = () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (file) { player.wake(); camera.usePhoto(file); }
};

// ---------- playing an album ----------

async function putOn(id, fromCamera = false, box = null) {
  const mine = ++turn, stale = () => mine !== turn;
  current = { id };
  song = null;
  recent = [];
  player.stop();
  deck.lift();
  deck.takeOff();
  const awake = player.wake();
  shelf.mark(id);
  shelf.bring(id);
  $("controls").hidden = true;

  const art = `url(/api/cover/${id})`;
  const info = fetch(`/api/album/${id}`).then(r => { if (!r.ok) throw new Error(`Album answered ${r.status}`); return r.json(); });
  info.catch(() => {});     // reported below, after the animation
  if (fromCamera) box = await camera.pullRecord(art);
  if (stale()) return;
  await deck.flyIn(art, box);
  if (stale()) return;
  const known = albums.find(a => a.id === id);
  if (known) await dress(known);
  if (stale()) return;
  $("tips").hidden = true;
  $("songs").replaceChildren();

  try {
    const album = await info;
    await awake;
    if (stale()) return;
    current = album;
    if (!known) await dress(album);
    $("songs").replaceChildren(...album.songs.map(s => {
      const li = document.createElement("li"), button = document.createElement("button");
      button.textContent = s.title;
      button.dataset.song = s.id;
      button.onclick = () => playSong(s);
      li.append(button);
      return li;
    }));
    if (!calm) [...$("songs").children].slice(0, 24).forEach((li, i) => li.animate(
      [{ transform: "scaleY(0)", transformOrigin: "top" }, { transform: "none", transformOrigin: "top" }],
      { duration: 260, delay: i * 28, fill: "backwards", easing: "cubic-bezier(.2, .9, .3, 1.2)" }));
    if (!album.songs.length) return $("by").textContent = `${album.artist}. Apple has no previews for this one.`;
    $("controls").hidden = false;
    playSong(pick());
  } catch (e) {
    console.error(e);
    if (stale()) return;
    current = null;         // so that picking it again tries again
    $("by").textContent = "Couldn't get the songs from Apple. Check your internet, then pick the album from the crate.";
  }
}

// A random song, but not one we've just heard.
function pick() {
  let left = current.songs.filter(s => !recent.includes(s.id));
  if (!left.length) { recent = song ? [song.id] : []; left = current.songs.filter(s => !recent.includes(s.id)); }
  if (!left.length) left = current.songs;
  return left[Math.floor(Math.random() * left.length)];
}

async function playSong(next, skips = 0) {
  const mine = ++turn, album = current;
  song = next;
  recent.push(next.id);
  player.stop();
  deck.lift();
  deck.loaded = false;
  deck.showPower(false);
  for (const b of $("songs").querySelectorAll("button"))
    b.dataset.song === next.id ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current");
  // Keep the playing song in sight, by scrolling only the list and not the page.
  const list = $("songs"), row = list.querySelector("[aria-current]"), end = row.offsetTop + row.offsetHeight;
  if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight;
  if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
  $("by").textContent = `${album.artist}${album.year ? `, ${album.year}` : ""}. Playing ${next.title}.`;
  $("apple").href = next.link ?? album.link ?? "https://music.apple.com";
  try {
    const [sound] = await Promise.all([player.fetchSong(`/api/preview/${album.id}/${next.id}`), wait(calm ? 0 : 450)]);
    if (mine !== turn) return;
    player.load(sound);
    deck.pressGroove(loudness(sound, 60), sound.duration);
    deck.loaded = true;
    await deck.drop();
    if (mine !== turn) return;
    player.needle();
    setPlaying(true);
  } catch (e) {
    console.error(e);
    if (mine !== turn) return;
    if (skips < 2 && album.songs.length > 1) return playSong(pick(), skips + 1);
    $("by").textContent = `${album.artist}. The preview for ${next.title} didn't load. Try another song.`;
  }
}

async function setPlaying(on) {
  if (!deck.loaded) return;
  if (on && !deck.needleDown) {
    const mine = turn;
    await deck.drop();
    if (mine !== turn || !deck.needleDown) return;
    player.needle();
  }
  on ? player.play() : player.stop();
  deck.showPower(on);
}
player.addEventListener("ended", () => { if (current?.songs?.length) playSong(pick()); });
$("another").onclick = () => playSong(pick());

// ---------- the page's colours ----------

// Resolves once the new colours and title are in place.
async function dress({ title, artist, year, colors }) {
  const root = document.documentElement, box = $("platter").getBoundingClientRect();
  const change = () => {
    for (const [name, value] of Object.entries(colors)) root.style.setProperty(`--${name}`, value);
    setTitle(title);
    $("by").textContent = `${artist}${year ? `, ${year}` : ""}`;
    document.title = `${title}, Needle Drop`;
  };
  if (calm || !document.startViewTransition || document.hidden) return change();
  // The new colours spread out from under the record that just landed.
  root.style.setProperty("--x", `${box.left + box.width / 2}px`);
  root.style.setProperty("--y", `${box.top + box.height / 2}px`);
  const spread = document.startViewTransition(change);
  spread.ready.catch(() => {});     // skipped when another album comes quickly
  spread.finished.catch(() => {});
  await spread.updateCallbackDone;
}

// ---------- the crate ----------

let albums = [], version = -1, waitingFor = null, note = "";

async function refresh() {
  let state = null;
  try {
    state = await (await fetch(`/api/crate?since=${version}`)).json();
    version = state.version;
    if (state.albums) { albums = state.albums; showAlbums(); }
    if (waitingFor && state.lastDig?.term === waitingFor) {
      const { term, added } = state.lastDig;
      waitingFor = null;
      note = added ? `Added ${added} from "${term}".` : `Nothing new found for "${term}".`;
      setTimeout(() => { note = ""; }, 8000);
    }
    $("count").textContent = note || state.error || (waitingFor ? `Looking for "${waitingFor}"...`
      : `${albums.length} albums it can recognise${state.busy ? ", still adding more" : ""}`);
  } catch { $("count").textContent = "The app isn't answering."; }
  setTimeout(refresh, state?.busy || waitingFor || note ? 1500 : 6000);
}

function showAlbums() {
  const words = $("term").value.toLowerCase().split(/\s+/).filter(Boolean);
  shelf.show(albums.filter(a => words.every(w => `${a.title} ${a.artist}`.toLowerCase().includes(w))),
    albums.length ? "Not in the crate yet. Press Add to crate to look it up."
      : "The first covers are on their way. This takes a few seconds.");
}

$("term").oninput = () => { showAlbums(); shelf.centre(); };
$("surprise").onclick = () => { player.wake(); shelf.surprise(); };
$("dig").onsubmit = async e => {
  e.preventDefault();
  const term = $("term").value.trim();
  if (!term) return $("term").focus();
  waitingFor = term;
  $("count").textContent = `Looking for "${term}"...`;
  await fetch("/api/dig", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ term }) }).catch(() => {});
};

// ---------- the start screen ----------

// It leans toward your pointer...
$("stage").addEventListener("pointermove", e => {
  if (calm || $("invite").hidden) return;
  const box = $("stage").getBoundingClientRect();
  $("demo").style.setProperty("--ry", `${((e.clientX - box.left) / box.width - 0.5) * 50}deg`);
  $("demo").style.setProperty("--rx", `${((e.clientY - box.top) / box.height - 0.5) * -34}deg`);
});

// ...and acts out what the app does: a cover comes up, the frame closes on it.
async function demo() {
  for (let i = 0; !calm; i++) {
    await wait(700);
    $("finder").className = "lock";
    await wait(1900);
    if ($("invite").hidden || document.hidden || !albums.length) continue;
    const next = albums[(i * 7) % albums.length], art = `url(/api/cover/${next.id})`;
    const ahead = new Image();
    ahead.src = `/api/cover/${next.id}`;
    try { await ahead.decode(); } catch { continue; }
    $("finder").className = "";
    const old = $("card").cloneNode();
    old.removeAttribute("id");
    old.className = "oldcard";
    $("card").before(old);
    $("card").style.setProperty("--art", art);
    $("demo").querySelector(".disc").style.setProperty("--art", art);
    $("card").animate([{ transform: "translateX(150%) rotate(16deg)" }, { transform: "none" }], { duration: 480, easing: "cubic-bezier(.2, .9, .3, 1.1)" })
      .finished.then(() => old.remove());
  }
}

function frame(now) {
  camera.draw(now);
  deck.draw();
  shelf.draw();
  drawTitle(now, player);
  requestAnimationFrame(frame);
}

setTitle("Needle Drop");
refresh();
demo();
requestAnimationFrame(frame);
