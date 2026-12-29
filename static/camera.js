// The camera (or a photo): looks for a cover, and draws on top of the picture.

const $ = id => document.getElementById(id);
const wait = ms => new Promise(done => setTimeout(done, ms));
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const stage = $("stage"), video = $("video"), photo = $("photo"), sleeve = $("sleeve"), slot = $("slot");
const dead = "The app has stopped answering. Is it still running in your terminal?";

const hint = text => { if ($("hint").textContent !== text) $("hint").textContent = text; };

export class Camera {
  #picture = null;          // the <video> or <img> being looked at
  #goal = null;             // the cover's corners, 0..1 of the picture
  #corners = null;          // the same on screen, gliding toward the goal
  #dots = []; #lockedAt = 0; #shot = document.createElement("canvas");

  // onAlbum(id) is called when a cover is found. playing() says which album is on.
  constructor(onAlbum, playing) {
    this.onAlbum = onAlbum;
    this.playing = playing;
    $("close").onclick = () => this.close();
  }

  // ---- looking ----

  async open() {
    if (!navigator.mediaDevices) return hint("The camera needs https. Start the app with --phone and use the https address.");
    hint("Allow the camera when your browser asks.");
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
    this.#show(video);
    this.#watch();
  }

  async usePhoto(file) {
    this.close();
    photo.src = URL.createObjectURL(file);
    try { await photo.decode(); } catch { return hint("That file isn't a picture the browser can open."); }
    this.#show(photo);
    hint("Looking through the crate...");
    try {
      const [found] = await Promise.all([this.#look(), wait(calm ? 0 : 600)]);
      if (this.#picture !== photo) return;
      this.#pop(found);
      if (!found.id) return hint("That album isn't in the crate. Add the artist below, then try the photo again.");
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

  async #look(known) {
    const [w, h] = this.#size(), scale = Math.min(1, 640 / Math.max(w, h)), shot = this.#shot;
    shot.width = Math.round(w * scale);
    shot.height = Math.round(h * scale);
    shot.getContext("2d").drawImage(this.#picture, 0, 0, shot.width, shot.height);
    const body = await new Promise(done => shot.toBlob(done, "image/jpeg", 0.8));
    const answer = await fetch("/api/look" + (known ? `?hint=${known}` : ""), { method: "POST", body });
    if (!answer.ok) throw new Error(`Look answered ${answer.status}`);
    return answer.json();
  }

  async #watch() {
    const stream = video.srcObject, over = () => video.srcObject !== stream;
    let candidate = null, lost = 0, since = performance.now();
    while (!over()) {
      let found;
      try {
        found = await this.#look(candidate);
      } catch {
        if (over()) return;
        hint(dead);
        await wait(1500);
        continue;
      }
      if (over()) return;
      this.#pop(found);

      if (found.id) {
        lost = 0;
        since = performance.now();
        // One lucky frame isn't enough unless it's a very strong match.
        const sure = found.id === candidate || found.inliers >= 40;
        candidate = found.id;
        if (sure) {
          this.#aim(found.quad);
          if (found.id !== this.playing()) this.onAlbum(found.id);
        }
      } else if (++lost > 2) {
        candidate = null;
        this.#aim(null);
      }
      if (!found.id && performance.now() - since > 6000)
        hint("No match yet. Fill more of the picture, tilt away glare, or add the artist below.");
      else if (!this.playing()) hint("Hold an album cover up to the camera.");
      else hint(found.id ? "" : "Show another album to change the record.");
      await wait(found.id ? 15 : 90);
    }
  }

  #show(what) {
    this.#picture = what;
    video.hidden = what !== video;
    photo.hidden = what !== photo;
    $("invite").hidden = !!what;
    $("close").hidden = !what;
    $("close").textContent = what === photo ? "Close photo" : "Close camera";
    this.#corners = null;
    this.#dots = [];
    this.#aim(null);
    sleeve.classList.remove("pull");
    sleeve.hidden = !what;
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
    const [w, h] = this.#size(), W = stage.clientWidth, H = stage.clientHeight;
    const scale = (this.#picture === video ? Math.max : Math.min)(W / w, H / h);
    return [(x - 0.5) * w * scale + W / 2, (y - 0.5) * h * scale + H / 2];
  }

  // The spots the recogniser noticed. On a match, these are the ones that gave it away.
  #pop({ id, spots }) {
    const now = performance.now();
    if (calm || (id && this.#goal && now - this.#lockedAt > 1800)) return;   // seen enough
    for (const spot of spots) if (Math.random() < (id ? 0.3 : 0.45)) this.#dots.push({ spot, hit: !!id, born: now + Math.random() * 120 });
    if (this.#dots.length > 240) this.#dots.splice(0, this.#dots.length - 240);
  }

  draw(now) {
    if (!this.#picture) return;
    const W = stage.clientWidth, H = stage.clientHeight;
    // With no cover in view, the frame waits in the middle.
    const s = Math.min(W, H) * 0.31, x = W / 2, y = H / 2;
    const next = this.#goal?.map(q => this.#onStage(q)) ?? [[x - s, y - s], [x + s, y - s], [x + s, y + s], [x - s, y + s]];
    // Glide between answers from the server, so the frame doesn't twitch.
    const ease = calm ? 1 : this.#goal ? 0.35 : 0.12;
    this.#corners = this.#corners?.map((c, i) => c.map((v, k) => v + (next[i][k] - v) * ease)) ?? next;
    sleeve.style.transform = bend(400, this.#corners);
    this.#drawDots(now, W, H);
  }

  #drawDots(now, W, H) {
    const canvas = $("spots"), ratio = Math.min(2, devicePixelRatio), ctx = canvas.getContext("2d");
    if (canvas.width !== Math.round(W * ratio) || canvas.height !== Math.round(H * ratio)) {
      canvas.width = Math.round(W * ratio);
      canvas.height = Math.round(H * ratio);
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    const color = getComputedStyle(document.documentElement);
    const ground = color.getPropertyValue("--ground"), accent = color.getPropertyValue("--accent");
    this.#dots = this.#dots.filter(d => now - d.born < 520);
    for (const { spot, hit, born } of this.#dots) {
      const t = (now - born) / 520;
      if (t < 0) continue;
      const [x, y] = this.#onStage(spot);
      ctx.globalAlpha = 1 - t * t;
      ctx.fillStyle = ctx.strokeStyle = hit ? accent : ground;
      ctx.beginPath();
      ctx.arc(x, y, hit ? 4 : 2.5, 0, 7);
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(x, y, 3 + t * (hit ? 15 : 8), 0, 7);
      ctx.stroke();
    }
  }

  // Slides a record out of the cover in view. Returns where it ended up on screen.
  async pullRecord(art) {
    if (calm || !this.#goal) return null;
    this.draw(performance.now());
    const middle = this.#corners.reduce((sum, c) => sum + c[0], 0) / 4;
    slot.className = middle > stage.clientWidth / 2 ? "left" : "";   // the side with more room
    sleeve.style.setProperty("--art", art);
    sleeve.classList.remove("pull");
    sleeve.offsetWidth;             // let the browser see the start before the end
    sleeve.classList.add("pull");
    await wait(850);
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
