// Ties it together: what's playing, the page's colours and the crate's search box.

import { Bar } from "/static/bar.js";
import { Camera } from "/static/camera.js";
import { pageColors } from "/static/colors.js";
import { Deck } from "/static/deck.js";
import { Eyes, burst } from "/static/eyes.js";
import { cue, light, showState } from "/static/gesture-guide.js";
import { Game } from "/static/game.js";
import { Gestures } from "/static/gestures.js";
import { Player, TURN, loudness } from "/static/player.js";
import { Shelf } from "/static/shelf.js";
import { REDIRECT, Spotify } from "/static/spotify.js";
import { setTitle } from "/static/title.js";
import { $, coverOf, online, still as calm, wait } from "/static/util.js";

let current = null;         // the album on the turntable
let song = null;
let turn = 0;               // goes up with every new song, so slow older ones give up
let recent = [];            // songs already played from this album
let played = [];            // the same in order, for going back
let ahead = null;           // { song, sound }: the next song, fetched before it's needed
const art = new Image();    // the cover of the album that's on

const vinyl = new Player();   // Apple's short previews, which can be scratched
const spotify = new Spotify(); // full songs
let player = vinyl;           // the one that's in use
const deck = new Deck(player, setPlaying);
const eyes = new Eyes();
const bar = new Bar({
  next: () => { if (song) playSong(pick()); },
  previous: () => { if (song) back(); },
  seek: part => { if (deck.loaded) player.seek(part * player.length); },
});
const camera = new Camera((id, album) => {
  // An album that was just looked up isn't in our list yet.
  if (album && !albums.some(a => a.id === id)) { albums.push(album); showAlbums(); }
  keepFound(id);
  eyes.feel("wide", 1400);
  const spot = camera.spot;
  if (spot) { eyes.lookAt(...spot); burst(...spot); }
  putOn(id, true);
}, () => current?.id, watchHands);
const shelf = new Shelf((id, box) => {
  wakeAll();
  // A narrow search view hides the turntable. Restore it before measuring the flight.
  if (innerWidth <= 760 && $("term").value.trim()) {
    $("term").blur();
    $("term").value = "";
    showAlbums();
  }
  if (id !== current?.id) putOn(id, false, box);
  else if (deck.loaded) setPlaying(!player.playing);
});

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
  $("rig").style.transform = "";
  $("deck").classList.add("engaged");
  song = null;
  recent = [];
  played = [];
  ahead = null;
  player.stop();
  showPlaying(false);
  deck.lift();
  deck.takeOff();
  const awake = wakeAll();
  showPartOf(id);
  shelf.mark(id);
  shelf.bring(id);
  art.src = coverOf(id);
  $("retry").hidden = true;

  const cover = `url(${coverOf(id)})`;
  const known = albums.find(a => a.id === id);
  const info = getAlbum(id, known);
  // While the record is still in the air, the first song is already on its way.
  info.then(album => { if (!stale()) prepare(album); }).catch(() => {});    // reported below
  if (fromCamera) box = await camera.pullRecord(cover);
  if (stale()) return;
  if (box) eyes.lookAt(box.left + box.width / 2, box.top + box.height / 2, 420);
  await deck.flyIn(cover, box);
  if (stale()) return;
  eyes.feel("happy", 1500);
  if (known) dress(known);
  $("songs").replaceChildren();

  try {
    const album = await info;
    await awake;
    if (stale()) return;
    current = album;
    player = album.on === "spotify" ? spotify : vinyl;
    deck.use(player);
    if (!known) dress(album);
    $("songs").replaceChildren(...album.songs.map(s => {
      const li = document.createElement("li"), button = document.createElement("button");
      button.textContent = s.title;
      button.dataset.song = s.id;
      button.onclick = () => playSong(s);
      li.append(button);
      return li;
    }));
    if (!album.songs.length) {
      bar.clear();
      return $("by").textContent = `${album.artist}. Apple has no previews for this album.`;
    }
    if (album.why) tell(album.why);
    playSong(pick());
  } catch (e) {
    console.error(e);
    if (stale()) return;
    current = null;         // so that picking it again tries again
    bar.clear();
    eyes.feel("cross", 2500);
    $("by").textContent = "Couldn't get the songs. Check your internet.";
    $("retry").hidden = false;
    $("retry").onclick = () => { wakeAll(); putOn(id); };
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

// Chooses the next song early and fetches it, so that changing songs is instant.
function prepare(album) {
  if (!album.songs.length) return;
  ahead = { album: album.id, song: null };
  const next = pick(album);
  ahead = { album: album.id, song: next };
  if (album.on === "spotify") return;
  ahead.sound = vinyl.wake().then(() => vinyl.fetchSong(`/api/preview/${album.id}/${next.id}`));
  ahead.sound.catch(() => {});
}

// The next song on the album, or with shuffle a random one that we haven't just heard.
function pick(from = current) {
  if (!shuffle && from === current && song) {
    return from.songs[(from.songs.findIndex(s => s.id === song.id) + 1) % from.songs.length];
  }
  if (ahead?.song && ahead.album === from.id && ahead.song !== song) return ahead.song;
  let left = from.songs.filter(s => !recent.includes(s.id));
  if (!left.length) { recent = song ? [song.id] : []; left = from.songs.filter(s => !recent.includes(s.id)); }
  if (!left.length) left = from.songs;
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
  $("open-in").href = next.link ?? album.link ?? "https://music.apple.com";
  $("open-in").ariaLabel = $("open-in").title = theirs ? "Playing from Spotify. Open it there" : "Open in Apple Music";
  $("disconnect").hidden = !theirs;
  bar.show({ title: next.title, artist: `${album.title} by ${album.artist}`, art: theirs && album.cover ? album.cover : art.src });
}

// "Artist, 1984". The name is isolated, or Urdu and English would trade places.
function showBy({ artist, year }) {
  const name = document.createElement("bdi");
  name.textContent = artist;
  $("by").replaceChildren(name, year ? `, ${year}` : "");
}

async function playSong(next, skips = 0, start = true) {
  const mine = ++turn, album = current;
  player.stop();
  showPlaying(false);
  deck.lift();
  deck.loaded = false;
  deck.showPower(false);
  showSong(next);
  try {
    if (album.on === "spotify") await playFull(next, album, mine);
    else await playPreview(next, album, mine, start);
  } catch (e) {
    console.error(e);
    if (mine !== turn) return;
    if (album.on === "spotify") return tell(e.message);
    if (skips < 2 && album.songs.length > 1) return playSong(pick(), skips + 1);
    tell(`The preview for ${next.title} didn't load. Try another song.`);
  }
}

async function playPreview(next, album, mine, start) {
  const [sound] = await Promise.all([
    ahead?.song === next && ahead.sound || vinyl.fetchSong(`/api/preview/${album.id}/${next.id}`), wait(calm ? 0 : 200)]);
  if (mine !== turn) return;
  vinyl.load(sound);
  deck.pressGroove(loudness(sound, 60), sound.duration);
  deck.loaded = true;
  if (!start) return showPlaying(false);
  await deck.drop();
  if (mine !== turn) return;
  vinyl.needle();
  setPlaying(true);
  prepare(album);
}

async function playFull(next, album, mine) {
  await Promise.all([spotify.wake(), wait(calm ? 0 : 200)]);
  if (mine !== turn) return;
  deck.pressGroove(null, 30);     // Spotify doesn't share the sound, so the groove is plain
  await deck.drop();
  if (mine !== turn) return;
  await spotify.start(next, album, shuffle, repeat);
  if (mine !== turn) return spotify.cancel(next);
  deck.loaded = true;
  showPlaying(spotify.playing);
  prepare(album);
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
  showPlaying(on);
}

function showPlaying(on) {
  deck.showPower(on);
  bar.playing(on);
  document.body.classList.toggle("spinning", on);
}
vinyl.addEventListener("ended", () => {
  if (game.open || player !== vinyl || !current?.songs?.length) return;
  if (repeat) { played.pop(); playSong(song); } else playSong(pick());
});

// ---------- shuffle and repeat ----------

let shuffle = true, repeat = false;
try { shuffle = localStorage.getItem("shuffle") !== "off"; } catch {}
$("order").setAttribute("aria-pressed", shuffle);
$("order").onclick = () => {
  shuffle = !shuffle;
  try { localStorage.setItem("shuffle", shuffle ? "on" : "off"); } catch {}
  $("order").setAttribute("aria-pressed", shuffle);
  if (current?.songs?.length && song) prepare(current);
  if (player === spotify) spotify.setOrder(shuffle, repeat);
};
$("again").onclick = () => {
  repeat = !repeat;
  $("again").setAttribute("aria-pressed", repeat);
  if (player === spotify) spotify.setOrder(shuffle, repeat);
};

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
spotify.addEventListener("playing", () => { if (player === spotify && deck.loaded) showPlaying(spotify.playing); });
spotify.addEventListener("trouble", ({ detail }) => { if (full) tell(detail); });

function openSetup(note = "") {
  $("redirect").textContent = REDIRECT;
  $("client").value ||= spotify.clientId;
  $("setupNote").textContent = note;
  if (!$("setup").open) $("setup").showModal();
}
$("full").setAttribute("aria-pressed", full);
$("full").onclick = () => {
  if (!spotify.connected) {
    return openSetup(location.protocol === "https:" && !online ? "Spotify only connects on the computer that runs the app. Start it without --phone." : "");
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
  tell("Spotify is connected.");
}).catch(e => openSetup(e.message));


function back() {
  played.pop();                               // the one that's on now
  playSong(played.pop() ?? song);
}

// ---------- hand gestures ----------

const cover = () => current?.id ? coverOf(current.id) : null;

const gestures = new Gestures(withAlbum({
  next() { cue("Next song", { from: -1, art: cover() }); bar.change(1); },
  previous() { cue("Previous song", { from: 1, art: cover() }); bar.change(-1); },
  play() { cue("Play", { art: cover() }); eyes.feel("happy"); if (!player.playing) setPlaying(true); },
  stop() { cue("Stop", { art: cover() }); if (player.playing) setPlaying(false); },
  encore() { eyes.feel("happy"); cue("Play again", { art: cover() }); played.pop(); playSong(song); },
  bar() { bar.toggle(); cue(bar.open ? "Player shown" : "Player hidden"); },
  skip(by) { cue(by > 0 ? "10 seconds on" : "10 seconds back", { from: -by }); player.seek(player.at + by * 10); },
  muffle(on) { player.muffle(on); if (on) cue(player.canScratch ? "Muffled" : "Quiet"); },
  volume(change) { cue(`Volume ${deck.nudgeVolume(change)}`, { live: true }); },
  scratch(speed) {
    if (speed === null) return deck.letGo();
    deck.grab();
    deck.scratch(speed);
    cue(player.canScratch ? "Scratching" : "Winding", { live: true });
  },
}, {
  nextAlbum() { cue("Next album", { from: -1 }); shelf.step(1); },
  previousAlbum() { cue("Previous album", { from: 1 }); shelf.step(-1); },
  surprise() { cue("Surprise!"); eyes.feel("wide"); shelf.surprise(); },
}), showState, () => camera.hasCover);      // hands holding a cover aren't gesturing

// The first group needs an album on the turntable, the second always works.
function withAlbum(needs, always) {
  const guarded = Object.entries(needs).map(([name, run]) => [name, (...args) => {
    // Letting go always gets through, or the sound could stay muffled.
    if (song || args[0] === null || args[0] === false) run(...args);
    else if (["next", "previous", "play"].includes(name)) cue("Show an album first");
  }]);
  return { ...Object.fromEntries(guarded), ...always };
}

let wantGestures = true;
try { wantGestures = localStorage.getItem("gestures") !== "off"; } catch {}

function watchHands() {
  if (camera.isLive && wantGestures) gestures.start($("video"), camera.mirrored);
  else gestures.stop();
}
$("gestureSwitch").onclick = () => {
  wantGestures = gestures.state !== "on" && gestures.state !== "loading";
  try { localStorage.setItem("gestures", wantGestures ? "on" : "off"); } catch {}
  watchHands();
};

// ---------- the page's colours ----------

// The new colours grow out from under the record that just landed.
let washing = null;
function dress({ title, artist, year, colors }) {
  const root = document.documentElement.style, wash = $("wash"), box = $("platter").getBoundingClientRect();
  const x = box.left + box.width / 2, y = box.top + box.height / 2;
  washing?.finish();
  root.setProperty("--page", getComputedStyle(document.documentElement).getPropertyValue("--ground"));   // stays until it's covered
  for (const [name, value] of Object.entries(pageColors(colors))) root.setProperty(`--${name}`, value);
  camera.recolor();
  document.body.classList.add("on");
  setTitle(title);
  showBy({ artist, year });
  $("card").style.setProperty("--art", `url(${art.src})`);
  $("sheetTitle").textContent = title;
  document.title = `${title}, Needle Drop`;
  if (calm || document.hidden) return root.removeProperty("--page");
  const far = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y)) / 50;
  wash.style.left = `${x}px`;
  wash.style.top = `${y}px`;
  washing = wash.animate([{ transform: `scale(${box.width / 110})` }, { transform: `scale(${far})` }], { duration: 520, easing: "cubic-bezier(.4, 0, .2, 1)" });
  washing.onfinish = () => { root.removeProperty("--page"); washing = null; };
  $("card").animate([{ transform: "scale(.94)" }, { transform: "none" }], { duration: 420, easing: "cubic-bezier(.2, 1.5, .4, 1)" });
}

