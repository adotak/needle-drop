# Needle Drop

Hold an album cover up to your camera. A record slides out of it, lands on the turntable, and a random song from that album plays. The whole page takes its colours from the cover, and the record player keeps an eye on you.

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

### On the web

The repo is ready for [Vercel](https://vercel.com): import it there and it deploys by itself. While the site is being built, `build.py` downloads the starter covers from Apple, which takes a few minutes, and they ship with the site.

A web host works differently from your own computer, so a few things change:

- Camera pictures are sent to the site to recognise the cover. They aren't kept.
- Albums you search for are remembered per visitor, in a cookie. The last 60 are kept.
- Everyone shares Apple's limit of about 20 searches a minute.

## Full songs with Spotify

Out of the box you get Apple's previews, usually 30 seconds long. With Spotify Premium you can play whole songs. Press **Full songs** at the top right and follow the steps. In short:

1. Log in to [Spotify's developer dashboard](https://developer.spotify.com/dashboard) with your Premium account and create an app.
2. Add `http://127.0.0.1:5050/spotify` as a Redirect URI. It has to match exactly, and `localhost` won't work. For a site on the web, add `https://your-site/spotify` too.
3. Tick Web API and Web Playback SDK, and save.
4. Paste the app's Client ID into Needle Drop and allow access on Spotify's page.

You log in on Spotify's own page, so Needle Drop never sees your password. The login is kept in your browser until you press **Disconnect Spotify**.

Spotify doesn't share the sound itself, so with full songs on:

| | Previews | Full songs |
| --- | --- | --- |
| Needle, stop and start, volume, changing songs | Yes | Yes |
| Moving the record by hand | Scratches | Winds the song back or forward, silently |
| Fist gesture | Muffles | Turns it down |
| Speed, crackle and a groove that follows the music | Yes | No |

If Spotify doesn't have an album, you get the preview. Full songs work at `127.0.0.1` and on a site on the web, but not with `--phone`.

Spotify's [developer policy](https://developer.spotify.com/policy) covers this: non-commercial use, no mixing Spotify with other audio, and no blending it with another service's content. Needle Drop never plays both at once, but it does use Apple's covers and previews elsewhere, so read the policy before you share a version of this online. A new Spotify app also only lets in people you've added to it in the dashboard, up to 5.

## Hand gestures

With the camera open and the cover out of the way, your hand puts on the album's artwork and controls the music:

| Do this | To |
| --- | --- |
| Swipe an open hand right or left | Play the next or previous song |
| Swipe two fingers right or left | Play the next or previous album |
| Thumbs up | Play |
| Thumbs down | Stop |
| Point one finger up, then raise or lower your hand | Change the volume |
| Point left or right | Skip 10 seconds. Keep pointing to skip more |
| Pinch thumb and index finger, other fingers up, and move sideways | Scratch the record, or wind a full song |
| Make a fist | Muffle the music until you open your hand |
| Hold up two fingers | Play a surprise album |
| Rock horns | Play the song again from the start |
| Thumb and little finger out | Show or hide the player |

The hand button on the camera shows this list, lights up the gesture you're making, and turns gestures on or off. They pause while a cover is in view.

Your hand is followed in the browser itself (in a worker, so the page stays smooth), so no video is sent anywhere for gestures. It's done with Google's [MediaPipe Hands](https://www.npmjs.com/package/@mediapipe/hands), which the browser downloads once (about 13 MB). MediaPipe gives 21 points on the hand, and `static/gesture-reader.js` turns those into gestures with plain geometry: a finger is out if its tip is further from the wrist than its middle joint. That's a good file to read, or to add a gesture of your own to.

## Things to play with

- **The dividers.** Girls, Desi, Bands, Rap and soul, Charts, and Found, which holds the albums you've shown to the camera. The headings and artists come from `starter_artists.txt`, so you can add your own.
- **Guess the cover.** A song plays, and you pick the album it's from. How many in a row can you get?
- **The eyes.** They follow your pointer, your hand and the cover in view, move to the music, and fall asleep when nothing happens. They don't like being poked.
- **The player.** Slide the song sideways to change it, or use the buttons. There's shuffle and repeat too. The arrow on the right hides the player, and the round button brings it back.
- **The record.** Click it to stop or start. Drag it to scratch, backwards too.
- **The needle.** Pick up the end of the tonearm and drop it anywhere in the song, or beside the record to stop.
- **The covers at the bottom.** Click one to play it, or drag it onto the turntable.
- **Search.** Typing mistakes are fine. Enter plays the best match, or finds the album if it isn't there yet. **Find more** adds more by the same artist.

The groove on the record is the loudness of the song that's playing, wound into a spiral, so the needle sits on exactly what you're hearing.

If your system is set to reduce motion, the animations are switched off.

## What it can recognise

Only the albums in the row of covers at the bottom. It starts with Apple's top 100 albums and about 70 artists from `starter_artists.txt`, up to 40 albums each. To add more, search for an artist or album, or edit that file.

If a cover isn't found:

- click on it in the picture. The app looks there first, in more detail, and cameras that can will focus there
- hold it closer
- tilt it so no light reflects off it
- check that you can find it in the search

On your own computer it can also look up covers that aren't there yet, by reading the words on them. That needs two more packages: `pip install rapidocr onnxruntime`.

Nearly blank covers, like the Beatles' White Album, have too little detail to recognise.

## How it works

Recognising covers needs no machine-learning model. It's classic computer vision, in `recognizer.py`:

1. **Describe.** SIFT finds up to 500 distinctive spots on each cover and describes each with 128 numbers that barely change when the cover is turned, moved away or dimmed.
2. **Vote.** Spots from the camera frame vote for the cover with the closest description. Similar spots are grouped beforehand, so each one is compared with about 3% of the crate. Covers that were just ruled out step back to let others have a turn.
3. **Check the geometry.** RANSAC looks for one perspective transform (a homography) that carries the cover's spots onto the frame's. Random look-alikes never agree on one. Two weaker looks in a row can add up to a match.
4. **Check the picture.** The found cover is flattened and compared as a whole, so a shared logo or sticker isn't enough.

The page also alternates between the whole picture and closer crops of it, which is what catches covers that are small or far away. On simulated webcam scenes with 700 covers, this version names a cover in about 0.1 seconds, with harder ones within 0.3.

The dots that flash on a cover are the spots from step 3 that agreed with each other. The transform also gives the cover's four corners, which is how the frame and the record stick to it on screen.

The scratching works because the disc's angle *is* the song's position. `scratch-worklet.js` reads the audio at whatever speed the disc turns, backwards included.

| File | What it does |
| --- | --- |
| `app.py` | Web server |
| `recognizer.py` | Finds a cover in a frame |
| `crate.py` | Gets albums, covers and songs, and picks page colours from a cover |
| `reader.py` | Reads the words on an unknown cover and looks it up (optional) |
| `build.py` | Loads the covers while a web host builds the site |
| `static/app.js` | What's playing, page colours, and the glue between the rest |
| `static/camera.js` | Camera, photo, and what's drawn on top of them |
| `static/deck.js` | Record, tonearm, scratching and faders |
| `static/bar.js` | The player at the bottom |
| `static/shelf.js` | The row of covers |
| `static/colors.js` | Page colours from a cover |
| `static/eyes.js` | The record player's eyes |
| `static/game.js` | Guess the cover |
| `static/gestures.js` | Feeds the camera to the hand tracker |
| `static/hand-worker.js` | The hand tracker, beside the page |
| `static/gesture-reader.js` | Turns hand points into gestures |
| `static/gesture-guide.js` | The list of gestures, and the words that confirm one |
| `static/title.js` | Sizes the album title |
| `static/player.js`, `static/scratch-worklet.js` | Sound for the previews |
| `static/spotify.js` | Spotify login, finding albums, and full songs |

### Things to try

- Change `MIN_INLIERS` in `recognizer.py` and see when it starts inventing matches.
- Swap SIFT for ORB. It's faster, but how much does it miss?
- Give the eyes a new mood in `static/eyes.js`.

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
