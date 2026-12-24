# Earth Rhythms

A web app that shows and plays the planet's rhythms from live open data: day and night, the moon,
tides, ocean swell, wind, air temperature, earthquakes, the solar wind and geomagnetic activity
(aurora). Each rhythm can be
turned on or off for both the map and the sound, so you can watch and hear how they line up.

## How it works

- **Map**: wind drawn as moving particles, a night shadow with a golden-hour band, the aurora oval,
  27 tide stations around the world that swell and shrink with the water, and recent earthquakes.
- **Fractal**: the same live data as one abstract picture (switch with the Map / Fractal buttons).
  See "The fractal view" below.
- **Timeline**: one lane per rhythm at your *listening point* across 5 days (2 past, 3 forecast).
  Drag it to move through time.
- **Cycle dial**: three clocks nested inside each other for the listening point: one day, one moon
  month and one year. Drag a ring to turn time at that ring's pace. Turning the moon or year ring
  leaves the 5 days of measurements, so the map then shows only the computed sun and moon. That is
  how you can watch the night shadow tilt through the seasons.
- **Time-lapse**: plays the 5 days at up to 6 hours per second, so slow cycles become audible.
- **Sound**: built with the browser's Web Audio API. Nothing is pre-recorded; every voice is
  shaped by the data in real time. All pitches use D major pentatonic so the layers don't clash.

| Rhythm | Data | What you hear |
|---|---|---|
| Day & night | Computed (sun position) | Bright chord by day, low drone at night |
| Moon | Computed (moon position + phase) | High shimmer, louder when full and high |
| Tides | Open-Meteo marine API (`sea_level_height_msl`) | Ocean wash swelling at high water |
| Ocean swell | Open-Meteo marine API (swell height and period) | Waves surging at their true pace: an 11 s swell breaks every 11 s |
| Wind | Open-Meteo forecast API | Moving air, louder/higher with speed, panned by direction |
| Temperature | Open-Meteo forecast API | Timeline only |
| Earthquakes | USGS, M2.5+ past 7 days | A bell per quake; bigger = deeper and longer. A low rumble when the waves of an M5.5+ quake reach you |
| Solar wind | NOAA SWPC real-time solar wind (measured, no forecast) | A thin high stream: faster = higher, denser = louder |
| Aurora / Kp | NOAA SWPC planetary Kp | Wavering tones during storms (Kp 3+) |

### The fractal view

The picture is a Julia set. For every pixel the graphics card repeats one step, "square the number,
then add c", and asks whether the result flies away or stays. The border between the two is
crinkled at every scale, like a coastline. One number, c, decides the whole shape, and the time of
day picks c.

| Rhythm | What it does to the picture |
|---|---|
| Time of day | Picks the shape, one lap every 24 hours. Sun height sets the colours |
| Tide | Smooth edge at low water, frayed into spirals at high water |
| Moon | Lights the inside, brightest when full and high |
| Wind | Bends the shape and sends streaks downwind (north is up) |
| Ocean swell | The shape breathes once per real wave |
| Air temperature | Tints the edge, blue when cold, orange when hot |
| Solar wind | How fast the bands stream outwards |
| Aurora / Kp | Green rays from Kp 3 |
| Earthquakes | A shock crosses from the quake's compass direction |
| Resonance | Folds into petals, two for each rhythm lining up |

Tap a rhythm in the list to see it swing from low to high while the rest hold still. Tap the
picture to zoom in (up to 2000×), drag to move, pinch on a phone. The 👁 toggles apply here too.
The mapping is an artistic choice, not a scientific model. The logic is in `js/fractal.js`: `draw`
sets the numbers, `SKY` holds the colours and `FRACTAL_KEY` holds the wording.

### Seismic waves

Every M5+ quake draws its wave front on the map as a ring that spreads at about 4 km per second,
the speed of the surface waves. It takes roughly 80 minutes to reach the far side of the Earth. The
10 min/sec time-lapse speed is the best one for watching this.

### Sharing

- **Share** makes a link that opens the app at the same place and moment
  (`#lat=…&lon=…&place=…&t=…`).
- **Record clip** saves a video of the map with its sound and a caption strip, up to 90 seconds.
  It records in the browser; nothing is uploaded. Most browsers save `.webm`, Safari saves `.mp4`.
- Keys: space plays or pauses, ← → step 10 minutes (shift for an hour), L goes live, V switches view, M toggles
  sound.

### Resonance

Each rhythm has peak moments at the listening point: sunrise, solar noon, sunset, moonrise,
moonset, high and low tide, the warmest and coolest part of the day, wind peaks, magnetic storms
(Kp 5+) and large earthquakes. Each rhythm also owns one note of the natural harmonic series on D.

- As a rhythm nears a peak, its note fades in slightly out of tune, so it wobbles (beats).
- When two or more rhythms peak within about 30 minutes of each other, the notes slide into tune
  and ring as one pure chord.
- On the map, a coloured ring per rhythm wobbles around the listening point at the same rate as
  the sound. When rhythms line up, the rings merge into one glowing circle that sends out ripples.
- On the timeline, a Resonance lane shows the strength over time, with a dot at each peak. Faint
  lines join peaks where two rhythms line up; bright lines mark three or more.

**Resonance hotspots** run the same search at each of the 27 world tide stations (sun, moon and
tide, plus nearby quakes and magnetic storms where auroras happen). They glow on the map while
resonating, and a list shows the upcoming alignments over the next 3 days. Tapping one moves the
listening point there and plays from 90 minutes before the alignment at 10 min/sec, so you can
hear it build, lock in and fade. Air temperature and wind aren't part of hotspots, because that
data is only fetched for the listening point.

Quakes count toward resonance when they're M5+ within 1500 km, or M7+ anywhere. Magnetic storms
(Kp 5+) count only at high geomagnetic latitudes, where auroras can actually be seen.

Rhythms only count toward resonance while their 👁 toggle is on. The logic lives in
`js/resonance.js`.

All data sources are free, need no API key, and allow browser access. Responses are cached in the
browser for 5–90 minutes to stay well inside the free-use limits.

## Running it

There is no build step. It's plain HTML, CSS and JavaScript modules.

```sh
# from this folder
python3 -m http.server 8000
# then open http://localhost:8000
```

Opening `index.html` by double-clicking won't work, because browsers block JavaScript modules
loaded from `file://`. Any static web server will do.

## Publishing it

Because it's static files, GitHub Pages can host it for free: in the repository, go to
**Settings → Pages**, choose "Deploy from a branch", pick the branch and the `/ (root)` folder.

## Files

```
index.html          page layout
css/style.css       look and feel (colours are variables at the top)
js/main.js          wiring: state, controls, playback, readouts
js/data.js          one fetch function per data source
js/astro.js         sun and moon maths
js/map.js           the world map and its layers
js/fractal.js       the fractal view (WebGL)
js/timeline.js      the stacked lanes underneath
js/dial.js          the day / moon month / year dial
js/resonance.js     finds peak moments and how closely they line up
js/audio.js         the sound engine
data/land-110m.json coastlines (Natural Earth via world-atlas, public domain)
vendor/             topojson-client (ISC licence)
```

## Ideas for later

- Real tide-gauge readings (NOAA CO-OPS, Canada's CHS IWLS API) alongside the modelled tides
- A longer window of tide data, so the spring and neap cycle shows in real measurements
- A globe view
