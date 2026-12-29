"""
Needle Drop. Show the camera an album cover and a song from it starts playing.

    python app.py            use it on this computer
    python app.py --phone    also open it on a phone on the same Wi-Fi
"""

import argparse
import socket
import webbrowser
from pathlib import Path
from threading import Timer
from urllib.parse import urlparse

import cv2
import numpy as np
from flask import Flask, Response, abort, jsonify, request, send_file

import crate as crate_module
from crate import Crate

HERE = Path(__file__).parent
app = Flask(__name__, static_folder="static")
app.config["MAX_CONTENT_LENGTH"] = 8 * 1024 * 1024
crate = None    # set in start()


@app.get("/")
@app.get("/spotify")    # where Spotify sends you back to after logging in
def home():
    return app.send_static_file("index.html")


@app.get("/api/crate")
def list_crate():
    return jsonify(crate.snapshot(request.args.get("since", -1, int)))


@app.post("/api/dig")
def dig():
    term = str((request.get_json(silent=True) or {}).get("term", "")).strip()[:100]
    if not term:
        abort(400)
    crate.dig(term)
    return jsonify(ok=True)


@app.post("/api/look")
def look():
    """Body: one JPEG frame. Answer: the album in it and where its corners are."""
    data = np.frombuffer(request.get_data(), np.uint8)
    frame = cv2.imdecode(data, cv2.IMREAD_COLOR) if len(data) else None
    if frame is None:
        abort(400)
    return jsonify(crate.recognizer.look(frame, hint=request.args.get("hint")))


@app.get("/api/cover/<album_id>")
def cover(album_id):
    if album_id not in crate.albums:
        abort(404)
    return send_file(crate.cover_path(album_id).resolve(), max_age=86400)


@app.get("/api/album/<album_id>")
def album(album_id):
    if album_id not in crate.albums:
        abort(404)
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
    songs = crate.albums.get(album_id, {}).get("songs") or []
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


def start():
    global crate
    options = argparse.ArgumentParser(description="Play a song by showing its album cover.")
    options.add_argument("--phone", action="store_true", help="also serve phones on this Wi-Fi")
    options.add_argument("--country", default="us", help="iTunes store to use, e.g. us, gb, in")
    options.add_argument("--port", type=int, default=5050)
    options.add_argument("--no-browser", action="store_true", help="don't open a browser tab")
    args = options.parse_args()

    lines = (HERE / "starter_artists.txt").read_text("utf-8").splitlines()
    starters = [line.strip() for line in lines if line.strip() and not line.startswith("#")]
    print("Opening the crate...")
    crate = Crate(HERE / "data", args.country.lower(), starters)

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
