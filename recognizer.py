"""
Finds an album cover inside a camera frame. No machine-learning model, just geometry.

How it works, in four steps:

1. SIFT picks a few hundred distinctive spots on every cover and describes each
   one with 128 numbers. The same spot gets nearly the same numbers even when the
   cover is rotated, further away or lit differently.
2. The camera frame gets the same treatment. Each spot in the frame votes for the
   cover that owns its closest description. The covers with most votes go through.
3. For each of those, we ask: is there ONE perspective transform (a homography)
   that carries the cover's spots onto the frame's spots? RANSAC finds the best one
   and counts how many spots agree with it (the inliers).
4. Random look-alike spots never agree on a transform. A real cover does. So enough
   inliers means a match, and the transform tells us where its four corners are.
5. Different albums can share a logo or a "Parental Advisory" sticker, and that part
   alone would pass step 4. So we flatten the found cover and compare the whole
   picture with the original too.
"""

import threading

import cv2
import numpy as np

COVER_SIZE = 400        # covers are resized to this square before SIFT sees them
FRAME_SIZE = 640        # longest side of a camera frame
COVER_SPOTS = 500       # spots kept per cover, used for the careful check
VOTE_SPOTS = 150        # the strongest of those, used for the quick vote
FRAME_SPOTS = 600       # spots kept per camera frame
FRAME_VOTERS = 300      # the strongest of those get to vote
SHORTLIST = 5           # covers that go from the vote to the careful check
MIN_INLIERS = 14        # lower = recognises more, but starts inventing matches
MIN_INLIERS_TRACKING = 9   # we already know the album, we only need its corners
MIN_LIKENESS = 0.45     # how alike the whole pictures must be, from -1 to 1
SMALL = 48              # size of the picture used for that comparison
RATIO = 0.80            # Lowe's ratio test: best match must clearly beat the second


def _root_sift(desc):
    """Normalise so that a plain dot product is a good similarity (1.0 = identical)."""
    desc = desc / (desc.sum(axis=1, keepdims=True) + 1e-7)
    return np.sqrt(desc).astype(np.float32)


def describe(gray, count, favour_middle=False):
    """Return (points, descriptions), strongest spots first."""
    # SIFT objects aren't safe to share between threads, and making one is cheap.
    sift = cv2.SIFT_create(nfeatures=count * (3 if favour_middle else 1),
                           contrastThreshold=0.02)
    keys, desc = sift.detectAndCompute(gray, None)
    if desc is None or len(keys) < 4:
        return np.zeros((0, 2), np.float32), np.zeros((0, 128), np.float32)
    strength = np.array([k.response for k in keys])
    if favour_middle:
        # People hold covers up to the middle. A busy carpet or bookshelf around the
        # edges would otherwise use up all the spots.
        h, w = gray.shape
        away = np.array([[k.pt[0] / w - 0.5, k.pt[1] / h - 0.5] for k in keys])
        strength = strength * np.exp(-(away ** 2).sum(axis=1) / (2 * 0.2 ** 2))
    order = np.argsort(-strength)[:count]
    points = np.float32([keys[i].pt for i in order])
    return points, _root_sift(desc[order])


def describe_cover(image):
    gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
    gray = cv2.resize(gray, (COVER_SIZE, COVER_SIZE), interpolation=cv2.INTER_AREA)
    points, desc = describe(gray, COVER_SPOTS)
    small = cv2.resize(gray, (SMALL, SMALL), interpolation=cv2.INTER_AREA)
    return points, pack(desc), small


def pack(desc):
    """Squeeze descriptions into one byte per number, for disk and memory."""
    return np.round(desc * 255).astype(np.uint8)


def unpack(packed):
    desc = packed.astype(np.float32)
    return desc / (np.linalg.norm(desc, axis=1, keepdims=True) + 1e-7)


