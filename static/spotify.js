// Full songs, for people with Spotify Premium. Has the same controls as Player in
// player.js, so the turntable can work with either one.
//
// You log in on Spotify's own page (OAuth with PKCE), so this app never sees your password
// and needs no secret. The keys it gets back stay in this browser.

const SCOPES = "streaming user-read-email user-read-private user-modify-playback-state";
const SAVED = "spotify";
const API = "https://api.spotify.com/v1";
const wait = ms => new Promise(done => setTimeout(done, ms));

// Spotify accepts 127.0.0.1 but not "localhost".
export const REDIRECT = `${location.origin}/spotify`;

const read = (store, key) => { try { return JSON.parse(store.getItem(key)); } catch { return null; } };

// "The Wall (Deluxe Edition) [Remastered]" and "the wall" should count as the same.
const plain = text => text.toLowerCase().replace(/[([].*?[)\]]/g, "").replace(/ - (ep|single|.*(remaster|edition|version).*)$/, "")
  .normalize("NFKD").replace(/[^\p{L}\p{N}]/gu, "");

export class Spotify extends EventTarget {
  playing = false;
  length = 180;             // seconds
  canScratch = false;       // Spotify doesn't hand over the sound itself, so no scratching
  #keys = read(localStorage, SAVED);          // { id, refresh, access, until }
  #ready = null; #sdk = null; #device = null;
  #base = 0; #since = 0; #speed = 0; #scrubbing = false; #expect = null; #track = null;
  #volume = 0.7; #quiet = false; #asked = 0; #latest = null;

