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
| fd_line_<key>.ogg | oneshot, voice | optional Flight Director voice lines; keys: power, fuel, arm, hold, ignition, liftoff, throttle_up, maxq, throttle_back, stage, coast, prograde, circularize, orbit, seat_release, tli, transfer, correction, brake, lunar_orbit, complete, failed (the text of each line is in `src/flight2/director.ts`) |