class Recognizer:
    def __init__(self):
        self._covers = {}       # album id -> (points, packed descriptions, small picture)
        self._ids = []          # row in the vote -> album id
        self._bank = np.zeros((0, 128), np.float32)   # every cover's vote spots
        self._owner = np.zeros(0, np.int32)           # which album owns each row
        self._stale = False
        self._lock = threading.Lock()

    def __len__(self):
        return len(self._covers)

    def add(self, album_id, points, packed, small):
        with self._lock:
            self._covers[album_id] = (points, packed, small)
            self._stale = True

    def look(self, image, hint=None):
        """
        Return {"id", "inliers", "quad", "spots"}. With no match, id is None and only
        spots is filled in. Corners and spots are 0..1 of the frame.
        """
        h, w = image.shape[:2]
        scale = FRAME_SIZE / max(h, w)
        if scale < 1:
            image = cv2.resize(image, None, fx=scale, fy=scale, interpolation=cv2.INTER_AREA)
        gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
        points, desc = describe(gray, FRAME_SPOTS, favour_middle=True)
        size = gray.shape[1::-1]
        nothing = {"id": None, "spots": (points[:60] / size).round(4).tolist()}
        if len(points) < 8:
            return nothing

        # Already know what's in view? Then only follow that cover. Much faster.
        if hint in self._covers:
            found = self._check(hint, points, desc, gray, MIN_INLIERS_TRACKING)
            if found:
                return found

        found = [self._check(i, points, desc, gray, MIN_INLIERS) for i in self._vote(desc)]
        return max(filter(None, found), key=lambda f: f["inliers"], default=nothing)

    # ---- the two stages ----

    def _vote(self, desc):
        with self._lock:
            if self._stale:
                self._ids = list(self._covers)
                parts = [self._covers[i][1][:VOTE_SPOTS] for i in self._ids]
                self._bank = unpack(np.concatenate(parts))
                self._owner = np.repeat(np.arange(len(parts), dtype=np.int32),
                                        [len(p) for p in parts])
                self._stale = False
            ids, bank, owner = self._ids, self._bank, self._owner
        if not len(bank):
            return []
        desc = desc[:FRAME_VOTERS]
        similarity = desc @ bank.T
        best = similarity.argmax(axis=1)
        strength = similarity[np.arange(len(desc)), best]
        # Weak matches still count, just for less.
        votes = np.bincount(owner[best], weights=np.clip(strength - 0.75, 0, None),
                            minlength=len(ids))
        top = np.argsort(-votes)[:SHORTLIST]
        return [ids[i] for i in top if votes[i] > 0]

    def _check(self, album_id, points, desc, gray, need):
        cover_points, packed, small = self._covers[album_id]
        if len(cover_points) < 8:
            return None
        cover_desc = unpack(packed)
        # For unit vectors, distance = sqrt(2 - 2 * dot product).
        distance = np.sqrt(np.clip(2 - 2 * (cover_desc @ desc.T), 0, None))
        two = np.argpartition(distance, 1, axis=1)[:, :2]
        rows = np.arange(len(distance))
        first, second = distance[rows, two[:, 0]], distance[rows, two[:, 1]]
        good = first < RATIO * second
        if good.sum() < need:
            return None

        cv2.setRNGSeed(7)
        H, mask = cv2.findHomography(cover_points[good], points[two[good, 0]],
                                     cv2.USAC_MAGSAC, 4.0, maxIters=2000, confidence=0.995)
        if H is None:
            return None
        # Several cover spots can land on one frame spot; count that spot once.
        agreeing = np.unique(two[good, 0][mask.ravel() > 0])
        inliers = len(agreeing)
        if inliers < need:
            return None
        quad = _corners(H, gray.shape)
        if quad is None or _likeness(H, gray, small) < MIN_LIKENESS:
            return None
        return {"id": album_id, "inliers": inliers, "quad": quad,
                "spots": (points[agreeing[:80]] / gray.shape[1::-1]).round(4).tolist()}


def _likeness(H, gray, small):
    """Flatten the cover out of the frame and correlate it with the original."""
    shrink = np.diag([SMALL / COVER_SIZE, SMALL / COVER_SIZE, 1.0])
    frame = cv2.GaussianBlur(gray, (0, 0), 2)
    flat = cv2.warpPerspective(frame, shrink @ np.linalg.inv(H), (SMALL, SMALL))
    seen = cv2.warpPerspective(np.ones_like(gray), shrink @ np.linalg.inv(H), (SMALL, SMALL),
                               flags=cv2.INTER_NEAREST) > 0
    if seen.mean() < 0.25:
        return -1.0                     # mostly outside the frame
    a, b = flat[seen].astype(np.float32), small[seen].astype(np.float32)
    a, b = a - a.mean(), b - b.mean()
    return float(a @ b / (np.linalg.norm(a) * np.linalg.norm(b) + 1e-7))


def _corners(H, shape):
    """Where the cover's corners land, or None if that isn't a believable square."""
    s = COVER_SIZE
    square = np.float32([[0, 0], [s, 0], [s, s], [0, s]])
    depth = np.c_[square, np.ones(4)] @ H[2]
    if (depth <= 0).any():
        return None                     # a corner is behind the camera
    quad = cv2.perspectiveTransform(square[None], H)[0]
    area = cv2.contourArea(quad.astype(np.float32), oriented=True)
    h, w = shape
    if not cv2.isContourConvex(quad.astype(np.float32)):
        return None
    if not 0.01 * w * h < abs(area) < 4 * w * h:
        return None
    if np.linalg.det(H) <= 0:
        return None                     # mirror image: covers don't do that
    sides = np.linalg.norm(quad - np.roll(quad, -1, axis=0), axis=1)
    if sides.max() > 5 * sides.min():
        return None
    return (quad / [w, h]).round(4).tolist()