// ---------- the crate ----------

// Albums you've shown to the camera: id -> when.
let found = {};
try { found = JSON.parse(localStorage.getItem("found")) ?? {}; } catch {}
function keepFound(id) {
  found[id] = Date.now();
  try { localStorage.setItem("found", JSON.stringify(found)); } catch {}
  showAlbums();
}

let albums = [], headings = [], version = -1, waitingFor = null, nothingFor = "", note = "", noteEnds = 0;

// A short message at the top that goes away by itself.
function tell(text) {
  note = text;
  $("count").textContent = text;
  clearTimeout(noteEnds);
  noteEnds = setTimeout(() => { note = ""; $("count").textContent = ""; }, 7000);
}

async function refresh() {
  let state = null;
  try {
    state = await (await fetch(`/api/crate?since=${version}`)).json();
    version = state.version;
    if (state.albums) { albums = state.albums; headings = state.shelves; showAlbums(); }
    if (waitingFor && state.lastDig?.term === waitingFor.term) dug(state.lastDig.added);
    if (!note) $("count").textContent = state.error || (waitingFor ? `Looking for "${waitingFor.term}"...`
      : state.busy ? `Adding covers, ${albums.length} so far` : "");
  } catch { $("count").textContent = "The app isn't answering."; }
  // A web host answers a search straight away, so there's no need to keep asking it.
  if (state?.hosted && !state.busy) return;
  setTimeout(refresh, state?.hosted ? 4000 : waitingFor ? 600 : state?.busy ? 1500 : 6000);
}

