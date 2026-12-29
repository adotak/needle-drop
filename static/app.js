// Ties it together: what's playing, the page's colours and the crate's search box.

import { Camera } from "/static/camera.js";
import { Deck } from "/static/deck.js";
import { cue, light, showGuide } from "/static/gesture-guide.js";
import { Gestures } from "/static/gestures.js";
import { Player, loudness } from "/static/player.js";
import { Shelf } from "/static/shelf.js";
import { REDIRECT, Spotify } from "/static/spotify.js";
import { drawTitle, setTitle } from "/static/title.js";

const $ = id => document.getElementById(id);
const wait = ms => new Promise(done => setTimeout(done, ms));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;

let current = null;         // the album on the turntable
let song = null;
let turn = 0;               // goes up with every new song, so slow older ones give up
let recent = [];            // songs already played from this album
let played = [];            // the same in order, for going back

const vinyl = new Player();   // Apple's short previews, which can be scratched
const spotify = new Spotify(); // full songs
let player = vinyl;           // the one that's in use
const deck = new Deck(player, setPlaying);
const camera = new Camera(id => putOn(id, true), () => current?.id, watchHands);
const shelf = new Shelf((id, box) => { wakeAll(); if (id !== current?.id) putOn(id, false, box); });

$("open").onclick = () => { wakeAll(); camera.open(); };
$("file").onchange = () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (file) { wakeAll(); camera.usePhoto(file); }
};

// ---------- playing an album ----------

async function putOn(id, fromCamera = false, box = null) {
  const mine = ++turn, stale = () => mine !== turn;
  current = { id };
  song = null;
  recent = [];
  played = [];
  player.stop();
  deck.lift();
  deck.takeOff();
  const awake = wakeAll();
  shelf.mark(id);
  shelf.bring(id);
  $("controls").hidden = true;

  const art = `url(/api/cover/${id})`;
  const known = albums.find(a => a.id === id);
  const info = getAlbum(id, known);
  info.catch(() => {});     // reported below, after the animation
  if (fromCamera) box = await camera.pullRecord(art);
  if (stale()) return;
  await deck.flyIn(art, box);
  if (stale()) return;
  if (known) await dress(known);
  if (stale()) return;
  $("tips").hidden = true;
  $("songs").replaceChildren();

  try {
    const album = await info;
    await awake;
    if (stale()) return;
    current = album;
    player = album.on === "spotify" ? spotify : vinyl;
    deck.use(player);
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
    if (!album.songs.length) return $("by").textContent = `${album.artist}. There are no songs to play for this one.`;
    $("controls").hidden = false;
    playSong(pick());
  } catch (e) {
    console.error(e);
    if (stale()) return;
    current = null;         // so that picking it again tries again
    $("by").textContent = "Couldn't get the songs. Check your internet, then pick the album from the crate.";
  }
}

// Full songs from Spotify if that's switched on and it has the album. Previews otherwise.
async function getAlbum(id, known) {
  let why = "";
  if (full && spotify.connected && known) {
    try {
      const album = await spotify.findAlbum(known);
      if (album?.songs.length) return { ...album, id, colors: known.colors };
      why = "Spotify doesn't have this album, so this is a preview.";
    } catch (e) {
      console.error(e);
      why = `${e.message} This is a preview.`;
    }
  }
  const answer = await fetch(`/api/album/${id}`);
  if (!answer.ok) throw new Error(`Album answered ${answer.status}`);
  return { ...await answer.json(), why };
}

// A random song, but not one we've just heard.
function pick() {
  let left = current.songs.filter(s => !recent.includes(s.id));
  if (!left.length) { recent = song ? [song.id] : []; left = current.songs.filter(s => !recent.includes(s.id)); }
  if (!left.length) left = current.songs;
  return left[Math.floor(Math.random() * left.length)];
}

// Shows which song is on: in the list, under the title and in the link.
function showSong(next) {
  const album = current;
  song = next;
  recent.push(next.id);
  played.push(next);
  for (const b of $("songs").querySelectorAll("button"))
    b.dataset.song === next.id ? b.setAttribute("aria-current", "true") : b.removeAttribute("aria-current");
  // Keep the playing song in sight, by scrolling only the list and not the page.
  const list = $("songs"), row = list.querySelector("[aria-current]"), end = row.offsetTop + row.offsetHeight;
  if (end > list.scrollTop + list.clientHeight) list.scrollTop = end - list.clientHeight;
  if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;

  const theirs = album.on === "spotify";
  $("by").textContent = `${album.artist}${album.year ? `, ${album.year}` : ""}. Playing ${next.title}. ${album.why ?? ""}`;
  $("open-in").href = next.link ?? album.link ?? "https://music.apple.com";
  $("open-in").lastElementChild.textContent = theirs ? "Playing from Spotify" : "Open in Apple Music";
  $("theirs").hidden = !(theirs && album.cover);
  if (theirs && album.cover) $("theirs").src = album.cover;
  $("disconnect").hidden = !theirs;
}

async function playSong(next, skips = 0) {
  const mine = ++turn, album = current;
  player.stop();
  deck.lift();
  deck.loaded = false;
  deck.showPower(false);
  showSong(next);
  try {
    if (album.on === "spotify") await playFull(next, album, mine);
    else await playPreview(next, album, mine);
  } catch (e) {
    console.error(e);
    if (mine !== turn) return;
    if (album.on === "spotify") return $("by").textContent = e.message;
    if (skips < 2 && album.songs.length > 1) return playSong(pick(), skips + 1);
    $("by").textContent = `${album.artist}. The preview for ${next.title} didn't load. Try another song.`;
  }
}

