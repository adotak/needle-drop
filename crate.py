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


def fetch(url, timeout=20):
    request = urllib.request.Request(url, headers={"User-Agent": "needle-drop/1.0"})
    with urllib.request.urlopen(request, timeout=timeout) as response:
        return response.read()


class Crate:
    def __init__(self, folder, country="us", starters=()):
        self.folder = Path(folder)
        self.country = country
        self.recognizer = Recognizer()
        self.albums = {}            # id -> album dict, in the order they arrived
        self.done = set()           # starter searches already finished
        self.version = 0            # goes up whenever something the page shows changes
        self.error = None
        self.last_dig = None
        self._busy = 0
        self._looks = []            # (artist, tiny fingerprint) to spot repeated covers
        self._lock = threading.RLock()
        self._jobs = queue.PriorityQueue()
        self._order = itertools.count()
        for name in ("covers", "spots"):
            (self.folder / name).mkdir(parents=True, exist_ok=True)
        self._load()

        self._add_job(1, "chart", "chart:" + country)
        for artist in starters:
            self._add_job(2, "artist", artist)
        threading.Thread(target=self._work, daemon=True).start()

    # ---- what the server asks for ----

    def snapshot(self, since=-1):
        with self._lock:
            state = {"version": self.version, "busy": self._busy > 0,
                     "error": self.error, "lastDig": self.last_dig}
            if since != self.version:
                state["albums"] = [
                    {k: a[k] for k in ("id", "title", "artist", "year", "colors")}
                    for a in self.albums.values()]
            return state

    def dig(self, term):
        """The person asked for an artist or album. It goes to the front of the queue."""
        self._add_job(0, "dig", term)

    def cover_path(self, album_id):
        return self.folder / "covers" / f"{album_id}.jpg"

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
        if kind != "dig" and term in self.done:
            return
        with self._lock:
            self._busy += 1
        self._jobs.put((priority, next(self._order), kind, term))

    def _work(self):
        while True:
            _, _, kind, term = self._jobs.get()
            retry = False
            try:
                added = self._add_albums(self._find(kind, term))
                self.error = None
                if kind == "dig":
                    self.last_dig = {"term": term, "added": added}
                else:
                    self.done.add(term)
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
            time.sleep(60 if retry else PAUSE)

    def _find(self, kind, term):
        if kind == "chart":
            feed = json.loads(fetch(CHART.format(country=self.country)))["feed"]["results"]
            return [{"id": r["id"], "title": r["name"], "artist": r["artistName"],
                     "year": (r.get("releaseDate") or "")[:4], "art": r["artworkUrl100"],
                     "link": r.get("url")} for r in feed]

        params = {"term": term, "media": "music", "entity": "album", "country": self.country,
                  "limit": 40 if kind == "dig" else 25}
        if kind == "artist":
            params["attribute"] = "artistTerm"
        found = json.loads(fetch(f"{API}/search?" + urllib.parse.urlencode(params)))["results"]
        if kind == "artist":        # skip tribute and karaoke acts
            found = [r for r in found if _plain(r["artistName"]).startswith(_plain(term))]
        return [{"id": str(r["collectionId"]), "title": r["collectionName"],
                 "artist": r["artistName"], "year": r.get("releaseDate", "")[:4],
                 "art": r["artworkUrl100"], "link": r.get("collectionViewUrl")}
                for r in found if r.get("artworkUrl100")]

    def _add_albums(self, found):
        fresh = {a["id"]: a for a in found
                 if a["id"].isdigit() and a["id"] not in self.albums
                 and not a["title"].endswith("- Single")}
        with ThreadPoolExecutor(8) as pool:
            return sum(pool.map(self._add_album, fresh.values()))

    def _add_album(self, album):
        try:
            # Apple serves any size: swap the small one in the address for a big one.
            url = re.sub(r"/\d+x\d+bb", "/600x600bb", album.pop("art"))
            data = fetch(url)
            image = cv2.imdecode(np.frombuffer(data, np.uint8), cv2.IMREAD_COLOR)
            if image is None:
                return False
        except Exception as e:
            print(f"[crate] no cover for {album['title']!r}: {e!r}")
            return False
        look = _fingerprint(image)
        points, packed, small = describe_cover(image)
        album["colors"] = palette(image)
        with self._lock:
            # Deluxe editions often reuse the cover. Two identical covers can't be told apart.
            for artist, other in self._looks:
                if artist == album["artist"] and np.count_nonzero(look != other) <= 5:
                    return False
            self._looks.append((album["artist"], look))
        self.cover_path(album["id"]).write_bytes(data)
        np.savez(self.folder / "spots" / f"{album['id']}.npz", points=points, packed=packed,
                 small=small)
        self.recognizer.add(album["id"], points, packed, small)
        with self._lock:
            self.albums[album["id"]] = album
            self.version += 1
        return True

    # ---- remembering it between runs ----

    def _load(self):
        try:
            saved = json.loads((self.folder / "crate.json").read_text("utf-8"))
        except (OSError, ValueError):
            return
        self.done = set(saved["done"])
        for album in saved["albums"]:
            try:
                spots = np.load(self.folder / "spots" / f"{album['id']}.npz")
                points, packed, small = spots["points"], spots["packed"], spots["small"]
                image = cv2.imread(str(self.cover_path(album["id"])))
                self._looks.append((album["artist"], _fingerprint(image)))
            except Exception:
                continue            # a file is missing or cut short: leave the album out
            self.albums[album["id"]] = album
            self.recognizer.add(album["id"], points, packed, small)

    def _save(self):
        with self._lock:
            text = json.dumps({"done": sorted(self.done), "albums": list(self.albums.values())},
                              ensure_ascii=False)
            # Write beside, then swap, so a crash never leaves half a file.
            temp = self.folder / "crate.json.tmp"
            temp.write_text(text, "utf-8")
            os.replace(temp, self.folder / "crate.json")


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