// A search for new albums has finished.
function dug(added) {
  const { term, play } = waitingFor;
  waitingFor = null;
  if (added) tell(`Added ${added} from "${term}".`);
  else { nothingFor = term; showAlbums(); }
  const best = rank($("term").value)[0];
  if (play && added && best) playFound(best);
}

// How many letters have to change to turn a into b, giving up above 2.
function typos(a, b) {
  if (Math.abs(a.length - b.length) > 2) return 3;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] !== b[j - 1]));
    row = next;
  }
  return row[b.length];
}

// The albums that match what was typed, best first. Forgives small typing mistakes.
function rank(text) {
  const plain = t => t.toLowerCase().normalize("NFKD").replace(/[\u0300-\u036f'’.]/g, "");
  const words = plain(text).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
  if (!words.length) return albums;
  const scored = [];
  for (const album of albums) {
    const there = plain(`${album.title} ${album.artist}`).split(/[^\p{L}\p{N}]+/u);
    let total = 0;
    for (const word of words) {
      const best = Math.max(...there.map(t => t === word ? 4 : t.startsWith(word) ? 3 : t.includes(word) ? 2
        : word.length > 3 && typos(word, t.slice(0, word.length)) <= (word.length > 6 ? 2 : 1) ? 1 : 0));
      if (!best) { total = 0; break; }
      total += best;
    }
    if (total) scored.push([total + (plain(album.title).startsWith(plain(text).trim()) ? 2 : 0), album]);
  }
  return scored.sort((a, b) => b[0] - a[0]).map(([, album]) => album);
}

// The parts of the crate: the headings from starter_artists.txt, the charts, and the albums
// you've shown to the camera.
let part = "All";
const mixed = new Map();        // id -> where it stands when all the albums are shown together
const mixOf = a => { if (!mixed.has(a.id)) mixed.set(a.id, Math.random()); return mixed.get(a.id); };

function showAlbums() {
  const term = $("term").value.trim(), mine = albums.filter(a => found[a.id]).sort((a, b) => found[b.id] - found[a.id]);
  const parts = ["All", ...[...headings, "Charts"].filter(name => albums.some(a => a.shelf === name))];
  if (mine.length) parts.push("Found");
  if (!parts.includes(part)) part = "All";
  const key = JSON.stringify([parts, part, term && 1, mine.length]);
  if ($("dividers").dataset.key !== key) {
    $("dividers").dataset.key = key;
    $("dividers").replaceChildren(...parts.map(name => {
      const button = document.createElement("button");
      button.textContent = name === "Found" ? `Found ${mine.length}` : name;
      button.setAttribute("aria-pressed", name === part && !term);
      button.onclick = () => {
        part = name;
        $("term").value = "";
        showAlbums();
        shelf.centre(8);
        $("dividers").querySelector("[aria-pressed=true]").focus();
      };
      return button;
    }));
  }
  const list = term ? rank(term) : part === "All" ? [...albums].sort((a, b) => mixOf(a) - mixOf(b))
    : part === "Found" ? mine : albums.filter(a => a.shelf === part);
  shelf.show(list, nothingFor && nothingFor === term ? `Nothing found for "${nothingFor}". Try the artist's name.`
    : albums.length ? "Not here yet. Press Enter to look for it." : "The first covers are on their way. This takes a few seconds.");
  $("more").hidden = !term;
  $("surprise").disabled = !list.length;
  $("left").disabled = $("right").disabled = list.length < 2;
  document.body.classList.toggle("searching", !!term);
}

// The crate always shows the album that's on, so go to the part it's in.
function showPartOf(id) {
  if (part === "All" || $("term").value.trim()) return;
  if (part === "Found" ? found[id] : albums.find(a => a.id === id)?.shelf === part) return;
  part = "All";
  showAlbums();
}

async function dig(play) {
  const term = $("term").value.trim();
  if (!term) return $("term").focus();
  const mine = waitingFor = { term, play };
  $("count").textContent = `Looking for "${term}"...`;
  try {
    const answer = await fetch("/api/dig", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ term }) });
    if (!answer.ok) throw new Error(`Dig answered ${answer.status}`);
    const found = (await answer.json()).albums;
    if (!found) return;         // on your own computer, refresh() hears when it's done
    const fresh = found.filter(a => !albums.some(b => b.id === a.id));
    albums = [...albums, ...fresh];
    showAlbums();
    if (waitingFor === mine) dug(fresh.length);
  } catch {
    if (waitingFor !== mine) return;
    waitingFor = null;
    tell("Apple's catalogue isn't answering. Try again in a minute.");
  }
}

