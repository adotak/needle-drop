// The camera (or a photo): looks for a cover, and draws on top of the picture.

import { palmCentre, palmSize } from "/static/gesture-reader.js";
import { $, online, still as calm, wait } from "/static/util.js";

const stage = $("stage"), video = $("video"), photo = $("photo"), sleeve = $("sleeve"), slot = $("slot");
const dead = online ? "The site isn't answering. Check your internet connection."
  : "The app has stopped answering. Is it still running in your terminal?";
const me = Math.random().toString(36).slice(2);     // so the server can tell people apart

const hint = text => { if ($("hint").textContent !== text) $("hint").textContent = text; };

// The size of the panel, kept up to date here so that drawing never has to measure the page.
let W = 1, H = 1;
new ResizeObserver(() => { W = stage.clientWidth; H = stage.clientHeight; }).observe(stage);

export class Camera {
  #picture = null;          // the <video> or <img> being looked at
  #goal = null;             // the cover's corners, 0..1 of the picture
  #corners = null;          // the same on screen, gliding toward the goal
  #hand = null;
  mirrored = false;         // you face a laptop's camera, so it's shown as a mirror
  #dots = []; #lockedAt = 0; #turn = 0;
  #focus = null;            // where you clicked, 0..1 of the picture
  #reading = false; #canRead = !online; #readAt = 0; #patience = 4000;
  #glove = document.createElement("canvas"); #shots = [0, 1, 2].map(() => document.createElement("canvas"));
  #box = null; #tiny = null; #before = null; #comparedAt = 0; #movedAt = 0; #colors = null; #inked = false;

