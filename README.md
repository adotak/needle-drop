# Needle Drop

Hold an album cover up to your camera. A record slides out of it, lands on the turntable, and a random song from that album plays. Grab the record with your mouse to scratch it.

![The camera has recognised a cover and a song from it is playing](docs/screenshot.png)

*The covers in this screenshot are made up for testing. Yours will be real ones.*

## Run it

You need Python 3.9 or newer, a webcam and an internet connection.

```
git clone https://github.com/adotak/needle-drop
cd needle-drop
pip install -r requirements.txt
python app.py
```

Your browser opens at http://localhost:5050. Press **Open the camera** and show it a cover. A cover on your phone's screen works as well as a real sleeve.

The first run spends a couple of minutes downloading covers. You can start straight away, and it recognises more as they arrive. They're kept in `data/`, so the next start is quick.

### On your phone

```
python app.py --phone
```

Open the `https://` address it prints on a phone that's on the same Wi-Fi. The browser warns about the certificate because your computer made it itself, so choose to continue. Anyone on that Wi-Fi can open the page while it runs.

## What it can recognise

Only albums in the crate, the strip of covers at the bottom. It starts with Apple's top 100 albums and the artists in `starter_artists.txt`. To add more, type an artist or album and press **Add to crate**, or edit that file.

If a cover isn't found:

- fill more of the picture with it
- tilt it so no light reflects off it
- check that it's in the crate

Nearly blank covers, like the Beatles' White Album, have too little detail to recognise.

## How it works

There's no machine-learning model. It's classic computer vision, in `recognizer.py`:

1. **Describe.** SIFT finds up to 500 distinctive spots on each cover and describes each with 128 numbers that barely change when the cover is turned, moved away or dimmed.
2. **Vote.** Spots from the camera frame vote for the cover with the closest description. The top five go through.
3. **Check the geometry.** RANSAC looks for one perspective transform (a homography) that carries the cover's spots onto the frame's. Random look-alikes never agree on one.
4. **Check the picture.** The found cover is flattened and compared as a whole, so a shared logo or sticker isn't enough.

The transform from step 3 also gives the cover's four corners, which is how the frame and the record stick to it on screen.

The scratching works because the disc's angle *is* the song's position. `scratch-worklet.js` reads the audio at whatever speed the disc turns, backwards included.

| File | What it does |
| --- | --- |
| `app.py` | Web server |
| `recognizer.py` | Finds a cover in a frame |
| `crate.py` | Gets albums, covers and songs, and picks page colours from a cover |
| `static/app.js` | Camera, overlay, turntable and crate |
| `static/player.js`, `static/scratch-worklet.js` | Sound |

### Things to try

- Change `MIN_INLIERS` in `recognizer.py` and see when it starts inventing matches.
- Swap SIFT for ORB. It's faster, but how much does it miss?
- Add a fallback that asks a vision model about covers that aren't in the crate.

## Tests

```
pip install pytest
python -m pytest
```

## Credits

Covers and 30-second previews come from Apple's [iTunes Search API](https://performance-partners.apple.com/search-api), which needs no key. Previews are streamed and never saved. The covers and music belong to their owners. The font is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License.
