"""
Runs while a web host like Vercel builds the site: loads the starter albums, so that they
ship with it. Not needed on your own computer, where app.py does this by itself.
"""

import tempfile
import time

import crate as crate_module
from app import HERE, starter_artists

LONGEST = 12 * 60       # seconds. What's missing by then is loaded when people visit.

if __name__ == "__main__":
    started = time.time()
    crate = crate_module.Crate(tempfile.mkdtemp(), starters=starter_artists(), hosted=True)
    while crate.snapshot()["busy"] and time.time() - started < LONGEST:
        slow_down = crate.step()
        print(f"{len(crate.albums)} albums so far. {crate.error or ''}", flush=True)
        time.sleep(45 if slow_down else crate_module.PAUSE)
    crate.pack(HERE / "hosted")
    print(f"Packed {len(crate.albums)} albums in {time.time() - started:.0f} seconds.")