  // onAlbum(id) is called when a cover is found. playing() says which album is on.
  // onChange() is called when the camera opens or closes.
  constructor(onAlbum, playing, onChange) {
    this.onAlbum = onAlbum;
    this.onChange = onChange;
    this.playing = playing;
    for (const event of ["scroll", "resize"]) addEventListener(event, () => { this.#box = null; }, { passive: true });
    $("close").onclick = () => this.close();
    $("focus").onclick = () => this.#lookAt(null);
    video.onclick = e => {
      const box = stage.getBoundingClientRect();
      this.#lookAt(this.#onPicture([e.clientX - box.left, e.clientY - box.top]));
    };
  }

  get isLive() { return this.#picture === video; }
  get hasCover() { return !!this.#goal; }

  // ---- looking ----

  async open() {
    if (!navigator.mediaDevices) return hint("The camera needs https. Start the app with --phone and use the https address.");
    hint("Allow the camera when your browser asks."
      + (online ? " Pictures are sent to this site to recognise the cover, and aren't kept." : ""));
    try {
      video.srcObject = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: "environment", width: { ideal: 1280 }, height: { ideal: 720 } },
      });
      await video.play();
    } catch (e) {
      return hint({
        NotAllowedError: "The camera is blocked. Allow it from the icon in the address bar, then try again.",
        NotFoundError: "No camera found. Plug one in, or use a photo.",
        NotReadableError: "Another app is using the camera. Close it, then try again.",
      }[e.name] ?? `The camera didn't start (${e.name}).`);
    }
    this.mirrored = video.srcObject.getVideoTracks()[0].getSettings().facingMode !== "environment";
    this.#show(video);
    this.#watch();
  }

  async usePhoto(file) {
    this.close();
    this.mirrored = false;
    photo.src = URL.createObjectURL(file);
    try { await photo.decode(); } catch { return hint("That file isn't a picture the browser can open."); }
    this.#show(photo);
    hint("Looking through the crate...");
    try {
      const [found] = await Promise.all([this.#look(), wait(calm ? 0 : 600)]);
      if (this.#picture !== photo) return;
      this.#pop(found);
      if (!found.id) {
        if (await this.#read(photo)) return;
        if (this.#picture === photo) hint("Couldn't tell which album that is. Search for it at the top instead.");
        return;
      }
      hint("");
      this.#aim(found.quad);
      this.onAlbum(found.id);
    } catch { hint(dead); }
  }

  close() {
    video.srcObject?.getTracks().forEach(t => t.stop());
    video.srcObject = null;
    this.#show(null);
    hint("");
  }

  // Which part of the picture to send. A small part goes at a higher resolution, so a cover
  // that's far away still has enough detail.
  #part() {
    const box = (x, y, size) => {
      const half = size / 2, middle = v => Math.max(half, Math.min(1 - half, v));
      return { x: middle(x) - half, y: middle(y) - half, size };
    };
    const quad = this.#goal, turn = this.#turn++;
    if (this.#picture === photo) return box(0.5, 0.5, 1);
    if (quad) {     // following a cover: only look around it
      const xs = quad.map(q => q[0]), ys = quad.map(q => q[1]);
      const size = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) * 1.5;
      return box((Math.max(...xs) + Math.min(...xs)) / 2, (Math.max(...ys) + Math.min(...ys)) / 2, Math.max(0.35, Math.min(1, size)));
    }
    if (this.#focus && turn % 4 < 3) return box(...this.#focus, turn % 2 ? 0.34 : 0.5);
    return box(0.5, 0.5, [1, 0.62, 0.42][turn % 3]);
  }

  async #look(known, which = 0) {
    const [w, h] = this.#size(), shot = this.#shots[which], part = this.#part();
    const scale = Math.min(1, 640 / Math.max(w * part.size, h * part.size));
    shot.width = Math.round(w * part.size * scale);
    shot.height = Math.round(h * part.size * scale);
    shot.getContext("2d").drawImage(this.#picture, w * part.x, h * part.y, w * part.size, h * part.size, 0, 0, shot.width, shot.height);
    const body = await new Promise(done => shot.toBlob(done, "image/jpeg", 0.8));
    const answer = await fetch(`/api/look?who=${me}` + (known ? `&hint=${known}` : ""), { method: "POST", body });
    if (!answer.ok) throw new Error(`Look answered ${answer.status}`);
    const found = await answer.json(), whole = ([x, y]) => [part.x + x * part.size, part.y + y * part.size];
    return { ...found, spots: found.spots.map(whole), quad: found.quad?.map(whole) };
  }

  // A click on the picture: look there first, and let the camera focus there if it can.
  #lookAt(point) {
    if (point && !this.isLive) return;
    this.#focus = point;
    this.#turn = 0;
    this.#patience = 4000;
    this.#movedAt = performance.now();      // look again, even if nothing moved
    $("focus").hidden = !point;
    const track = video.srcObject?.getVideoTracks()[0], can = track?.getCapabilities?.() ?? {};
    const modes = can.focusMode ?? [], want = point ? ["single-shot", "continuous"] : ["continuous"];
    const mode = want.find(m => modes.includes(m)), set = {};
    if (mode) set.focusMode = mode;
    if (point && can.pointsOfInterest) set.pointsOfInterest = [{ x: point[0], y: point[1] }];
    if (Object.keys(set).length) track.applyConstraints({ advanced: [set] }).catch(() => {});
  }

  // Returns true if it found the album. Runs beside the normal looking, which goes on.
  async #read(picture) {
    if (this.#reading || !this.#canRead) return false;
    this.#reading = true;
    if (picture === photo) hint("Reading the cover...");
    const stream = video.srcObject, over = () => this.#picture !== picture || video.srcObject !== stream;
    const [w, h] = this.#size(), size = picture === photo ? 1 : this.#focus ? 0.55 : 0.85;
    const at = v => Math.max(0, Math.min(1 - size, v - size / 2));
    const part = this.#focus ? { x: at(this.#focus[0]), y: at(this.#focus[1]) } : { x: (1 - size) / 2, y: (1 - size) / 2 };
    try {
      const shot = document.createElement("canvas"), scale = Math.min(1, 1280 / Math.max(w * size, h * size));
      shot.width = Math.round(w * size * scale);
      shot.height = Math.round(h * size * scale);
      shot.getContext("2d").drawImage(picture, w * part.x, h * part.y, w * size, h * size, 0, 0, shot.width, shot.height);
      const body = await new Promise(done => shot.toBlob(done, "image/jpeg", 0.9));
      const answer = await fetch("/api/discover", { method: "POST", body });
      if (answer.status === 501) {
        this.#canRead = false;
        return false;
      }
      if (!answer.ok || over()) return false;
      const found = await answer.json();
      // Nothing to read in this room? Then ask less and less often.
      this.#patience = found.words.length ? 4000 : Math.min(30000, this.#patience * 2);
      if (!found.id || this.#goal) return false;
      hint("");
      this.#aim(found.quad.map(([x, y]) => [part.x + x * size, part.y + y * size]));
      if (found.id !== this.playing()) this.onAlbum(found.id, found.album);
      return true;
    } catch (e) {
      console.error(e);
      return false;
    } finally {
      this.#reading = false;
      this.#readAt = performance.now();
    }
  }

  // Keeps looking until the camera closes. A web host is far away, so there several looks
  // are on their way at once, each at another part of the picture.
  async #watch() {
    const stream = video.srcObject, over = () => video.srcObject !== stream;
    const seen = { candidate: null, lost: 0, since: performance.now(), latest: 0 };
    let sent = 0;
    const looker = async n => {
      await wait(n * 110);
      while (!over()) {
        const quiet = this.playing() && !this.#goal;        // music's on and there's no cover in view
        // Nothing moved since the last looks found nothing? Then another look won't either.
        if (document.hidden || (n && (quiet || this.#goal)) || (!this.#goal && this.#motionless())) {
          await wait(200);
          continue;
        }
        const number = ++sent;
        let found = null;
        try { found = await this.#look(seen.candidate, n); } catch (e) { console.warn(e); }
        if (over()) return;
        if (!found) { hint(dead); await wait(1500); continue; }
        if (number > seen.latest) { seen.latest = number; this.#judge(found, seen); }
        else if (found.id) this.#judge(found, seen);        // late, but it saw something
        await wait(quiet && !found.id ? (online ? 450 : 160) : 15);
      }
    };
    for (let n = 0; n < (online ? 3 : 1); n++) looker(n);
  }

  #judge(found, seen) {
    this.#pop(found);
    if (found.id) {
      seen.lost = 0;
      seen.since = performance.now();
      // One lucky frame isn't enough unless it's a very strong match.
      const sure = found.id === seen.candidate || found.inliers >= 20;
      seen.candidate = found.id;
      if (sure) {
        this.#aim(found.quad);
        if (found.id !== this.playing()) this.onAlbum(found.id);
      }
    } else if (++seen.lost > 2 && performance.now() - seen.since > 600) {
      seen.candidate = null;
      this.#aim(null);
    }
    // An album we don't know? Read what it says and look it up.
    const now = performance.now(), waiting = now - Math.max(seen.since, this.#readAt);
    if (!found.id && (this.#focus ? waiting > 1200 : !this.playing() && waiting > this.#patience)) this.#read(video);

    if (this.#reading && this.#canRead) hint("Reading the cover...");
    else if (this.playing()) hint("");
    else if (!found.id && now - seen.since > 6000)
      hint("No match yet. Hold it closer, tilt away glare, or click on it here.");
    else hint("Hold an album cover up to the camera.");
  }

  // True once the picture has been the same for two seconds.
  #motionless() {
    const now = performance.now(), W = 24, H = 14, ctx = this.#tiny ??= Object.assign(document.createElement("canvas"), { width: W, height: H })
      .getContext("2d", { willReadFrequently: true });
    if (now - this.#comparedAt > 150) {
      this.#comparedAt = now;
      ctx.drawImage(video, 0, 0, W, H);
      const { data } = ctx.getImageData(0, 0, W, H), before = this.#before;
      let most = before ? 0 : 255;
      for (let i = 1; before && i < data.length; i += 4) most = Math.max(most, Math.abs(data[i] - before[i]));
      if (most > 14) { this.#before = data; this.#movedAt = now; }
    }
    return now - this.#movedAt > 2000;
  }

  #show(what) {
    this.#picture = what;
    video.hidden = what !== video;
    photo.hidden = what !== photo;
    $("invite").hidden = !!what;
    const from = document.activeElement;
    $("tools").hidden = !what;
    $("gestures").hidden = what !== video;
    video.classList.toggle("mirrored", this.mirrored);
    $("close").ariaLabel = $("close").title = what === photo ? "Close the photo" : "Close the camera";
    this.#lookAt(null);
    this.#corners = null;
    this.#dots = [];
    this.#hand = null;
    this.#aim(null);
    sleeve.classList.remove("pull");
    sleeve.hidden = !what;
    if (from?.id === "open" || from?.id === "file") $("close").focus();
    if (from?.id === "close") $("open").focus();
    this.onChange();
  }

  // ---- drawing on the picture ----

  #aim(quad) {
    if (quad && !this.#goal) this.#lockedAt = performance.now();
    this.#goal = quad;
    sleeve.classList.toggle("lock", !!quad);
  }

  #size() {
    return this.#picture === video ? [video.videoWidth, video.videoHeight] : [photo.naturalWidth, photo.naturalHeight];
  }

  // Where a 0..1 point of the picture lands on screen (object-fit: cover or contain).
  #onStage([x, y]) {
    if (this.mirrored) x = 1 - x;
    const [w, h] = this.#size();
    const scale = (this.#picture === video ? Math.max : Math.min)(W / w, H / h);
    return [(x - 0.5) * w * scale + W / 2, (y - 0.5) * h * scale + H / 2];
  }

  #onPicture([x, y]) {
    const [w, h] = this.#size(), scale = Math.max(W / w, H / h);
    const px = (x - W / 2) / (w * scale) + 0.5;
    return [this.mirrored ? 1 - px : px, (y - H / 2) / (h * scale) + 0.5];
  }

  // The spots that gave a cover away, shown for a moment when it's found.
  #pop({ id, spots }) {
    const now = performance.now();
    if (calm || !id || !this.#goal || now - this.#lockedAt > 500) return;
    for (const spot of spots) if (Math.random() < 0.3) this.#dots.push({ spot, born: now + Math.random() * 200 });
  }

  // `hand` has the points to draw (0..1, as shown on screen), the pose, its progress, the
  // album's art (an <img>, or null) and how far the record has turned, in degrees.
  draw(now, hand) {
    if (!this.#picture) return;
    if (this.#goal) {
      const next = this.#goal.map(q => this.#onStage(q));
      // Glide between answers from the server, so the frame doesn't twitch.
      this.#corners = this.#corners?.map((c, i) => c.map((v, k) => v + (next[i][k] - v) * (calm ? 1 : 0.4))) ?? next;
      sleeve.style.transform = bend(400, this.#corners);
    } else this.#corners = null;
    if (this.#focus) {
      const [x, y] = this.#onStage(this.#focus);
      $("focus").style.left = `${x}px`;
      $("focus").style.top = `${y}px`;
    }

    this.#dots = this.#dots.filter(d => now - d.born < 600);
    const busy = this.#dots.length || (hand?.points && !this.hasCover);
    if (!busy) this.#hand = null;
    if (!busy && !this.#inked) return;
    this.#inked = !!busy;
    const canvas = $("ink"), ratio = Math.min(1.5, devicePixelRatio), ctx = canvas.getContext("2d");
    if (canvas.width !== Math.round(W * ratio) || canvas.height !== Math.round(H * ratio)) {
      canvas.width = Math.round(W * ratio);
      canvas.height = Math.round(H * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    this.#colors ??= Object.fromEntries(["--accent", "--ground"].map(name => [name, getComputedStyle(document.documentElement).getPropertyValue(name)]));
    const color = name => this.#colors[name];
    ctx.fillStyle = color("--accent");
    for (const { spot, born } of this.#dots) {
      const t = Math.max(0, (now - born) / 600), [x, y] = this.#onStage(spot);
      ctx.globalAlpha = 1 - t;
      ctx.beginPath();
      ctx.arc(x, y, 1.5 + 4 * t, 0, 7);
      ctx.fill();
    }
    ctx.globalAlpha = 1;
    this.#drawHand(ctx, hand, color, ratio);
  }

  // Your hand wears the album cover, like a glove cut out of the sleeve.
  #drawHand(ctx, hand, color, ratio) {
    if (!hand?.points || this.hasCover) { this.#hand = null; return; }
    // The points are already mirrored, so undo what #onStage does about that.
    const goal = hand.points.map(([x, y]) => this.#onStage([this.mirrored ? 1 - x : x, y]));
    this.#hand = this.#hand?.map((p, i) => p.map((v, k) => v + (goal[i][k] - v) * (calm ? 1 : 0.55))) ?? goal;
    const p = this.#hand, size = palmSize(p), [x, y] = palmCentre(p), accent = color("--accent"), ground = color("--ground");

    // The shape is drawn on its own canvas first, then filled with the cover.
    const box = Math.ceil(size * 4.6), glove = this.#glove, g = glove.getContext("2d");
    if (glove.width !== 640) glove.width = glove.height = 640;
    const zoom = glove.width / box;
    g.globalCompositeOperation = "source-over";
    g.setTransform(1, 0, 0, 1, 0, 0);
    g.clearRect(0, 0, 640, 640);
    g.setTransform(zoom, 0, 0, zoom, (box / 2 - x) * zoom, (box / 2 - y) * zoom);
    g.lineCap = g.lineJoin = "round";
    const shape = extra => {
      g.lineWidth = size * 0.3 + extra;
      g.beginPath();
      for (const bone of [[1, 2, 3, 4], [5, 6, 7, 8], [9, 10, 11, 12], [13, 14, 15, 16], [17, 18, 19, 20]])
        bone.forEach((i, n) => n ? g.lineTo(...p[i]) : g.moveTo(...p[i]));
      g.stroke();
      g.beginPath();
      [0, 1, 5, 9, 13, 17].forEach((i, n) => n ? g.lineTo(...p[i]) : g.moveTo(...p[i]));
      g.closePath();
      g.fill();
      g.stroke();
    };
    g.strokeStyle = g.fillStyle = "#000";
    shape(0);
    g.globalCompositeOperation = "source-in";
    if (hand.art?.naturalWidth) {
      const wide = size * 3.4;
      g.drawImage(hand.art, x - wide / 2, y - wide * 0.62, wide, wide);
    } else { g.fillStyle = accent; g.fillRect(x - box, y - box, box * 2, box * 2); }
    g.globalCompositeOperation = "destination-over";
    g.strokeStyle = g.fillStyle = ground;       // a thin edge, so it stands out from any room
    shape(Math.max(5, size * 0.09));
    ctx.drawImage(glove, x - box / 2, y - box / 2, box, box);

    if (hand.pose === "pinch") this.#drawRecord(ctx, (p[4][0] + p[8][0]) / 2, (p[4][1] + p[8][1]) / 2, size * 0.62, hand, accent);
    if (hand.progress > 0.05) {     // a held gesture: the ring fills, then it happens
      ctx.lineCap = "round";
      ctx.lineWidth = Math.max(5, size * 0.09);
      for (const [style, part] of [[ground, 1], [accent, hand.progress]]) {
        ctx.strokeStyle = style;
        ctx.beginPath();
        ctx.arc(x, y - size * 0.25, size * 1.5, -Math.PI / 2, -Math.PI / 2 + part * 2 * Math.PI);
        ctx.stroke();
      }
    }
  }

  // While you scratch, a small record turns between your fingers.
  #drawRecord(ctx, x, y, radius, { art, turned }, accent) {
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(turned * Math.PI / 180);
    ctx.fillStyle = "#1a171e";
    ctx.beginPath();
    ctx.arc(0, 0, radius, 0, 7);
    ctx.fill();
    ctx.strokeStyle = "#3a3542";
    ctx.lineWidth = 1;
    for (const r of [0.6, 0.72, 0.84]) { ctx.beginPath(); ctx.arc(0, 0, radius * r, 0, 7); ctx.stroke(); }
    ctx.beginPath();
    ctx.arc(0, 0, radius * 0.46, 0, 7);
    ctx.fillStyle = accent;
    ctx.fill();
    ctx.clip();
    if (art?.naturalWidth) ctx.drawImage(art, -radius * 0.46, -radius * 0.46, radius * 0.92, radius * 0.92);
    ctx.restore();
  }

  // The page has new colours.
  recolor() { this.#colors = null; }

  // From 0..1 of the picture, as shown, to a spot on the page.
  toPage([x, y]) {
    const box = this.#box ??= stage.getBoundingClientRect(), at = this.#onStage([this.mirrored ? 1 - x : x, y]);
    return [at[0] + box.left, at[1] + box.top];
  }

  // The middle of the cover in view, on screen. Null without one.
  get spot() {
    if (!this.#corners) return null;
    const box = this.#box ??= stage.getBoundingClientRect();
    return [0, 1].map(k => this.#corners.reduce((sum, c) => sum + c[k], 0) / 4 + (k ? box.top : box.left));
  }

  // Slides a record out of the cover in view. Returns where it ended up on screen.
  async pullRecord(art) {
    if (calm || !this.#goal) return null;
    this.draw(performance.now(), null);
    const middle = this.#corners.reduce((sum, c) => sum + c[0], 0) / 4;
    // The side with more room. In a mirror, the cover's left is on the right.
    slot.className = (middle > W / 2) !== this.mirrored ? "left" : "";
    sleeve.style.setProperty("--art", art);
    sleeve.classList.remove("pull");
    sleeve.offsetWidth;             // let the browser see the start before the end
    sleeve.classList.add("pull");
    await wait(560);
    const box = slot.firstElementChild.getBoundingClientRect();
    sleeve.classList.remove("pull");
    return box;
  }
}

// The homography that carries a size x size square onto four corners, as a CSS matrix.
function bend(size, [[x0, y0], [x1, y1], [x2, y2], [x3, y3]]) {
  const dx1 = x1 - x2, dx2 = x3 - x2, dy1 = y1 - y2, dy2 = y3 - y2;
  const sx = x0 - x1 + x2 - x3, sy = y0 - y1 + y2 - y3, d = dx1 * dy2 - dx2 * dy1;
  const g = (sx * dy2 - dx2 * sy) / d, h = (dx1 * sy - sx * dy1) / d;
  const m = [x1 - x0 + g * x1, y1 - y0 + g * y1, 0, g,
             x3 - x0 + h * x3, y3 - y0 + h * y3, 0, h, 0, 0, 1, 0, x0, y0, 0, 1];
  return `matrix3d(${m.map((v, i) => (i < 8 ? v / size : v).toFixed(8))})`;
}