  get connected() { return !!this.#keys?.refresh; }
  get clientId() { return this.#keys?.id ?? ""; }

  // Seconds into the song. Spotify reports now and then, and in between this keeps count.
  get at() {
    const now = this.#base + this.#speed * (performance.now() - this.#since) / 1000;
    return Math.max(0, Math.min(this.length, now));
  }
  #setClock(at, speed) { this.#base = at; this.#since = performance.now(); this.#speed = speed; }

  // ---------- logging in ----------

  async login(id) {
    const letters = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
    const random = n => Array.from(crypto.getRandomValues(new Uint8Array(n)), b => letters[b & 63]).join("");
    const verifier = random(96), state = random(24);
    const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
    const challenge = btoa(String.fromCharCode(...new Uint8Array(hash))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    sessionStorage.setItem("spotify-login", JSON.stringify({ id, verifier, state }));
    location.href = "https://accounts.spotify.com/authorize?" + new URLSearchParams({
      client_id: id, response_type: "code", redirect_uri: REDIRECT, scope: SCOPES,
      code_challenge_method: "S256", code_challenge: challenge, state,
    });
  }

  // Call when the page opens. True if we've just come back from a successful login.
  async finishLogin() {
    if (location.pathname !== "/spotify") return false;
    const answer = new URLSearchParams(location.search), asked = read(sessionStorage, "spotify-login");
    sessionStorage.removeItem("spotify-login");
    history.replaceState(null, "", "/");        // the code shouldn't stay in the address bar
    if (!answer.has("code") && !answer.has("error")) return false;
    if (answer.get("error") === "access_denied") throw new Error("You didn't allow access on Spotify's page, so nothing was connected.");
    if (!asked || answer.get("state") !== asked.state || !answer.has("code")) throw new Error("The login didn't finish properly. Try connecting again.");
    await this.#getKeys(asked.id, {
      grant_type: "authorization_code", code: answer.get("code"), redirect_uri: REDIRECT, code_verifier: asked.verifier,
    });
    return true;
  }

  async #getKeys(id, body) {
    const answer = await fetch("https://accounts.spotify.com/api/token", {
      method: "POST", body: new URLSearchParams({ client_id: id, ...body }),
    });
    const data = await answer.json().catch(() => ({}));
    if (!answer.ok) {
      if (data.error === "invalid_grant" && body.grant_type === "refresh_token") this.logout();
      throw new Error(data.error === "invalid_grant" ? "Your Spotify login has run out. Connect again."
        : `Spotify refused the login (${data.error_description ?? data.error ?? answer.status}). Check the Client ID.`);
    }
    this.#keys = { id, refresh: data.refresh_token ?? this.#keys?.refresh, access: data.access_token, until: Date.now() + (data.expires_in - 60) * 1000 };
    try { localStorage.setItem(SAVED, JSON.stringify(this.#keys)); } catch {}
  }

  #refreshing = null;
  async #token() {
    if (Date.now() > this.#keys.until) {
      // Two refreshes at once could cancel each other out, so share one.
      this.#refreshing ??= this.#getKeys(this.#keys.id, { grant_type: "refresh_token", refresh_token: this.#keys.refresh })
        .finally(() => { this.#refreshing = null; });
      await this.#refreshing;
    }
    return this.#keys.access;
  }

  logout() {
    this.stop();
    this.#sdk?.disconnect();
    this.#sdk = this.#ready = this.#device = this.#keys = null;
    try { localStorage.removeItem(SAVED); } catch {}
  }

  async #call(path, options = {}) {
    const url = path.startsWith("https:") ? path : API + path;
    const answer = await fetch(url, { ...options, headers: { Authorization: `Bearer ${await this.#token()}` } });
    if (answer.ok) return answer.status === 204 ? null : answer.json().catch(() => null);
    const said = (await answer.json().catch(() => null))?.error;
    const error = new Error(answer.status === 429 ? "Spotify is limiting requests. Wait a minute, then try again."
      : answer.status === 403 ? `Spotify said no (${said?.message ?? "403"}). Check that the account that made the Client ID has Premium.`
      : `Spotify answered with error ${answer.status}.`);
    error.status = answer.status;
    throw error;
  }

  // ---------- the player inside this browser ----------

  // Call from a click, or the browser may refuse to play sound.
  wake() {
    this.#sdk?.activateElement();
    this.#ready ??= this.#connect().catch(e => { this.#ready = null; throw e; });
    return this.#ready;
  }

  async #connect() {
    await this.#token();
    if (!window.Spotify) await new Promise((done, fail) => {
      window.onSpotifyWebPlaybackSDKReady = done;
      const script = document.createElement("script");
      script.src = "https://sdk.scdn.co/spotify-player.js";
      script.onerror = () => fail(new Error("Couldn't load Spotify's player. Check your internet."));
      document.head.append(script);
    });
    const sdk = this.#sdk = new window.Spotify.Player({
      name: "Needle Drop", volume: this.#volume,
      getOAuthToken: give => this.#token().then(give, e => this.#trouble(e.message)),
    });
    sdk.activateElement();
    await new Promise((done, fail) => {
      const no = text => () => { fail(new Error(text)); this.#trouble(text); };
      sdk.addListener("ready", ({ device_id }) => { this.#device = device_id; done(); });
      sdk.addListener("not_ready", () => { this.#device = null; });
      sdk.addListener("initialization_error", no("This browser can't play Spotify. Try Chrome or Edge."));
      sdk.addListener("authentication_error", no("Spotify didn't accept the login. Disconnect, then connect again."));
      sdk.addListener("account_error", no("Spotify says this account doesn't have Premium."));
      sdk.addListener("playback_error", ({ message }) => this.#trouble(`Spotify couldn't play that (${message}).`));
      sdk.addListener("autoplay_failed", () => this.#trouble("Your browser blocked the sound. Press Start."));
      sdk.addListener("player_state_changed", state => this.#heard(state));
      setTimeout(() => fail(new Error("Spotify's player didn't start. Try again.")), 15000);
      sdk.connect().then(ok => ok || fail(new Error("Spotify's player couldn't connect.")));
    });
  }

  #trouble(text) { this.dispatchEvent(new CustomEvent("trouble", { detail: text })); }

  #heard(state) {
    if (!state || this.#scrubbing) return;      // null: playing moved to another device
    const track = state.track_window.current_track;
    if (!track) return;
    // Right after we ask for a song, Spotify still talks about the old one.
    if (this.#expect && track.uri !== this.#expect.uri && plain(track.name) !== plain(this.#expect.title) && performance.now() - this.#asked < 4000) return;
    const changed = !this.#expect && this.#track && track.uri !== this.#track;
    this.#expect = null;
    this.#track = track.uri;
    if (state.duration) this.length = state.duration / 1000;
    this.#setClock(state.position / 1000, state.paused ? 0 : 1);
    const was = this.playing;
    this.playing = !state.paused;
    if (changed) this.dispatchEvent(new CustomEvent("track", { detail: { uri: track.uri, title: track.name } }));
    if (was !== this.playing) this.dispatchEvent(new Event("playing"));
  }

  // ---------- finding an album ----------

  // Spotify's version of an album, or null if it doesn't have it.
  async findAlbum({ title, artist }) {
    const name = title.replace(/ - EP$/, "").replace(/\s*[([].*?[)\]]/g, "").trim() || title;
    const q = `${name} ${artist.split(/,| & /)[0]}`;
    const found = (await this.#call("/search?" + new URLSearchParams({ q, type: "album", limit: 10 }))).albums.items.filter(Boolean);
    const score = album => {
      const theirs = album.artists.map(a => plain(a.name)), ours = plain(artist), a = plain(album.name), b = plain(title);
      if (!theirs.some(t => t && (t === ours || ours.includes(t) || t.includes(ours)))) return 0;
      if (a !== b && !(Math.min(a.length, b.length) > 3 && (a.startsWith(b) || b.startsWith(a)))) return 0;
      return (a === b ? 10 : 4) + (album.name.toLowerCase() === title.toLowerCase() ? 3 : 0) + (album.album_type === "single" ? 0 : 2);
    };
    const best = found.map(album => [score(album), album]).sort((a, b) => b[0] - a[0])[0];
    if (!best?.[0]) return null;
    const album = await this.#call(`/albums/${best[1].id}`), songs = album.tracks.items;
    for (let next = album.tracks.next; next;) {
      const page = await this.#call(next);
      songs.push(...page.items);
      next = page.next;
    }
    return {
      title: album.name, artist: album.artists.map(a => a.name).join(", "), year: (album.release_date ?? "").slice(0, 4),
      uri: album.uri, link: album.external_urls.spotify, cover: album.images.at(-1)?.url, on: "spotify",
      songs: songs.filter(s => s.is_playable !== false)
        .map(s => ({ id: s.uri, uri: s.uri, title: s.name, link: s.external_urls?.spotify, length: s.duration_ms / 1000 })),
    };
  }

  // ---------- the same controls as Player ----------

  async start(song, album) {
    this.#expect = this.#latest = song;
    this.#asked = performance.now();
    this.#scrubbing = false;
    this.length = song.length;
    this.#setClock(0, 0);
    const ask = () => this.#call(`/me/player/play?device_id=${this.#device}`, {
      method: "PUT", body: JSON.stringify({ context_uri: album.uri, offset: { uri: song.uri }, position_ms: 0 }),
    });
    try { await ask(); } catch (e) {
      if (e.status !== 404) throw e;            // 404: Spotify hasn't noticed our player yet
      await wait(1200);
      await ask();
    }
    this.#asked = performance.now();
    this.playing = true;
  }

  // For a start() that came too late, because another song was picked meanwhile.
  cancel(song) { if (this.#latest === song) this.stop(); }

  async play() {
    this.playing = true;
    if (this.#scrubbing) {
      const at = this.at;
      this.#setClock(at, 0);
      await this.#sdk.seek(Math.round(at * 1000));
      this.#scrubbing = false;
    }
    await this.#sdk?.resume();
    this.#setClock(this.at, 1);
  }

  stop() {
    this.playing = false;
    this.#setClock(this.at, 0);
    this.#sdk?.pause();
  }

  // A hand on the record: the music pauses, and the song winds back or forward with the disc.
  spin(speed, hand) {
    if (!hand) return;
    if (!this.#scrubbing) { this.#scrubbing = true; this.#sdk?.pause(); }
    this.#setClock(this.at, speed);
  }

  seek(seconds) {
    const at = Math.max(0, Math.min(this.length - 1, seconds));
    this.#setClock(at, this.playing ? 1 : 0);
    this.#sdk?.seek(Math.round(at * 1000));
  }

  setVolume(volume) { this.#volume = volume; this.#sdk?.setVolume(this.#quiet ? volume * 0.2 : volume); }
  muffle(on) { this.#quiet = on; this.setVolume(this.#volume); }
  setRate() {}
  needle() {}               // Spotify doesn't allow other sounds over its music, so no crackle
  levels() { return null; }
}
