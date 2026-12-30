"""Run with: python -m pytest. No internet or camera needed, the covers are made up."""

import json
import sys
import time
from pathlib import Path

import cv2
import numpy as np

sys.path.insert(0, str(Path(__file__).parent.parent))
import crate as crate_module
from crate import Crate, _contrast, palette
from recognizer import Recognizer, describe_cover


def make_cover(seed):
    rng = np.random.default_rng(seed)
    color = lambda: tuple(int(v) for v in rng.integers(0, 256, 3))
    image = np.full((600, 600, 3), color(), np.uint8)
    for _ in range(25):
        a, b = (tuple(int(v) for v in rng.integers(0, 600, 2)) for _ in range(2))
        if rng.random() < 0.5:
            cv2.rectangle(image, a, b, color(), -1)
        else:
            cv2.circle(image, a, int(rng.integers(10, 90)), color(), -1)
    return image


def photograph(cover, corners):
    """Paste a cover, in perspective, into a 640x480 frame."""
    H = cv2.getPerspectiveTransform(np.float32([[0, 0], [600, 0], [600, 600], [0, 600]]),
                                    np.float32(corners))
    return cv2.warpPerspective(cv2.GaussianBlur(cover, (0, 0), 0.8), H, (640, 480),
                               borderValue=(90, 110, 100))


def test_finds_the_right_cover_and_its_corners():
    recognizer = Recognizer()
    for i in range(20):
        recognizer.add(str(i), *describe_cover(make_cover(i)))
    corners = [[170, 80], [460, 110], [440, 400], [150, 370]]
    for i in (0, 7, 19):
        found = recognizer.look(photograph(make_cover(i), corners))
        assert found["id"] == str(i)
        assert np.abs(np.array(found["quad"]) * [640, 480] - corners).max() < 6
        assert len(found["spots"]) >= 14


def test_does_not_invent_a_match():
    recognizer = Recognizer()
    for i in range(20):
        recognizer.add(str(i), *describe_cover(make_cover(i)))
    corners = [[170, 80], [460, 110], [440, 400], [150, 370]]
    assert recognizer.look(photograph(make_cover(999), corners))["id"] is None
    assert recognizer.look(np.zeros((480, 640, 3), np.uint8))["id"] is None


def test_text_is_readable_on_every_palette():
    for i in range(40):
        colors = palette(make_cover(i))
        rgb = {k: [int(v[j:j + 2], 16) for j in (1, 3, 5)] for k, v in colors.items()}
        assert _contrast(rgb["ink"], rgb["ground"]) >= 5.9


def test_crate_fills_skips_repeats_and_remembers(tmp_path, monkeypatch):
    def fake_apple(url, timeout=20):
        if "/search" in url:
            return json.dumps({"results": [
                {"collectionId": n, "collectionName": name, "artistName": "A. B. Band",
                 "releaseDate": "1999-01-01", "artworkUrl100": f"https://x/{art}/100x100bb.jpg"}
                for n, name, art in [(1, "First", 1), (2, "First (Deluxe)", 1),
                                     (3, "Second", 3), (4, "Loose - Single", 4)]]}).encode()
        if "rss" in url:
            return b'{"feed": {"results": []}}'
        assert "600x600bb" in url
        return cv2.imencode(".jpg", make_cover(int(url.split("/")[3])))[1].tobytes()

    monkeypatch.setattr(crate_module, "fetch", fake_apple)
    monkeypatch.setattr(crate_module, "PAUSE", 0)
    crate = Crate(tmp_path, starters=[("A.B. Band", "Bands")])
    for _ in range(100):
        if not crate.snapshot()["busy"]:
            break
        time.sleep(0.05)
    titles = {a["title"] for a in crate.albums.values()}
    assert "Second" in titles and len(titles) == 2 and "Loose - Single" not in titles

    time.sleep(0.2)
    again = Crate(tmp_path, starters=[("A.B. Band", "Bands")])
    assert set(again.albums) == set(crate.albums) and len(again.recognizer) == 2
