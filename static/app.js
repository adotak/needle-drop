import { Player, TURN } from "/static/player.js";

const $ = id => document.getElementById(id);
const wait = ms => new Promise(done => setTimeout(done, ms));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const player = new Player();

let picture = null;         // the <video> or <img> being looked at
let current = null;         // the album on the turntable
let song = null;
let turn = 0;               // goes up with every new song, so slow older ones give up
let recent = [];            // songs already played from this album

const mark = (el, on) => on ? el.setAttribute("aria-current", "true") : el.removeAttribute("aria-current");
const setHint = text => { if ($("hint").textContent !== text) $("hint").textContent = text; };

// ---------- looking ----------

const shot = document.createElement("canvas");
const sizeOf = p => p === $("video") ? [p.videoWidth, p.videoHeight] : [p.naturalWidth, p.naturalHeight];

function takeShot() {
  const [w, h] = sizeOf(picture), scale = Math.min(1, 640 / Math.max(w, h));
  shot.width = Math.round(w * scale);
  shot.height = Math.round(h * scale);
  shot.getContext("2d").drawImage(picture, 0, 0, shot.width, shot.height);
  return new Promise(done => shot.toBlob(done, "image/jpeg", 0.8));
}

async function look(hint) {
  const body = await takeShot();
  const answer = await fetch("/api/look" + (hint ? `?hint=${hint}` : ""), { method: "POST", body });
  if (!answer.ok) throw new Error(`Look answered ${answer.status}`);
  return answer.json();
}

async function watch() {
  const mine = picture;
  let candidate = null, lost = 0, since = performance.now();
  while (picture === mine) {
    let found = null;
    try {
      found = await look(candidate);
    } catch {
      setHint("The app has stopped answering. Is it still running in your terminal?");
      await wait(1500);
      continue;
    }
    if (picture !== mine) return;

    if (found) {
      lost = 0;
      since = performance.now();
      // One lucky frame isn't enough unless it's a very strong match.
      const sure = found.id === candidate || found.inliers >= 40;
      candidate = found.id;
      if (sure) {
        aim(found.quad);
        if (found.id !== current?.id) putOn(found.id, true);
      }
    } else if (++lost > 4) {
      candidate = null;
      aim(null);
    }
    if (!found && performance.now() - since > 6000)
      setHint("No match yet. Fill more of the picture, tilt away glare, or add the artist below.");
    else if (!current) setHint("Hold an album cover up to the camera.");
    else setHint(found ? "" : "Show another album to change the record.");
    await wait(found ? 15 : 90);
  }
}

$("open").onclick = async () => {
  player.wake();
  if (!navigator.mediaDevices) return setHint("The camera needs https. Start the app with --phone and use the https address.");
  setHint("Allow the camera when your browser asks.");
  try {
    $("video").srcObject = await navigator.mediaDevices.getUserMedia({
      video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
    });
    await $("video").play();
  } catch (e) {
    return setHint({
      NotAllowedError: "The camera is blocked. Allow it from the icon in the address bar, then try again.",
      NotFoundError: "No camera found. Plug one in, or use a photo.",
      NotReadableError: "Another app is using the camera. Close it, then try again.",
    }[e.name] ?? `The camera didn't start (${e.name}).`);
  }
  show($("video"));
  watch();
};

$("file").onchange = async () => {
  const file = $("file").files[0];
  $("file").value = "";
  if (!file) return;
  player.wake();
  closeCamera();
  const photo = $("photo");
  photo.src = URL.createObjectURL(file);
  try { await photo.decode(); } catch { return setHint("That file isn't a picture the browser can open."); }
  show(photo);
  setHint("Looking through the crate...");
  try {
    const found = await look();
    if (!found) return setHint("That album isn't in the crate. Add the artist below, then try the photo again.");
    setHint("");
    aim(found.quad);
    putOn(found.id, true);
  } catch { setHint("The app has stopped answering. Is it still running in your terminal?"); }
};

function show(what) {
  picture = what;
  $("video").hidden = what !== $("video");
  $("photo").hidden = what !== $("photo");
  $("invite").hidden = !!what;
  $("close").hidden = !what;
  $("close").textContent = what === $("photo") ? "Close photo" : "Close camera";
  aim(null);
}

