"""
Needle Drop. Show the camera an album cover and a song from it starts playing.

    python app.py            use it on this computer
    python app.py --phone    also open it on a phone on the same Wi-Fi
"""

import argparse
import os
import socket
import webbrowser
from pathlib import Path
from threading import Timer
from urllib.parse import urlparse

import cv2
import numpy as np
from flask import Flask, Response, abort, jsonify, request, send_file

import crate as crate_module
import reader
from crate import Crate

HERE = Path(__file__).parent
app = Flask(__name__, static_folder="static")
app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024
crate = None    # set in start(), or below on a web host
MOST_DUG = 60   # albums remembered per visitor on a web host


@app.get("/")
@app.get("/spotify")    # where Spotify sends you back to after logging in
def home():
    return app.send_static_file("index.html")


def dug():
    """
    On a web host: the albums this visitor has looked up, from a cookie. Each request may
    reach a different server, so this is how they all know about them.
    """
    ids = request.cookies.get("dug", "") if crate.hosted else ""
    return ids.split(".")[:MOST_DUG] if ids else []


@app.get("/api/crate")
def list_crate():
    if crate.hosted:
        crate.tick()
        find(dug())
    return jsonify(crate.snapshot(request.args.get("since", -1, int)))


@app.post("/api/dig")
def dig():
    term = str((request.get_json(silent=True) or {}).get("term", "")).strip()[:100]
    if not term:
        abort(400)
    if not crate.hosted:
        crate.dig(term)
        return jsonify(ok=True)
    try:
        ids, added = crate.dig_now(term)
    except Exception as e:
        print(f"[app] looking for {term!r} failed: {e!r}")
        abort(502)
    answer = jsonify(ok=True, added=added, albums=crate.list(ids))
    ids = [i for i in ids if i not in shipped]
    ids = list(dict.fromkeys(ids + dug()))[:MOST_DUG]
    answer.set_cookie("dug", ".".join(ids), max_age=180 * 86400, httponly=True, samesite="Lax", secure=True)
    return answer


@app.post("/api/look")
def look():
    """Body: one JPEG frame. Answer: the album in it and where its corners are."""
    data = np.frombuffer(request.get_data(), np.uint8)
    frame = cv2.imdecode(data, cv2.IMREAD_COLOR) if len(data) else None
    if frame is None:
        abort(400)
    find(dug())
    return jsonify(crate.recognizer.look(frame, hint=request.args.get("hint"),
                                       who=request.args.get("who", "")[:40]))


def find(ids):
    """Look up albums this server hasn't seen. Returns False if Apple can't be reached."""
    try:
        crate.ensure(ids)
        return True
    except Exception as e:
        print(f"[app] looking up {ids} failed: {e!r}")
        return False


def known(album_id):
    """404 for albums that don't exist, 502 if we can't find out."""
    if album_id in crate.albums:
        return
    reached = not crate.hosted or find(list(dict.fromkeys(dug() + [album_id])))
    if album_id not in crate.albums:
        abort(404 if reached else 502)


@app.post("/api/discover")
def discover():
    """Body: a detailed JPEG of a cover we don't know. Reads it and looks it up."""
    if not reader.available():
        return jsonify(error="reader"), 501
    data = np.frombuffer(request.get_data(), np.uint8)
    frame = cv2.imdecode(data, cv2.IMREAD_COLOR) if len(data) else None
    if frame is None:
        abort(400)
    try:
        found, words = reader.discover(frame, crate)
    except Exception as e:
        print(f"[app] looking up a cover failed: {e!r}")
        abort(502)
    return jsonify(**(found or {"id": None}), words=words[:3],
                   album=crate.albums.get(found["id"]) if found else None)


@app.get("/api/cover/<album_id>")
def cover(album_id):
    known(album_id)
    return send_file(crate.cover_path(album_id).resolve(), max_age=604800)


