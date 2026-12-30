"""
The record crate: which albums we can recognise, their covers and their songs.

Everything comes from Apple's free iTunes Search API. It needs no key, but allows
only about 20 requests a minute, so background requests are spaced out.
"""

import itertools
import json
import os
import queue
import re
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import cv2
import numpy as np

from recognizer import Recognizer, describe_cover

API = "https://itunes.apple.com"
CHART = "https://rss.applemarketingtools.com/api/v2/{country}/music/most-played/100/albums.json"
PAUSE = 3.5     # seconds between background requests
MOST_ALBUMS = 40    # from one search


def fetch(url, timeout=20):
    request = urllib.request.Request(url, headers={"User-Agent": "needle-drop/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


class Crate:
    """
    On your own computer the crate fills up in the background and is saved to disk.

    With hosted=True it's for a web host like Vercel, where the disk is read-only, nothing
    runs between requests, and each request may reach a different server. The covers are
    then loaded while the site is being built (see build.py), and an album that one server
    hasn't seen yet is looked up when somebody asks for it (see ensure).
    """

    def __init__(self, folder, country="us", starters=(), hosted=False):
        self.folder = Path(folder)
        self.hosted = hosted
        # Where new covers go. Only the temporary folder can be written to on a host.
        self.writable = Path(tempfile.gettempdir()) / "needle-drop" if hosted else self.folder
        self.country = country
        self.recognizer = Recognizer()
        self.albums = {}            # id -> album dict, in the order they arrived
        self.done = set()           # starter searches already finished
        self.version = 0            # goes up whenever something the page shows changes
        self.error = None
        self.last_dig = None
        self._busy = 0
        self._looks = []            # (artist, tiny fingerprint, album id) to spot repeated covers
        self._lock = threading.RLock()
        self._looking = threading.Lock()    # the next two are only used on a host
        self._missing = {}                  # album id -> when we last looked it up
        self._next_tick = 0
        self._jobs = queue.PriorityQueue()
        self._order = itertools.count()
        for name in ("covers", "spots"):
            (self.writable / name).mkdir(parents=True, exist_ok=True)
        self._load()

        self._add_job(1, "chart", country)
        self.shelves = {_plain(artist): shelf for artist, shelf in starters}
        for artist, _ in starters:
            self._add_job(2, "artist", artist)
        if not hosted:
            threading.Thread(target=self._work, daemon=True).start()

    # ---- what the server asks for ----

    def snapshot(self, since=-1):
        with self._lock:
            state = {"version": self.version, "busy": self._busy > 0, "hosted": self.hosted,
                     "error": self.error, "lastDig": self.last_dig}
            if since != self.version:
                state["albums"] = self.list(self.albums)
                state["shelves"] = list(dict.fromkeys(s for s in self.shelves.values() if s))
            return state

    def list(self, ids):
        """What the page needs to know about these albums."""
        return [{**{k: self.albums[i][k] for k in ("id", "title", "artist", "year", "colors")},
                 "shelf": self._shelf(self.albums[i])} for i in ids]

    def _shelf(self, album):
        """Which part of the crate it stands in: a heading from starter_artists.txt, or Charts."""
        for name in _names(album["artist"]):
            if name in self.shelves:
                return self.shelves[name]
        return "Charts" if album.get("chart") else None

    def dig(self, term):
        """The person asked for an artist or album. It goes to the front of the queue."""
        self._add_job(0, "dig", term)

    def search(self, term, **extra):
        """
        Albums in Apple's catalogue, whether we have them or not. Most results are singles,
        so this asks for as many as Apple gives and leaves those out.
        """
        params = {"term": term, "media": "music", "entity": "album", "country": self.country,
                  "limit": 200, **extra}
        found = self._parse(json.loads(fetch(f"{API}/search?" + urllib.parse.urlencode(params)))["results"])
        return [a for a in found if not a["title"].endswith("- Single")][:MOST_ALBUMS]

    def dig_now(self, term):
        """The same, but wait for it. Returns the ids it found, and how many are new."""
        found = self._find("dig", term)
        added = self._add_albums(found)
        return [a["id"] for a in found if a["id"] in self.albums], added

    def ensure(self, ids):
        """
        On a host, another server may have added these albums. Look up the ones this server
        doesn't have, all in one go. Raises an error if Apple can't be reached.
        """
        with self._looking:
            now = time.time()
            ids = [i for i in ids if re.fullmatch(r"\d{1,15}", i) and i not in self.albums
                   and now - self._missing.get(i, 0) > 60]
            if not ids:
                return
            if len(self._missing) > 5000:
                self._missing = {}
            self._missing.update(dict.fromkeys(ids, now))   # don't ask again for a minute
            results = json.loads(fetch(f"{API}/lookup?" + urllib.parse.urlencode(
                {"id": ",".join(ids), "entity": "album", "country": self.country})))["results"]
            with ThreadPoolExecutor(8) as pool:
                list(pool.map(lambda a: self._add_album(a, again=True),
                              [a for a in self._parse(results) if a["id"] in ids]))

    def tick(self):
        """On a host: if the build couldn't load everything, load a little more."""
        if self._busy and time.time() > self._next_tick and self._looking.acquire(blocking=False):
            try:
                self._next_tick = time.time() + PAUSE
                if self.step(wait=False):
                    self._next_tick = time.time() + 60
            finally:
                self._looking.release()

    def cover_path(self, album_id):
        name = Path("covers") / f"{album_id}.jpg"
        return self.writable / name if (self.writable / name).exists() else self.folder / name

    def songs(self, album_id):
        """The album's songs that have a preview. Asked for once, then remembered."""
        album = self.albums[album_id]
        if not album.get("songs"):
            data = json.loads(fetch(f"{API}/lookup?" + urllib.parse.urlencode(
                {"id": album_id, "entity": "song", "country": self.country, "limit": 200})))
            album["songs"] = [
                {"id": str(r["trackId"]), "title": r["trackName"],
                 "artist": r.get("artistName", ""), "preview": r["previewUrl"],
                 "link": r.get("trackViewUrl")}
                for r in data.get("results", [])
                if r.get("wrapperType") == "track" and r.get("previewUrl")]
            self._save()
        return album["songs"]

    # ---- filling the crate, in the background ----

    def _add_job(self, priority, kind, term):
        if kind != "dig" and f"{kind}:{term}" in self.done:
            return
        with self._lock:
            self._busy += 1
        self._jobs.put((priority, next(self._order), kind, term))

    def _work(self):
        while True:
            time.sleep(60 if self.step() else PAUSE)

    def step(self, wait=True):
        """Do the next job in the queue. Returns True if Apple asked us to slow down."""
        try:
            _, _, kind, term = self._jobs.get(block=wait)
        except queue.Empty:
            return False
        retry = False
        try:
            added = self._add_albums(self._find(kind, term))
            self.error = None
            if kind == "dig":
                self.last_dig = {"term": term, "added": added}
            else:
                self.done.add(f"{kind}:{term}")
        except urllib.error.HTTPError as e:
            retry = e.code in (403, 429) and kind != "chart"
            self.error = ("Apple's catalogue is limiting requests. Trying again in a minute."
                          if retry else f"Apple's catalogue answered with error {e.code}.")
        except Exception as e:
            print(f"[crate] {kind} {term!r} failed: {e!r}")
            self.error = "Can't reach Apple's catalogue. Check your internet connection."
        if self.error and kind == "dig" and not retry:
            self.last_dig = {"term": term, "added": 0}
        with self._lock:
            if retry:
                self._jobs.put((0 if kind == "dig" else 2, next(self._order), kind, term))
            else:
                self._busy -= 1
            self.version += 1
        self._save()
        return retry

    def _find(self, kind, term):
        if kind == "chart":
            feed = json.loads(fetch(CHART.format(country=self.country)))["feed"]["results"]
            return [{"chart": True, "id": r["id"], "title": r["name"], "artist": r["artistName"],
                     "year": (r.get("releaseDate") or "")[:4], "art": r["artworkUrl100"],
                     "link": r.get("url")} for r in feed]

        if kind == "dig":
            return self.search(term)
        # Skip tribute and karaoke acts, and others whose name only starts the same.
        return [a for a in self.search(term, attribute="artistTerm") if _plain(term) in _names(a["artist"])]

    @staticmethod
    def _parse(results):
        need = ("collectionId", "collectionName", "artistName", "artworkUrl100")
        return [{"id": str(r["collectionId"]), "title": r["collectionName"],
                 "artist": r["artistName"], "year": (r.get("releaseDate") or "")[:4],
                 "art": r["artworkUrl100"], "link": r.get("collectionViewUrl")}
                for r in results if all(r.get(k) for k in need)]

    def _add_albums(self, found):
        fresh = {a["id"]: a for a in found
                 if a["id"].isdigit() and a["id"] not in self.albums}
        with ThreadPoolExecutor(8) as pool:
            return sum(pool.map(self._add_album, fresh.values()))

    def _add_album(self, album, again=False):
        fetched = self.fetch_cover(album)
        return bool(fetched) and self.keep(*fetched, again=again) == album["id"]

    def fetch_cover(self, album):
        """Return (album, file, picture, what the recogniser needs), or None."""
        album = dict(album)
        try:
            # Apple serves any size: swap the small one in the address for a big one.
            url = re.sub(r"/\d+x\d+bb", "/600x600bb", album.pop("art"))
            data = fetch(url)
            image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
            if image is None:
                return None
            return album, data, image, describe_cover(image)
        except Exception as e:
            print(f"[crate] no cover for {album['title']!r}: {e!r}")
            return None

    def keep(self, album, data, image, cover, again=False):
        """Put an album in the crate. Returns its id, or that of one with the same cover."""
        look = _fingerprint(image)
        points, packed, small = cover
        album["colors"] = palette(image)
        with self._lock:
            # Deluxe editions often reuse the cover. Two identical covers can't be told apart.
            for artist, other, album_id in self._looks:
                if not again and artist == album["artist"] and np.count_nonzero(look != other) <= 5:
                    return album_id
            self._looks.append((album["artist"], look, album["id"]))
        (self.writable / "covers" / f"{album['id']}.jpg").write_bytes(data)
        if not self.hosted:
            np.savez(self.folder / "spots" / f"{album['id']}.npz", points=points, packed=packed,
                     small=small)
        self.recognizer.add(album["id"], points, packed, small)
        with self._lock:
            self.albums[album["id"]] = album
            self.version += 1
        return album["id"]

    # ---- remembering it between runs ----

    def pack(self, folder):
        """Write everything a host needs into one folder. Smaller covers, one file of spots."""
        folder = Path(folder)
        (folder / "covers").mkdir(parents=True, exist_ok=True)
        ids = list(self.albums)
        covers = [self.recognizer.cover(i) for i in ids]
        looks = []
        for i in ids:
            image = cv2.imread(str(self.cover_path(i)))
            looks.append(_fingerprint(image))
            cv2.imwrite(str(folder / "covers" / f"{i}.jpg"), cv2.resize(
                image, (400, 400), interpolation=cv2.INTER_AREA), [cv2.IMWRITE_JPEG_QUALITY, 86])
        if ids:
            np.savez(folder / "pack.npz", ids=ids, counts=[len(c[0]) for c in covers],
                     points=np.concatenate([c[0] for c in covers]),
                     packed=np.concatenate([c[1] for c in covers]),
                     small=np.stack([c[2] for c in covers]), looks=np.stack(looks))
        (folder / "crate.json").write_text(json.dumps(
            {"done": sorted(self.done), "albums": list(self.albums.values())}, ensure_ascii=False), "utf-8")

    def _load_pack(self, albums):
        pack = np.load(self.folder / "pack.npz")
        ends = np.cumsum(pack["counts"])
        points, packed, small, looks = (pack[k] for k in ("points", "packed", "small", "looks"))
        for n, i in enumerate(pack["ids"].tolist()):
            part = slice(ends[n] - pack["counts"][n], ends[n])
            self.albums[i] = albums[i]
            self._looks.append((albums[i]["artist"], looks[n], i))
            self.recognizer.add(i, points[part], packed[part], small[n])

    def _load(self):
        try:
            saved = json.loads((self.folder / "crate.json").read_text("utf-8"))
        except (OSError, ValueError):
            return
        self.done = set(saved["done"])
        if (self.folder / "pack.npz").exists():
            return self._load_pack({a["id"]: a for a in saved["albums"]})
        for album in saved["albums"]:
            try:
                spots = np.load(self.folder / "spots" / f"{album['id']}.npz")
                points, packed, small = spots["points"], spots["packed"], spots["small"]
                image = cv2.imread(str(self.cover_path(album["id"])))
                self._looks.append((album["artist"], _fingerprint(image), album["id"]))
            except Exception:
                continue            # a file is missing or cut short: leave the album out
            self.albums[album["id"]] = album
            self.recognizer.add(album["id"], points, packed, small)

    def _save(self):
        if self.hosted:
            return              # there's no disk to save to
        with self._lock:
            text = json.dumps({"done": sorted(self.done), "albums": list(self.albums.values())},
                              ensure_ascii=False)
            # Write beside, then swap, so a crash never leaves half a file.
            temp = self.folder / "crate.json.tmp"
            temp.write_text(text, "utf-8")
            os.replace(temp, self.folder / "crate.json")


def _names(artist):
    """"PARTYNEXTDOOR & Drake" is by both, and "Tyler, The Creator" is one name."""
    return [_plain(n) for n in (artist, *re.split(r",|&| x | feat\.? | with | and ", artist, flags=re.I))]


def _plain(name):
    """"A. R. Rahman" and "A.R. Rahman" should count as the same name."""
    return re.sub(r"\W", "", name).lower()


def _fingerprint(image):
    """64 yes/no answers to "is this patch brighter than the one to its right?" (dHash)"""
    tiny = cv2.resize(cv2.cvtColor(image, cv2.COLOR_BGR2GRAY), (9, 8), interpolation=cv2.INTER_AREA)
    return (tiny[:, 1:] > tiny[:, :-1]).ravel()


# ---- colours for the page, taken from the cover ----

def palette(image):
    """Pick a background, a readable text colour and an accent from a cover."""
    pixels = cv2.resize(image, (48, 48), interpolation=cv2.INTER_AREA).reshape(-1, 3)
    lab = cv2.cvtColor(pixels[None], cv2.COLOR_BGR2LAB)[0].astype(np.float32)
    cv2.setRNGSeed(7)
    rule = (cv2.TERM_CRITERIA_EPS + cv2.TERM_CRITERIA_MAX_ITER, 20, 0.5)
    _, labels, centres = cv2.kmeans(lab, 6, None, rule, 3, cv2.KMEANS_PP_CENTERS)
    share = np.bincount(labels.ravel(), minlength=6) / len(lab)
    vivid = np.linalg.norm(centres[:, 1:] - 128, axis=1)

    ground = centres[np.argmax(share * (12 + vivid))]
    away = np.linalg.norm(centres - ground, axis=1)
    accent = centres[np.argmax(away * (20 + vivid) * (share > 0.01))]

    ground, accent = _rgb(ground), _rgb(accent)
    dark, light = (22, 18, 28), (255, 253, 248)
    ink = max(dark, light, key=lambda c: _contrast(c, ground))
    # Mid-tones leave no text colour readable, so push them away from the text.
    toward = light if ink == dark else dark
    while _contrast(ink, ground) < 6:
        ground = tuple(round(g + (t - g) * 0.1) for g, t in zip(ground, toward))
    if _contrast(accent, ground) < 1.7:
        accent = ink
    on_accent = max(dark, light, key=lambda c: _contrast(c, accent))
    return {name: "#%02x%02x%02x" % tuple(color) for name, color in
            {"ground": ground, "ink": ink, "accent": accent, "onAccent": on_accent}.items()}


def _rgb(lab):
    pixel = np.uint8([[np.clip(lab, 0, 255)]])
    return tuple(int(v) for v in cv2.cvtColor(pixel, cv2.COLOR_LAB2RGB)[0, 0])


def _contrast(a, b):
    """WCAG contrast ratio, 1 (same) to 21 (black on white)."""
    def brightness(color):
        c = np.array(color) / 255
        c = np.where(c <= 0.04045, c / 12.92, ((c + 0.055) / 1.055) ** 2.4)
        return float(c @ [0.2126, 0.7152, 0.0722])
    high, low = sorted((brightness(a), brightness(b)), reverse=True)
    return (high + 0.05) / (low + 0.05)