$("term").oninput = () => { showAlbums(); shelf.centre($("term").value.trim() ? 0 : 12); };
$("surprise").onclick = () => { wakeAll(); shelf.surprise(); };
$("more").onclick = () => dig(false);
$("dig").onsubmit = e => {        // Enter plays the best match, or goes and finds it
  e.preventDefault();
  wakeAll();
  const best = $("term").value.trim() && rank($("term").value)[0];
  best ? playFound(best) : dig(true);
};

// Clears the search, so the album is back among the others, then plays it.
function playFound(album) {
  $("term").blur();
  $("term").value = "";
  showAlbums();
  shelf.play(album.id);
}

addEventListener("keydown", e => {
  if (e.key !== " " || e.target.closest("input, button, a, dialog, [tabindex]") || !song) return;
  e.preventDefault();
  setPlaying(!player.playing);
});

// ---------- the game ----------

const game = new Game(() => albums, vinyl, id => {
  // Afterwards, either the album from the game or the song that was on before.
  wakeAll();
  if (id) return putOn(id);
  if (song && player === vinyl) { played.pop(); playSong(song, 0, false); }
});
$("play").onclick = () => {
  ++turn;                       // whatever was about to play, doesn't
  player.stop();
  if (player === vinyl) { deck.lift(); deck.loaded = false; }
  showPlaying(false);
  vinyl.wake();
  game.start();
};