async function playPreview(next, album, mine) {
  const [sound] = await Promise.all([vinyl.fetchSong(`/api/preview/${album.id}/${next.id}`), wait(calm ? 0 : 450)]);
  if (mine !== turn) return;
  vinyl.load(sound);
  deck.pressGroove(loudness(sound, 60), sound.duration);
  deck.loaded = true;
  await deck.drop();
  if (mine !== turn) return;
  vinyl.needle();
  setPlaying(true);
}

async function playFull(next, album, mine) {
  await Promise.all([spotify.wake(), wait(calm ? 0 : 450)]);
  if (mine !== turn) return;
  deck.pressGroove(null, 30);     // Spotify doesn't share the sound, so the groove is plain
  await deck.drop();
  if (mine !== turn) return;
  await spotify.start(next, album);
  if (mine !== turn) return spotify.cancel(next);
  deck.loaded = true;
  deck.showPower(true);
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
vinyl.addEventListener("ended", () => { if (player === vinyl && current?.songs?.length) playSong(pick()); });

// ---------- full songs from Spotify ----------

let full = false;           // is the Full songs switch on?
try { full = localStorage.getItem("full") === "on" && spotify.connected; } catch {}

// Browsers only allow sound after a click, so this is called from one.
function wakeAll() {
  if (full) spotify.wake().catch(e => console.error(e));
  return vinyl.wake();
}

function setFull(on) {
  full = on;
  try { localStorage.setItem("full", on ? "on" : "off"); } catch {}
  $("full").setAttribute("aria-pressed", on);
  if (current?.songs) putOn(current.id);        // the same album again, from the other place
}

// Spotify went on to the album's next song by itself.
spotify.addEventListener("track", ({ detail }) => {
  if (player !== spotify || !deck.loaded) return;
  const next = current?.songs?.find(s => s.uri === detail.uri) ?? current?.songs?.find(s => s.title === detail.title);
  if (next && next !== song) showSong(next);
});
spotify.addEventListener("playing", () => { if (player === spotify && deck.loaded) deck.showPower(spotify.playing); });
spotify.addEventListener("trouble", ({ detail }) => { if (full) $("by").textContent = detail; });

function openSetup(note = "") {
  $("redirect").textContent = REDIRECT;
  $("client").value ||= spotify.clientId;
  $("setupNote").textContent = note;
  if (!$("setup").open) $("setup").showModal();
}
$("full").setAttribute("aria-pressed", full);
$("full").onclick = () => {
  if (!spotify.connected) {
    return openSetup(location.protocol === "https:" ? "Spotify only connects on the computer that runs the app. Start it without --phone." : "");
  }
  setFull(!full);
};
$("later").onclick = () => $("setup").close();
$("copy").onclick = async () => {
  try { await navigator.clipboard.writeText(REDIRECT); $("copy").textContent = "Copied"; }
  catch { getSelection().selectAllChildren($("redirect")); }
};
$("connect").onsubmit = e => {
  e.preventDefault();
  const id = $("client").value.trim();
  if (!/^[0-9a-f]{32}$/i.test(id)) return $("setupNote").textContent = "A Client ID is 32 letters and numbers. Copy it from the app's settings.";
  $("setupNote").textContent = "Going to Spotify...";
  spotify.login(id);
};
$("disconnect").onclick = () => { spotify.logout(); setFull(false); };

spotify.finishLogin().then(done => {
  if (!done) return;
  setFull(true);
  $("by").textContent = "Spotify is connected. Show an album to the camera, or pull one from the crate.";
}).catch(e => openSetup(e.message));

$("another").onclick = () => playSong(pick());

function back() {
  played.pop();                               // the one that's on now
  playSong(played.pop() ?? song);
}

// ---------- hand gestures ----------

const gestures = new Gestures(withAlbum({
  next() { cue("Next song", -1); playSong(pick()); },
  previous() { cue("Previous song", 1); back(); },
  toggle() { cue(player.playing ? "Stop" : "Play"); setPlaying(!player.playing); },
  encore() { cue("One more time"); played.pop(); playSong(song); },
  muffle(on) { player.muffle(on); if (on) cue(player.canScratch ? "Muffled" : "Quiet"); },
  volume(change) { cue(`Volume ${deck.nudgeVolume(change)}`, 0, true); },
  scratch(speed) {
    if (speed === null) return deck.letGo();
    deck.grab();
    deck.scratch(speed);
    cue(player.canScratch ? "Scratching" : "Winding", 0, true);
  },
}, {
  surprise() { cue("Surprise!"); shelf.surprise(); },
}), showGuide, () => camera.hasCover);      // hands holding a cover aren't gesturing

// The first group needs an album on the turntable, the second always works.
function withAlbum(needs, always) {
  const guarded = Object.entries(needs).map(([name, run]) => [name, (...args) => {
    if (song) run(...args);
    else if (name === "next" || name === "previous" || name === "toggle") cue("Show an album first");
  }]);
  return { ...Object.fromEntries(guarded), ...always };
}

let wantGestures = true;
try { wantGestures = localStorage.getItem("gestures") !== "off"; } catch {}

function watchHands() {
  if (camera.isLive && wantGestures) gestures.start($("video"), camera.mirrored);
  else gestures.stop();
}
$("gestures").onclick = () => {
  wantGestures = gestures.state !== "on" && gestures.state !== "loading";
  try { localStorage.setItem("gestures", wantGestures ? "on" : "off"); } catch {}
  watchHands();
};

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
$("surprise").onclick = () => { wakeAll(); shelf.surprise(); };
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
  const { pose, progress } = gestures.reader;
  camera.draw(now, { points: gestures.points, pose, progress });
  light(gestures.points && !camera.hasCover ? pose : null);
  deck.draw();
  shelf.draw();
  drawTitle(now, player);
  requestAnimationFrame(frame);
}

setTitle("Needle Drop");
refresh();
demo();
requestAnimationFrame(frame);
