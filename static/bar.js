// The player along the bottom: buttons, the position slider, and sliding to change songs.

const $ = id => document.getElementById(id);
const reduced = matchMedia("(prefers-reduced-motion: reduce)").matches;
const clock = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, "0")}`;
const fill = input => input.style.setProperty("--p", `${(input.value - input.min) / (input.max - input.min) * 100}%`);

export class Bar {
  #seeking = false; #open = true; #has = false; #shown = "";

  // on: { next, previous, seek(part 0..1) }
  constructor(on) {
    this.on = on;
    try { this.#open = localStorage.getItem("bar") !== "hidden"; } catch {}
    $("another").onclick = () => this.change(1);
    $("previous").onclick = () => this.change(-1);
    $("tuck").onclick = $("untuck").onclick = () => this.toggle();
    $("list").onclick = () => this.#sheet($("sheet").hidden);
    addEventListener("pointerdown", e => { if (!e.target.closest("#sheet, #list")) this.#sheet(false); });
    addEventListener("keydown", e => { if (e.key === "Escape" && !$("sheet").hidden) { this.#sheet(false); $("list").focus(); } });

    $("seek").oninput = () => { this.#seeking = true; fill($("seek")); $("gone").textContent = clock($("seek").value / 1000 * this.length); };
    $("seek").onchange = () => { this.#seeking = false; on.seek($("seek").value / 1000); };
    for (const id of ["speed", "volume"]) { $(id).addEventListener("input", () => fill($(id))); fill($(id)); }
    fill($("seek"));
    this.#sliding();
    this.#layout();
  }

  length = 30;

  toggle() {
    this.#open = !this.#open;
    try { localStorage.setItem("bar", this.#open ? "shown" : "hidden"); } catch {}
    this.#layout(true);
  }
  get open() { return this.#open; }

  // Nothing to play any more, for example when an album didn't load.
  clear() {
    this.#has = false;
    this.#shown = "";
    $("song").textContent = "No record playing";
    $("who").textContent = "Choose a record from the crate";
    this.#layout();
  }

  #layout(moved) {
    const had = document.activeElement;
    $("bar").hidden = !this.#open;
    $("bar").classList.toggle("idle", !this.#has);
    $("untuck").hidden = this.#open;
    $("untuck").classList.toggle("empty", !this.#has);
    $("middle").inert = $("list").disabled = $("open-in").inert = !this.#has;
    document.body.classList.toggle("unbarred", !this.#open);
    if (!this.#open) this.#sheet(false);
    $("bar").classList.toggle("come", !!moved);
    // The button that was pressed is gone now, so carry on from the one that replaced it.
    if (had?.id === "tuck") $("untuck").focus();
    if (had?.id === "untuck") $("tuck").focus();
  }

  #sheet(open) {
    $("sheet").hidden = !open;
    $("list").setAttribute("aria-expanded", open);
    if (open) ($("songs").querySelector("[aria-current]") ?? $("songs").querySelector("button"))?.focus();
  }

  show({ title, artist, art }) {
    $("song").textContent = title;
    $("who").textContent = artist;
    if (this.#shown !== art) $("art").src = $("untuck").firstElementChild.src = this.#shown = art;
    if (!this.#has) { this.#has = true; this.#layout(); }
  }

  playing(on) { $("untuck").classList.toggle("on", on); }

  draw(at, length) {
    this.length = length;
    if (!this.#has || !this.#open || this.#seeking) return;
    const part = String(Math.round(at / length * 1000));
    if ($("seek").value !== part) { $("seek").value = part; fill($("seek")); }
    const gone = clock(at), whole = clock(length);
    if ($("gone").textContent !== gone) { $("gone").textContent = gone; $("seek").ariaValueText = `${gone} of ${whole}`; }
    if ($("whole").textContent !== whole) $("whole").textContent = whole;
  }

  // Slides the song out on one side and the new one in from the other.
  async change(direction, from = 0) {
    const now = $("now"), away = -direction * ($("slide").clientWidth + 20);
    if (!reduced && !$("bar").hidden) await now.animate(
      [{ transform: `translateX(${from}px)`, opacity: 1 }, { transform: `translateX(${away}px)`, opacity: 0 }], { duration: 150, easing: "ease-in" }).finished;
    this.on[direction > 0 ? "next" : "previous"]();
    now.style.transform = "";
    if (!reduced && !$("bar").hidden) now.animate(
      [{ transform: `translateX(${-away}px)`, opacity: 0 }, { transform: "none", opacity: 1 }], { duration: 220, easing: "cubic-bezier(.2, .9, .3, 1)" });
  }

  #sliding() {
    const slide = $("slide"), now = $("now");
    let start = null, dx = 0;
    slide.onpointerdown = e => { if (e.button || !this.#has) return; start = e.clientX; dx = 0; slide.setPointerCapture(e.pointerId); };
    slide.onpointermove = e => {
      if (start === null) return;
      dx = e.clientX - start;
      now.style.transform = `translateX(${dx}px)`;
    };
    slide.onpointerup = slide.onpointercancel = e => {
      if (start === null) return;
      start = null;
      // Like turning a page: pull it left for the next song, right for the one before.
      if (e.type === "pointerup" && Math.abs(dx) > 60) return this.change(dx < 0 ? 1 : -1, dx);
      if (!reduced && dx) now.animate([{ transform: `translateX(${dx}px)` }, { transform: "none" }], { duration: 180, easing: "ease-out" });
      now.style.transform = "";
    };
  }
}