function closeCamera() {
  $("video").srcObject?.getTracks().forEach(t => t.stop());
  $("video").srcObject = null;
  show(null);
  setHint("");
}
$("close").onclick = closeCamera;

// ---------- the overlay that sticks to the cover ----------

let goal = null, corners = null;

function aim(quad) {
  goal = quad;
  if (!quad) { corners = null; $("sleeve").hidden = true; }
}

// Where a 0..1 point of the picture lands on screen (object-fit: cover or contain).
function onStage([x, y]) {
  const [w, h] = sizeOf(picture), W = $("stage").clientWidth, H = $("stage").clientHeight;
  const scale = (picture === $("video") ? Math.max : Math.min)(W / w, H / h);
  return [(x - 0.5) * w * scale + W / 2, (y - 0.5) * h * scale + H / 2];
}

// The homography that carries a size×size square onto four corners, as a CSS matrix.
function bend(size, [[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, d = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / d, h = (dx1 * sy - sx * dy1) / d;
  const m = [x1 - x0 + g * x1, y1 - y0 + g * y1, 0, g,
             x3 - x0 + h * x3, y3 - y0 + h * y3, 0, h, 0, 0, 1, 0, x0, y0, 0, 1];
  return `matrix3d(${m.map((v, i) => (i < 8 ? v / size : v).toFixed(8))})`;
}

function drawSleeve() {
  if (!goal || !picture) return;
  const next = goal.map(onStage);
  // Glide between answers from the server, so the frame doesn't twitch.
  corners = corners?.map((c, i) => c.map((v, k) => v + (next[i][k] - v) * 0.35)) ?? next;
  $("sleeve").hidden = false;
  $("sleeve").style.transform = bend(400, corners);
}

// ---------- playing an album ----------

async function putOn(id, fromCamera = false) {
  const mine = ++turn, stale = () => mine !== turn;
  const before = current;
  current = { id };
  recent = [];
  player.stop();
  lift();
  const awake = player.wake();
  if (before?.id) takeOff();
  markBin();

  const art = `url(/api/cover/${id})`;
  const known = albums.find(a => a.id === id);
  if (known) dress(known);
  $("songs").replaceChildren();
  $("controls").hidden = true;

  const info = fetch(`/api/album/${id}`).then(r => { if (!r.ok) throw new Error(`Album answered ${r.status}`); return r.json(); });
  info.catch(() => {});     // reported below, after the animation
  await flyIn(art, fromCamera);
  if (stale()) return;
  $("record").style.setProperty("--art", art);
  $("record").hidden = false;

  try {
    const album = await info;
    await awake;
    if (stale()) return;
    current = album;
    dress(album);
    $("songs").replaceChildren(...album.songs.map(s => {
      const li = document.createElement("li"), button = document.createElement("button");
      button.textContent = s.title;
      button.dataset.song = s.id;
      button.onclick = () => playSong(s);
      li.append(button);
      return li;
    }));
    if (!album.songs.length) return $("by").textContent = `${album.artist}. Apple has no previews for this one.`;
    $("controls").hidden = false;
    playSong(pick());
  } catch (e) {
    console.error(e);
    if (!stale()) $("by").textContent = "Couldn't get the songs from Apple. Check your internet, then pick the album from the crate.";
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
  lift();
  for (const b of $("songs").querySelectorAll("button"))
    mark(b, b.dataset.song === next.id);
  // Keep the playing song in sight, by scrolling only the list and not the page.
  const list = $("songs"), row = list.querySelector("[aria-current]").getBoundingClientRect(), view = list.getBoundingClientRect();
  list.scrollTop += Math.max(0, row.bottom - view.bottom) + Math.min(0, row.top - view.top);
  $("by").textContent = `${album.artist}${album.year ? `, ${album.year}` : ""}. Playing ${next.title}.`;
  $("apple").href = next.link ?? album.link ?? "https://music.apple.com";
  $("pause").textContent = "Pause";
  try {
    const [sound] = await Promise.all([player.fetchSong(`/api/preview/${album.id}/${next.id}`), wait(450)]);
    if (mine !== turn) return;
    player.load(sound);
    drop();
    await wait(calm ? 0 : 720);
    if (mine !== turn) return;
    player.needle();
    player.play();
  } catch (e) {
    console.error(e);
    if (mine !== turn) return;
    if (skips < 2 && album.songs.length > 1) return playSong(pick(), skips + 1);
    $("by").textContent = `${album.artist}. The preview for ${next.title} didn't load. Try another song.`;
  }
}

function dress({ title, artist, year, colors }) {
  for (const [name, value] of Object.entries(colors)) document.documentElement.style.setProperty(`--${name}`, value);
  $("name").textContent = title;
  $("by").textContent = `${artist}${year ? `, ${year}` : ""}`;
  document.title = `${title}, Needle Drop`;
  fitName();
}

// Short titles are set wide and huge, long ones narrow, so every sleeve looks typeset.
function fitName() {
  const el = $("name"), n = el.textContent.length;
  el.style.fontStretch = n < 12 ? "118%" : n < 22 ? "96%" : "70%";
  const most = innerWidth < 820 ? 58 : 80;
  let size = most;
  do el.style.fontSize = `${size}px`; while (el.scrollHeight > most * 1.4 && (size -= 4) > 26);
}
addEventListener("resize", fitName);
document.fonts?.ready.then(fitName);

$("another").onclick = () => playSong(pick());
$("pause").onclick = () => setPlaying(!player.playing);
function setPlaying(on) {
  if (!song) return;
  on ? player.play() : player.stop();
  $("pause").textContent = on ? "Pause" : "Play";
}
player.addEventListener("ended", () => { if (current?.songs) playSong(pick()); });

// ---------- records in motion ----------

async function flyIn(art, fromCamera) {
  $("record").hidden = true;
  if (calm) return;
  const home = $("platter").getBoundingClientRect(), size = home.width * 0.97;
  let start = { x: home.left + home.width / 2, y: innerHeight + size / 2, scale: 0.6 };

  if (fromCamera && goal) {
    // Out of the sleeve, on whichever side has room...
    drawSleeve();
    const middle = corners.reduce((sum, c) => sum + c[0], 0) / 4;
    $("slot").className = middle > $("stage").clientWidth / 2 ? "left" : "";
    $("sleeve").style.setProperty("--art", art);
    $("sleeve").className = "";
    $("sleeve").offsetWidth;            // let the browser see the start before the end
    $("sleeve").className = "pull";
    await wait(850);
    // ...then through the air to the turntable.
    const disc = $("slot").firstElementChild.getBoundingClientRect();
    if (disc.width) start = { x: disc.left + disc.width / 2, y: disc.top + disc.height / 2, scale: disc.width / size };
    $("sleeve").className = "empty";
  }
  const flyer = document.createElement("div");
  flyer.className = "disc flying";
  flyer.style.cssText = `width:${size}px;left:${home.left + (home.width - size) / 2}px;top:${home.top + (home.height - size) / 2}px`;
  flyer.style.setProperty("--art", art);
  document.body.append(flyer);
  const dx = start.x - home.left - home.width / 2, dy = start.y - home.top - home.height / 2;
  await flyer.animate([
    { transform: `translate(${dx}px, ${dy}px) scale(${start.scale}) rotate(-200deg)` },
    { transform: `translate(${dx * 0.4}px, ${dy * 0.4 - 90}px) scale(${(start.scale + 1.15) / 2}) rotate(-80deg)`, offset: 0.55 },
    { transform: "none" },
  ], { duration: 750, easing: "cubic-bezier(.4, 0, .3, 1)" }).finished;
  requestAnimationFrame(() => flyer.remove());
}

function takeOff() {
  if (calm || $("record").hidden) return;
  const old = $("record").cloneNode(), box = $("record").getBoundingClientRect();
  old.removeAttribute("id");
  old.className = "disc flying";
  old.style.cssText += `;width:${$("record").offsetWidth}px;left:${box.left + (box.width - $("record").offsetWidth) / 2}px;top:${box.top + (box.height - $("record").offsetHeight) / 2}px`;
  document.body.append(old);
  old.animate({ transform: `translate(${innerWidth * 0.6}px, -40px) rotate(260deg)` }, { duration: 600, easing: "ease-in" })
    .finished.then(() => old.remove());
}

// Tonearm: rests off the record, then creeps inward as the song goes on.
let armDown = false;
function moveArm(degrees) {
  $("arm").classList.add("moving");
  $("arm").style.setProperty("--turn", `${degrees}deg`);
}
function lift() { armDown = false; moveArm(-14); }
function drop() { moveArm(1); setTimeout(() => { armDown = true; $("arm").classList.remove("moving"); }, 720); }

function frame() {
  drawSleeve();
  // The disc's angle IS the song's position. That's why scratching lines up.
  $("record").style.transform = `rotate(${player.at * TURN}deg)`;
  if (armDown) $("arm").style.setProperty("--turn", `${1 + 20 * player.at / player.length}deg`);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);
setInterval(() => $("platter").setAttribute("aria-valuenow", Math.round(player.at)), 1000);

// ---------- scratching ----------

let hand = null;
const angleOf = e => {
  const box = $("platter").getBoundingClientRect();
  return Math.atan2(e.clientY - box.top - box.height / 2, e.clientX - box.left - box.width / 2) * 180 / Math.PI;
};
$("platter").onpointerdown = e => {
  if (!armDown) return;
  $("platter").setPointerCapture(e.pointerId);
  hand = { angle: angleOf(e), time: e.timeStamp, wasPlaying: player.playing };
  player.spin(0, true);
};
$("platter").onpointermove = e => {
  if (!hand) return;
  const angle = angleOf(e), moved = ((angle - hand.angle + 540) % 360) - 180, ms = e.timeStamp - hand.time;
  if (ms < 8) return;
  player.spin(Math.max(-8, Math.min(8, moved / TURN / (ms / 1000))), true);
  hand.angle = angle;
  hand.time = e.timeStamp;
  clearTimeout(hand.still);
  hand.still = setTimeout(() => hand && player.spin(0, true), 60);
};
$("platter").onpointerup = $("platter").onpointercancel = () => {
  if (!hand) return;
  clearTimeout(hand.still);
  const { wasPlaying } = hand;
  hand = null;
  setPlaying(wasPlaying);
};
$("platter").onkeydown = e => {
  if (!armDown) return;
  if (e.key === "ArrowRight") player.seek(player.at + 3);
  else if (e.key === "ArrowLeft") player.seek(player.at - 3);
  else if (e.key === " " || e.key === "Enter") setPlaying(!player.playing);
  else return;
  e.preventDefault();
};

// ---------- the crate ----------

let albums = [], version = -1, waitingFor = null;

async function refresh() {
  let state = null;
  try {
    state = await (await fetch(`/api/crate?since=${version}`)).json();
    version = state.version;
    if (state.albums) { albums = state.albums; drawBin(); }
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
let note = "";

const tiles = new Map();
function drawBin() {
  const words = $("term").value.toLowerCase().split(/\s+/).filter(Boolean);
  const shown = albums.filter(a => words.every(w => `${a.title} ${a.artist}`.toLowerCase().includes(w)));
  if (!shown.length) {
    const p = document.createElement("p");
    p.textContent = albums.length ? "Not in the crate yet. Press Add to crate to look it up."
      : "The first covers are on their way. This takes a few seconds.";
    return $("bin").replaceChildren(p);
  }
  $("bin").replaceChildren(...shown.map(a => {
    if (!tiles.has(a.id)) {
      const button = document.createElement("button"), img = document.createElement("img");
      img.loading = "lazy";
      img.src = `/api/cover/${a.id}`;
      img.alt = `${a.title} by ${a.artist}`;
      button.title = img.alt;
      button.onclick = () => { if (a.id !== current?.id) putOn(a.id); };
      button.append(img);
      tiles.set(a.id, button);
    }
    return tiles.get(a.id);
  }));
}
function markBin() { for (const [id, tile] of tiles) mark(tile, id === current?.id); }

$("term").oninput = drawBin;
$("dig").onsubmit = async e => {
  e.preventDefault();
  const term = $("term").value.trim();
  if (!term) return $("term").focus();
  waitingFor = term;
  $("count").textContent = `Looking for "${term}"...`;
  await fetch("/api/dig", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ term }) }).catch(() => {});
};
refresh();
