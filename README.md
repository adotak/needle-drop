# Needle Drop

Hold an album cover up to your camera. A record slides out of it, lands on the turntable, and a random song from that album plays.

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

Your browser opens at http://127.0.0.1:5050. Press **Open the camera** and show it a cover. A cover on your phone's screen works as well as a real sleeve.

The first run spends a couple of minutes downloading covers. You can start straight away, and it recognises more as they arrive. They're kept in `data/`, so the next start is quick.

### On your phone

```
python app.py --phone
```

Open the `https://` address it prints on a phone that's on the same Wi-Fi. The browser warns about the certificate because your computer made it itself, so choose to continue. Anyone on that Wi-Fi can open the page while it runs.

## Full songs with Spotify

Out of the box you get Apple's previews, usually 30 seconds long. With Spotify Premium you can play whole songs. Press **Full songs** on the turntable and follow the steps. In short:

1. Log in to [Spotify's developer dashboard](https://developer.spotify.com/dashboard) with your Premium account and create an app.
2. Add `http://127.0.0.1:5050/spotify` as a Redirect URI. It has to match exactly, and `localhost` won't work.
3. Tick Web API and Web Playback SDK, and save.
4. Paste the app's Client ID into Needle Drop and allow access on Spotify's page.

You log in on Spotify's own page, so Needle Drop never sees your password. The login is kept in your browser until you press **Disconnect Spotify**.

Spotify doesn't share the sound itself, so with full songs on:

| | Previews | Full songs |
| --- | --- | --- |
| Needle, stop and start, volume, changing songs | Yes | Yes |
| Moving the record by hand | Scratches | Winds the song back or forward, silently |
| Fist gesture | Muffles | Turns it down |
| Speed, crackle, title and groove that follow the music | Yes | No |

If Spotify doesn't have an album, you get the preview. Full songs only work on the computer that runs the app, without `--phone`.

Spotify's [developer policy](https://developer.spotify.com/policy) covers this: non-commercial use, no mixing Spotify with other audio, and no blending it with another service's content. Needle Drop never plays both at once, but it does use Apple's covers and previews elsewhere, so read the policy before you put a version of this online for other people.

## Hand gestures

With the camera open and an album on, put your phone or cover down and use your hands:

| Do this | To |
| --- | --- |
| Swipe an open hand right or left | Play the next or previous song |
| Hold up an open hand until the ring fills | Stop or start |
| Pinch thumb and index finger, other fingers up, and move sideways | Scratch the record in the air |
| Point one finger up, then raise or lower your hand | Change the volume |
| Make a fist | Muffle the music, like it's next door. Open your hand to let it back in |
| Hold up two fingers | Spin the crate and play a surprise album |
| Hold up rock horns | Play the song again from the start |

Stand so your hand and wrist are both in the picture, with some light on them. Gestures pause while you're holding up a cover. **Turn gestures off** is next to **Close camera**.

The video never leaves your computer. Your browser follows the hand itself with Google's [MediaPipe Hands](https://www.npmjs.com/package/@mediapipe/hands), which it downloads once (about 13 MB). MediaPipe gives 21 points on the hand, and `static/gesture-reader.js` turns those into gestures with plain geometry: a finger is out if its tip is further from the wrist than its middle joint. That's a good file to read, or to add a gesture of your own to.

## Things to play with

- **Scratch.** Grab the record while it plays and move it, backwards too.
- **Move the needle.** Pick up the red end of the tonearm and drop it anywhere in the song, or beside the record to stop.
- **Change the speed** with the fader. It clicks into place at 33 rpm.
- **Flick through the crate** by dragging sideways, or with the arrow keys. Click a cover to play it, or lift it out and drop it on the turntable.
- **Surprise me** spins the crate and plays whatever it stops on.

The title stretches with the music: bass on the left, treble on the right. The groove on the record is the loudness of the song that's playing, wound into a spiral, so the needle sits on exactly what you're hearing.

If your system is set to reduce motion, the animations are switched off.

## What it can recognise

Only albums in the crate, the strip of covers at the bottom. It starts with Apple's top 100 albums and the artists in `starter_artists.txt`. To add more, type an artist or album and press **Add to crate**, or edit that file.

If a cover isn't found:

- fill more of the picture with it
- tilt it so no light reflects off it
- check that it's in the crate

Nearly blank covers, like the Beatles' White Album, have too little detail to recognise.

## How it works

Recognising covers needs no machine-learning model. It's classic computer vision, in `recognizer.py`:

1. **Describe.** SIFT finds up to 500 distinctive spots on each cover and describes each with 128 numbers that barely change when the cover is turned, moved away or dimmed.
2. **Vote.** Spots from the camera frame vote for the cover with the closest description. The top five go through.
3. **Check the geometry.** RANSAC looks for one perspective transform (a homography) that carries the cover's spots onto the frame's. Random look-alikes never agree on one.
4. **Check the picture.** The found cover is flattened and compared as a whole, so a shared logo or sticker isn't enough.

The dots that flash on a cover are the spots from step 3 that agreed with each other. The transform also gives the cover's four corners, which is how the frame and the record stick to it on screen.

The scratching works because the disc's angle *is* the song's position. `scratch-worklet.js` reads the audio at whatever speed the disc turns, backwards included.

| File | What it does |
| --- | --- |
| `app.py` | Web server |
| `recognizer.py` | Finds a cover in a frame |
| `crate.py` | Gets albums, covers and songs, and picks page colours from a cover |
| `static/app.js` | What's playing, page colours, and the glue between the rest |
| `static/camera.js` | Camera, photo, and what's drawn on top of them |
| `static/deck.js` | Record, tonearm, scratching and faders |
| `static/shelf.js` | The crate you flick through |
| `static/gestures.js` | Runs the hand tracker |
| `static/gesture-reader.js` | Turns hand points into gestures |
| `static/gesture-guide.js` | The strip of little hands, and the words that confirm a gesture |
| `static/title.js` | The title that moves with the music |
| `static/player.js`, `static/scratch-worklet.js` | Sound for the previews |
| `static/spotify.js` | Spotify login, finding albums, and full songs |

### Things to try

- Change `MIN_INLIERS` in `recognizer.py` and see when it starts inventing matches.
- Swap SIFT for ORB. It's faster, but how much does it miss?
- Add a fallback that asks a vision model about covers that aren't in the crate.

## Tests

```
pip install pytest
python -m pytest
```

The gesture tests need [Node](https://nodejs.org) instead:

```
node --test tests/gestures.test.mjs
```

## Credits

Covers and 30-second previews come from Apple's [iTunes Search API](https://performance-partners.apple.com/search-api), which needs no key. Previews are streamed and never saved. The covers and music belong to their owners. The font is [Archivo](https://github.com/Omnibus-Type/Archivo), under the SIL Open Font License. Hand tracking is MediaPipe by Google, under Apache 2.0, and `tests/hands.json` holds points it found in its sample photos.