@app.get("/api/cover/<album_id>/small")
def small_cover(album_id):
    """For the crate, where a whole row of covers has to appear at once."""
    known(album_id)
    image = cv2.resize(cv2.imread(str(crate.cover_path(album_id))), (240, 240), interpolation=cv2.INTER_AREA)
    data = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 82])[1].tobytes()
    answer = Response(data, mimetype="image/jpeg")
    answer.cache_control.max_age = 604800
    return answer


@app.after_request
def keep_near_visitors(answer):
    """On a web host, let it answer for files that don't change until the next version."""
    if crate.hosted and answer.status_code == 200 and request.path.startswith(("/static/", "/api/cover/")):
        answer.headers["CDN-Cache-Control"] = "max-age=604800"
    return answer


@app.get("/api/album/<album_id>")
def album(album_id):
    known(album_id)
    try:
        songs = crate.songs(album_id)
    except Exception as e:
        print(f"[app] songs for {album_id} failed: {e!r}")
        abort(502)
    info = crate.albums[album_id]
    return jsonify({**{k: info.get(k) for k in ("id", "title", "artist", "year", "colors", "link")},
                    "songs": [{k: s[k] for k in ("id", "title", "link")} for s in songs]})


@app.get("/api/preview/<album_id>/<song_id>")
def preview(album_id, song_id):
    """Pass Apple's 30-second preview through, so the page may scratch it. Nothing is saved."""
    known(album_id)
    try:
        songs = crate.songs(album_id)
    except Exception as e:
        print(f"[app] songs for {album_id} failed: {e!r}")
        abort(502)
    song = next((s for s in songs if s["id"] == song_id), None)
    if not song:
        abort(404)
    host = urlparse(song["preview"]).hostname or ""
    if not host.endswith((".apple.com", ".mzstatic.com")):
        abort(404)
    try:
        return Response(crate_module.fetch(song["preview"]), mimetype="audio/mp4")
    except Exception as e:
        print(f"[app] preview {song_id} failed: {e!r}")
        abort(502)


def wifi_address():
    """This computer's address on the local network. Nothing is actually sent."""
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        try:
            s.connect(("192.168.255.255", 1))
            return s.getsockname()[0]
        except OSError:
            return "127.0.0.1"


def starter_artists():
    """Return [(artist, heading it's under)]."""
    heading, artists = None, []
    for line in (HERE / "starter_artists.txt").read_text("utf-8").splitlines():
        line = line.strip()
        if line.startswith("["):
            heading = line.strip("[]")
        elif line and not line.startswith("#"):
            artists.append((line, heading))
    return artists


if os.environ.get("VERCEL"):        # there, nobody calls start()
    crate = Crate(HERE / "hosted", starters=starter_artists(), hosted=True)
    crate.recognizer.warm()         # so that the first look isn't a slow one
    shipped = set(crate.albums)     # what came with the site


def start():
    global crate
    options = argparse.ArgumentParser(description="Play a song by showing its album cover.")
    options.add_argument("--phone", action="store_true", help="also serve phones on this Wi-Fi")
    options.add_argument("--country", default="us", help="iTunes store to use, e.g. us, gb, in")
    options.add_argument("--port", type=int, default=5050)
    options.add_argument("--no-browser", action="store_true", help="don't open a browser tab")
    args = options.parse_args()

    print("Opening the crate...")
    crate = Crate(HERE / "data", args.country.lower(), starter_artists())

    # Browsers only allow the camera on localhost or over https, so phones need https.
    # It's 127.0.0.1 rather than localhost because Spotify's login doesn't accept localhost.
    scheme = "https" if args.phone else "http"
    url = f"{scheme}://127.0.0.1:{args.port}"
    print(f"\n  Needle Drop is at {url}")
    if args.phone:
        print(f"  On your phone:     https://{wifi_address()}:{args.port}")
        print("  The browser will warn about the certificate. It's this computer's own, so continue.")
    print("  Press Ctrl+C to stop.\n")
    if not args.no_browser:
        Timer(1, webbrowser.open, [url]).start()
    app.run("0.0.0.0" if args.phone else "127.0.0.1", args.port, threaded=True,
            ssl_context="adhoc" if args.phone else None)


if __name__ == "__main__":
    start()
