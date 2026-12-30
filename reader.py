"""
Finds albums that aren't in the crate yet: reads the words on the cover, looks them up in
Apple's catalogue, and lets the recogniser decide whether one of the results is really it.

The reading is done on this computer by RapidOCR. Only the words go to Apple.
"""

import logging
import re
import threading
from concurrent.futures import ThreadPoolExecutor

import cv2
import numpy as np

try:
    from rapidocr import RapidOCR
    logging.getLogger("RapidOCR").setLevel(logging.ERROR)
except ImportError:
    RapidOCR = None     # not installed: everything else still works

SURE = 0.6              # how sure the reader must be about a line, 0 to 1
SEARCHES = 3            # tries in Apple's catalogue for one cover
# Printed on many covers, so useless for finding one.
NOISE = re.compile(r"parental|advisory|explicit|content|stereo|deluxe|edition|remaster", re.I)

_engine = None
_lock = threading.Lock()


def available():
    return RapidOCR is not None


def read_words(image):
    """The lines of text in a picture, biggest first."""
    global _engine
    with _lock:         # one at a time: it uses every processor core as it is
        _engine = _engine or RapidOCR()
        # Small text reads better when there are more pixels to work with.
        scale = 960 / max(image.shape[:2])
        if scale > 1:
            image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
        result = _engine(image)
    lines = []
    for box, text, score in zip(*(x if x is not None else () for x in (result.boxes, result.txts, result.scores))):
        text = re.sub(r"\s+", " ", text).strip()
        letters = re.sub(r"[\W\d_]", "", text)
        if score >= SURE and len(letters) >= 3 and not NOISE.search(text):
            height = np.linalg.norm(np.subtract(box[0], box[3]))
            lines.append((height, text))
    lines.sort(reverse=True)
    return list(dict.fromkeys(text for _, text in lines))


def searches(lines):
    """What to type into the catalogue, best guess first."""
    lines = lines[:5]
    tries = [" ".join(lines[:3]), *lines[:1], " ".join(lines[1:3]), *lines[1:]]
    return list(dict.fromkeys(t[:80] for t in tries if len(t) >= 3))[:SEARCHES]


def discover(image, crate):
    """
    Return (answer, words). The answer looks like Recognizer.look()'s. A newly found album
    has been added to the crate by then.
    """
    words = read_words(image)
    seen = set()
    for term in searches(words):
        found = [a for a in crate.search(term)[:25] if a["id"] not in seen]
        seen.update(a["id"] for a in found)
        with ThreadPoolExecutor(8) as pool:
            covers = [c for c in pool.map(crate.fetch_cover, found) if c]
        best = None
        for album, data, picture, cover in covers:
            answer = crate.recognizer.matches(image, cover)
            if answer.get("inliers", 0) > (best[0]["inliers"] if best else 0):
                best = answer, album, data, picture, cover
        if best:
            answer, *rest = best
            return {**answer, "id": crate.keep(*rest)}, words
    return None, words