// ---------- the start screen ----------

addEventListener("keydown", e => {
  if (e.key !== "/" || e.ctrlKey || e.metaKey || e.altKey || e.target.closest("input, dialog")) return;
  e.preventDefault();
  $("term").focus();
});
// A tap on the empty deck spins the label and points to the crate.
function nudge() {
  if (current) return;
  eyes.feel("wide", 650);
  if (!calm) $("house").animate([{rotate:"-14deg"}, {rotate:"346deg"}],
    {duration:1050, easing:"cubic-bezier(.2,.7,.25,1)"});
  $("shelf").focus({preventScroll:true});
  tell("Pick a cover or drag it onto the record.");
}
$("platter").addEventListener("click", nudge);
$("platter").addEventListener("keydown", event => {
  if (!current && ["Enter", " "].includes(event.key)) {
    event.preventDefault();
    nudge();
  }
});
$("left").onclick = () => shelf.browse(-1);
$("right").onclick = () => shelf.browse(1);

// Keep perspective on the idle deck so dragging a live needle stays precise.
if (!calm && matchMedia("(pointer: fine)").matches) {
  const deckArea = $("deck"), rig = $("rig");
  const reset = () => { rig.style.transform = ""; };
  deckArea.addEventListener("pointermove", e => {
    if (current || e.pointerType === "touch") return reset();
    const r = deckArea.getBoundingClientRect();
    const x = (e.clientX - r.left) / r.width - .5;
    const y = (e.clientY - r.top) / r.height - .5;
    rig.style.transform = 'rotateX(' + (-12*y) + 'deg) rotateY(' + (14*x) + 'deg)';
  });
  deckArea.addEventListener("pointerleave", reset);
  deckArea.addEventListener("pointerdown", reset);
}

