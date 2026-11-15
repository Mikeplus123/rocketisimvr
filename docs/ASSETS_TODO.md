# Assets to download (the game runs without them: procedural / silent fallbacks)

Put files at the paths below (under `public/`). Nothing else has to change: the loaders pick them up.

## Sounds - `public/audio/*.ogg` (Ogg Vorbis, mono, 44.1 or 48 kHz)
Missing file = the old synthesised sound (where one exists) or silence, one console warning.
Silence at the start / end is trimmed on load; `loop` and `fit` files do not need to be made to loop.

Free sources: NASA audio (public domain) https://www.nasa.gov/audio-and-ringtones/ and
https://images.nasa.gov (filter: audio), Apollo / Shuttle mission audio https://archive.org/details/nasaaudiocollection ,
general effects https://freesound.org (CC0 filter) and https://pixabay.com/sound-effects/ .

| File | Mode | What it should be |
|---|---|---|
| countdown_t60.ogg | oneshot, voice | "T minus sixty seconds" announcement |
| countdown_t10.ogg | oneshot, voice | spoken count 10..1 + "liftoff"; **"liftoff" must be 10.0 s into the file** (`syncPoint` in `src/audio/registry.ts`) |
| ignition.ogg | oneshot | engine start roar, 3-5 s |
| engine_loop.ogg | loop | steady rocket engine rumble, 4-10 s |
| maxq_rattle.ogg | loop | cabin rattle / shaking metal |
| stage_thump.ogg | oneshot | heavy clunk + short hiss (stage separation) |
| booster_sep.ogg | oneshot | double bang (booster separation) |
| engine_cutoff.ogg | oneshot | engine winding down to silence |
| wind_loop.ogg | loop | air rush |
| cabin_fan_loop.ogg | loop | quiet cabin fan / air circulation hum |
| master_alarm.ogg | fit | master alarm tone (any length) |
| switch_click.ogg | oneshot | toggle switch click |
| guard_flip.ogg | oneshot | plastic / metal cover flipping |
| button_press.ogg | oneshot | push button click |
| quindar.ogg | oneshot | Quindar tone (the NASA radio beep) |
| part_grab.ogg | oneshot | soft pick-up |
| snap_click.ogg | oneshot | mechanical latch click |
| part_impact.ogg | oneshot | small plastic / metal knock (volume follows impact speed) |
| throw_whoosh.ogg | oneshot | short whoosh |
| ui_tick.ogg | oneshot | tiny tick |
| airlock_hiss.ogg | fit | air venting hiss |
| hatch.ogg | oneshot | heavy hatch latch |
| suit_breath_loop.ogg | loop | breathing inside a helmet |
| gas_puff.ogg | oneshot | short gas thruster puff |
| mission_complete.ogg | oneshot, music | short success fanfare |
| failure.ogg | oneshot, music | short low failure sting |
| fd_line_<key>.ogg | oneshot, voice | optional Flight Director voice lines; keys: controls, power, fuel, arm, hold, ignition, liftoff, throttle_up, maxq, throttle_back, stage, coast, prograde, circularize, orbit, seat_release, tli, transfer, correction, brake, lunar_orbit, complete, failed (the text of each line is in `src/flight2/director.ts`) |

## Textures - `public/nasa/` (JPEG, equirectangular 2:1)
Already there: `earth_day_2k.jpg`, `earth_night_2k.jpg`. Missing files fall back as noted.

| File | Source | Fallback |
|---|---|---|
| earth_day_4k.jpg (4096x2048, desktop) | Blue Marble: https://svs.gsfc.nasa.gov/5477/ or https://visibleearth.nasa.gov/collection/1484/blue-marble | the 2K file |
| earth_night_4k.jpg (4096x2048, desktop) | Black Marble: https://earthobservatory.nasa.gov/features/NightLights | the 2K file |
| starmap_4k.jpg, starmap_2k.jpg | Deep Star Maps 2020: https://svs.gsfc.nasa.gov/4851/ (convert the EXR to JPEG) | 2600 procedural star points |
| moon_2k.jpg | CGI Moon Kit colour map: https://svs.gsfc.nasa.gov/4720/ | plain grey Moon |

## Models - `public/models/` (GLB), from NASA 3D Resources https://science.nasa.gov/3d-resources/
Axes and real size per model are in the table in `src/core/axes.ts` (`MODELS`): if a download has another up axis,
change `upAxis` / `forwardAxis` there, nowhere else. Missing file = procedural stand-in shape.

| File | Model to download | Real size used |
|---|---|---|
| iss.glb | International Space Station (https://science.nasa.gov/resource/international-space-station-3d-model/) | 109 m |
| hubble.glb | Hubble Space Telescope (https://science.nasa.gov/resource/hubble-space-telescope-3d-model/) | 13.2 m |
| orion.glb | Orion capsule / Orion with service module (search "Orion" on 3D Resources) | 7.9 m |
| landsat9.glb | Landsat 9 or Landsat 8 (search "Landsat" on 3D Resources) | 4.3 m (game value, not from a fact sheet) |

Keep each GLB under ~3 MB / 60k triangles for Quest (decimate in Blender if needed).
