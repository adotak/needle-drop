// The crate: covers stand side by side, and you flick through them.
// Click one to play it, or lift it out and drop it on the turntable.

const shelf = document.getElementById("shelf"), lip = document.getElementById("lip");
const deck = document.getElementById("deck");
const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
const GAP = 16;

export class Shelf {
  #list = []; #items = new Map(); #at = 0; #goal = 0; #drawn = null; #playing = null; #touched = false; #spinning = false;
  #empty = document.createElement("p"); #pointed = null;

  // With enough covers the row goes round and round, so positions can be any whole number.
  get #loops() { return this.#list.length > 40; }
  #album(i) { const n = this.#list.length; return this.#list[this.#loops ? ((i % n) + n) % n : i]; }
  // The position nearest to `near` where album number i stands.
  #near(i, near = this.#goal) { const n = this.#list.length; return this.#loops ? i + Math.round((near - i) / n) * n : i; }

  #hops = new Map(); #dancing = false; #reach = 0; #size = 0;

  constructor(onPlay) {
    this.onPlay = onPlay;           // (album id, where its cover is on screen)
    shelf.onpointerdown = e => this.#down(e);
    shelf.addEventListener("wheel", e => {
      // Sideways always flicks. Up and down does too, unless the page needs it to scroll.
      const pageScrolls = document.documentElement.scrollHeight > innerHeight + 2;
      const move = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : pageScrolls ? 0 : e.deltaY;
      if (!move) return;
      e.preventDefault();
      this.#go(this.#goal + move / 90);
    }, { passive: false });
    shelf.onkeydown = e => {
      const jump = { ArrowLeft: -1, ArrowRight: 1, PageUp: -10, PageDown: 10, Home: -1e9, End: 1e9 }[e.key];
      if (Math.abs(jump) > 99) this.#go(this.#near(jump < 0 ? 0 : this.#list.length - 1));
      else if (jump) this.#go(Math.round(this.#goal) + jump);
      else if (e.key === "Enter" || e.key === " ") this.#play(Math.round(this.#goal));
      else return;
      e.preventDefault();
    };
    const point = id => { this.#pointed = id; this.#name(this.#album(Math.round(this.#at))); };
    shelf.addEventListener("pointerover", e => point(e.pointerType === "touch" ? null : e.target.closest(".album")?.dataset.id ?? null));
    shelf.addEventListener("pointerleave", () => point(null));
    new ResizeObserver(() => {
      // Keep an odd number of complete sleeves in view, with one centered.
      const width = shelf.clientWidth, ideal = innerWidth <= 760 ? 97 : innerHeight < 780 ? 118 : 142;
      const slots = Math.max(3, Math.round(((width + GAP) / (ideal + GAP) - 1) / 2) * 2 + 1);
      this.#size = (width + GAP) / slots - GAP;
      this.#reach = (slots - 1) / 2;
      shelf.style.setProperty("--s", this.#size + "px");
      this.#drawn = null;
    }).observe(shelf);
  }

  show(list, emptyText) {
    // New albums can land anywhere in the list. Stay with the one in the middle.
    const middle = this.#album(Math.round(this.#goal))?.id;
    this.#list = list;
    shelf.classList.remove("browsing");
    const now = list.findIndex(a => a.id === middle), moved = now - Math.round(this.#goal);
    if (this.#touched && now >= 0) { this.#goal += moved; this.#at += moved; }
    this.#empty.textContent = emptyText;
    this.#touched ? this.#go(this.#goal) : this.centre();
    this.#drawn = null;
    list.length ? this.#empty.remove() : shelf.append(this.#empty);
  }

  // Go somewhere with covers on both sides.
  centre(at = 12) {
    this.#goal = this.#near(Math.max(0, Math.min(at, this.#list.length - 1)), this.#at);
    this.#at = Math.max(this.#goal - 30, Math.min(this.#at, this.#goal + 30));     // don't fly past hundreds
  }

  browse(direction) {
    const last = this.#list.length - 1;
    shelf.focus({ preventScroll: true });
    shelf.classList.add("browsing");
    const next = Math.round(this.#goal) + direction;
    this.#go(this.#loops ? next : next < 0 ? last : next > last ? 0 : next);
  }

  // The next or previous album, seen from the one that's playing.
  step(by) {
    const at = this.#list.findIndex(a => a.id === this.#playing);
    this.#play(this.#near(at < 0 ? Math.round(this.#goal) : at) + by);
  }

  // Puts an album in the middle and plays it.
  play(id) {
    const i = this.#list.findIndex(a => a.id === id);
    if (i >= 0) this.#play(this.#near(i));
  }

  mark(id) {
    this.#playing = id;
    for (const [key, el] of this.#items) this.#setCurrent(el, key === id);
  }

  bring(id) {
    const i = this.#list.findIndex(a => a.id === id);
    if (i >= 0) this.#go(this.#near(i));
  }

  // Spin through the crate and stop somewhere random.
  async surprise() {
    if (!this.#list.length || this.#spinning) return;
    this.#spinning = true;
    const n = this.#list.length;
    let to = Math.floor(Math.random() * n);
    if (n > 1 && this.#list[to].id === this.#playing) to = (to + 1) % n;
    to = this.#near(to, this.#at);
    // Start at most this far away, or hundreds of covers would have to load on the way.
    const from = Math.max(to - 30, Math.min(to + 30, this.#at));
    if (!calm) {
      const start = performance.now(), time = 1200;
      await new Promise(done => {
        const step = now => {
          const t = Math.min(1, (now - start) / time), ease = 1 - (1 - t) ** 4;
          this.#at = this.#goal = from + (to - from) * ease;
          t < 1 ? requestAnimationFrame(step) : done();
        };
        requestAnimationFrame(step);
      });
    }
    this.#spinning = false;
    this.#go(to);
    this.#play(to);
  }

  // `bands` is how loud the music is, low notes first (0..1), or null. The covers hop to it,
  // with the low notes in the middle.
  draw(bands) {
    if (bands || this.#dancing) this.#dance(bands);
    this.#at += (this.#goal - this.#at) * (calm ? 1 : 0.16);
    if (Math.abs(this.#goal - this.#at) < 0.002) this.#at = this.#goal;
    if (this.#at === this.#drawn) return;
    this.#drawn = this.#at;

    const size = this.#size, reach = this.#reach, seen = new Set();
    const last = this.#list.length - 1;
    const centre = this.#loops ? this.#at : last < 2 * reach ? last / 2
      : Math.max(reach, Math.min(last - reach, this.#at));
    for (let i = Math.floor(centre - reach); i <= Math.ceil(centre + reach); i++) {
      const album = this.#album(i);
      if (!album) continue;
      const el = this.#item(album);
      const x = (i - centre) * (size + GAP);
      el.style.transform = 'translateX(' + x + 'px)';
      el.dataset.i = i;
      const front = String(Math.round(this.#at) === i);
      if (el.ariaSelected !== front) el.ariaSelected = front;
      seen.add(album.id);
      if (!el.isConnected) shelf.append(el);
    }
    for (const [id, el] of this.#items) if (!seen.has(id) && el.isConnected) el.remove();
    // Have the next few ready on both sides.
    for (let n = 1; n < 6; n++) for (const i of [Math.floor(this.#at - reach) - n, Math.ceil(this.#at + reach) + n]) {
      const album = this.#album(i);
      if (album) this.#item(album);
    }

    const front = this.#album(Math.round(this.#at));
    this.#name(front);
    if (!front) shelf.removeAttribute("aria-activedescendant");
    if (front) shelf.setAttribute("aria-activedescendant", `album-${front.id}`);
  }

  #dance(bands) {
    this.#dancing = !!bands;
    for (const [id, el] of this.#items) {
      if (!el.isConnected) continue;
      const want = bands && !calm ? bands[Math.min(bands.length - 1, Math.round(Math.abs(el.dataset.i - this.#at)))] * 15 : 0;
      const old = this.#hops.get(id) ?? 0, hop = old + (want - old) * (want > old ? 0.5 : 0.16);
      if (hop > 0.3) this.#dancing = true;
      if (Math.abs(hop - old) < 0.05) continue;
      this.#hops.set(id, hop);
      el.style.translate = `0 ${(-hop).toFixed(1)}px`;
    }
  }

  // ---- inside ----

  // The line under the covers says which one you're pointing at, or which is in the middle.
  #name(front) {
    const album = this.#list.find(a => a.id === this.#pointed) ?? front;
    const text = album ? `${album.title} by ${album.artist}` : "";
    if (lip.textContent !== text) lip.textContent = text;
  }

  #go(to) {
    this.#touched = true;
    this.#goal = this.#loops ? to : Math.max(0, Math.min(this.#list.length - 1, to));
    this.#at = Math.max(this.#goal - 30, Math.min(this.#at, this.#goal + 30));     // a long way: skip most of it
  }

  #item(album) {
    let el = this.#items.get(album.id);
    if (!el) {
      el = document.createElement("div");
      el.className = "album";
      el.id = `album-${album.id}`;
      el.role = "option";
      el.dataset.id = album.id;
      const img = new Image();
      img.decoding = "async";
      img.src = `/api/cover/${album.id}/small`;
      img.style.background = album.colors.ground;     // until the picture is there
      img.alt = `${album.title} by ${album.artist}`;
      img.draggable = false;
      const title = document.createElement("b"), artist = document.createElement("span");
      title.textContent = album.title;
      artist.textContent = album.artist;
      el.setAttribute("aria-label", img.alt);
      el.title = img.alt;
      el.append(img, title, artist);
      this.#setCurrent(el, album.id === this.#playing);
      this.#items.set(album.id, el);
    }
    return el;
  }

  #setCurrent(el, on) { on ? el.setAttribute("aria-current", "true") : el.removeAttribute("aria-current"); }

  #play(i) {
    if (!this.#loops) i = Math.max(0, Math.min(this.#list.length - 1, i));
    const album = this.#album(i);
    if (!album) return;
    this.#go(i);
    this.onPlay(album.id, this.#items.get(album.id)?.getBoundingClientRect());
  }

  #down(e) {
    if (e.button) return;
    shelf.classList.remove("browsing");
    const start = { x: e.clientX, y: e.clientY, at: this.#at }, el = e.target.closest(".album");
    let mode = null, ghost = null, last = { x: e.clientX, time: e.timeStamp }, speed = 0;
    shelf.setPointerCapture(e.pointerId);

    const over = m => {
      const box = deck.getBoundingClientRect();
      return m.clientX > box.left && m.clientX < box.right && m.clientY > box.top && m.clientY < box.bottom;
    };
    const move = m => {
      const dx = m.clientX - start.x, dy = m.clientY - start.y;
      if (!mode) {
        if (el && e.pointerType !== "touch" && dy < -10 && -dy > Math.abs(dx)) {
          mode = "lift";
          ghost = document.createElement("div");
          ghost.id = "ghost";
          ghost.className = "flying";
          ghost.style.setProperty("--art", `url(/api/cover/${el.dataset.id})`);
          document.body.append(ghost);
          el.classList.add("gone");
        } else if (Math.abs(dx) > 6) mode = "flick";
        else return;
        shelf.classList.add("dragging");
      }
      const ms = Math.max(1, m.timeStamp - last.time);
      speed = speed * 0.6 + (m.clientX - last.x) / ms * 0.4;
      last = { x: m.clientX, time: m.timeStamp };
      if (mode === "flick") {
        this.#go(start.at - dx / (this.#size + GAP));
        this.#at = this.#goal;
      } else {
        ghost.style.transform = `translate(${m.clientX - 75}px, ${m.clientY - 75}px) rotate(${Math.max(-18, Math.min(18, speed * 14))}deg)`;
        ghost.style.left = ghost.style.top = 0;
        deck.classList.toggle("wants", over(m));
      }
    };
    const up = async m => {
      shelf.removeEventListener("pointermove", move);
      shelf.removeEventListener("pointerup", up);
      shelf.removeEventListener("pointercancel", up);
      shelf.classList.remove("dragging");
      deck.classList.remove("wants");
      if (mode === "flick") this.#go(Math.round(this.#goal - (m.timeStamp - last.time < 80 ? speed * 5 : 0)));
      if (!mode && el && m.type === "pointerup") this.#play(+el.dataset.i);
      if (mode === "lift") {
        const box = ghost.getBoundingClientRect(), id = el.dataset.id;
        if (m.type === "pointerup" && over(m)) {
          this.onPlay(id, box);
          ghost.animate({ opacity: 0, scale: 0.9 }, { duration: 350, fill: "forwards" }).finished.then(() => ghost.remove());
        } else {
          // Not on the turntable: it slides back into the crate.
          const home = el.getBoundingClientRect();
          await ghost.animate({ transform: `translate(${home.left}px, ${home.top}px) scale(.9)` }, { duration: calm ? 0 : 260, easing: "ease-in" }).finished;
          ghost.remove();
        }
        el.classList.remove("gone");
      }
    };
    shelf.addEventListener("pointermove", move);
    shelf.addEventListener("pointerup", up);
    shelf.addEventListener("pointercancel", up);
  }
}