let beat = 0;
function frame(now) {
  requestAnimationFrame(frame);
  const { pose, progress } = gestures.reader, points = gestures.points;
  camera.draw(now, { points, pose, progress, art: current?.id ? art : null, turned: player.at * TURN });
  light(points && !camera.hasCover ? pose : null);
  deck.draw();
  bar.draw(player.at, player.length);
  game.draw(now);

  // Spotify doesn't share its sound, so with full songs they only sway a little.
  const bands = player === vinyl || game.open ? vinyl.bands(12) : null;
  beat = bands ? Math.max(bands[1], bands[2], bands[3]) : player.playing ? 0.3 + 0.3 * Math.sin(now / 260) : 0;
  shelf.draw(bands);
  if (points && !camera.hasCover) eyes.lookAt(...camera.toPage(points[9]), 300);
  else if (camera.hasCover && camera.spot) eyes.lookAt(...camera.spot, 300);
  eyes.draw(now, beat, deck.held ? "dizzy" : camera.isLive && !current ? "search" : "awake");
}

showAlbums();
refresh();
requestAnimationFrame(frame);

// A link ending in #connect=<Client ID> opens the Spotify setup with the ID filled in.
const id = location.hash.match(/^#connect=([0-9a-f]{32})$/i)?.[1];
if (id && !spotify.connected) { $("client").value = id; openSetup(); }
