![Soar: Let the wind decide.](public/assets/img/og-image.jpg)

# Soar

> **Let the wind decide.**

[![Play Soar](play-the-game.svg)](https://soar.games.trovster.com)
<br>
[Find out more](https://games.trovster.com/soar/)

A relaxing bird-gliding game, built with three.js. Glide over endless fields of grass, with mountains far away. There's no goal, no score and no way to fail.

Let go of the controls and the wind takes over: the bird turns downwind, settles at a comfortable height and flies itself for as long as you like to watch. Gusts roll across the grass, poppies and cornflowers grow in drifts, and a whole day passes in about 20 minutes, from golden hour through dusk to morning.

| | Touch and mouse | Tilt | Keyboard |
| --- | --- | --- | --- |
| Steer | Press anywhere and drag left or right | Tip the right or left edge down | ← / → or A / D |
| Climb and dive | Drag up and down | Tip the top edge up or down | ↑ / ↓ or W / S |
| Let the wind decide | Let go | Hold it level | Let go |
| Pause / take a screenshot | Buttons, top right | | P or Escape / C |
| Mute | Button, top left | | M |

Tilt is off each time you open the game, until you press its button next to the sound on a phone or tablet. However you're holding the device when you start or carry on counts as level, and dragging still works. It needs https, and iOS asks for permission first.

Dive to gain speed, then climb to spend it. Hold a dive to skim the grass. You can't crash.

## Development

Use Node 24 (`.nvmrc`). Run `npm ci`, then `npm run dev`. `npm test` checks the hills, the wind and the flight, including 30-minute hands-off flights. `npm run build` type-checks and builds `dist/`.

Add these to the URL to jump to a view:

- `?seed=7` picks where you start. The fields are the same endless world every time.
- `?time=morning|midday|golden|dusk` holds the time of day.
- `?height=80` sets the starting height in metres.
- `?stats` shows the frame rate and flight numbers.

`window.game` is available in development.

## How it works

The world is a function, not a map. The hills, gusts, cloud shadows and flower drifts are short tables of sine waves in `src/sim/World.ts`. The flight code reads them in TypeScript and the shaders get the same tables as generated GLSL, so the bird, the grass and the ground always agree. Nothing is streamed or stored, and the fields never end.

- `src/sim/`: the hills, wind and flight. It doesn't use three.js and runs on a fixed 60 Hz step, so tests can replay it exactly.
- `src/game/`: the ground and grass (`Field.ts`), the shared shader code (`Paint.ts`), the four times of day (`Palette.ts`), the sky, the bird, the synthesised sound, and the camera and game loop (`Game.ts`).

If a device can't keep up, the game thins the grass first and then draws fewer pixels.

## GitHub Pages

The workflow in `.github/workflows/pages.yml` tests, builds and deploys the game on every push to `main`. Set the repository's Pages source to **GitHub Actions**. It gets the public URL and base path from GitHub, so it works at a repository path and at a custom domain. To build for a particular URL by hand:

```sh
VITE_SITE_URL=https://example.com/soar/ npm run build -- --base=/soar/
```

The build also emits `sw.js`, which stores the whole game so that it plays offline after the first visit (on https or localhost).

## Assets

The bird, the land and the sky are built in code, and the sound is synthesised, so there are no models, textures or recordings to download. The icons, logo and social card come from the running game: see [docs/artwork.md](docs/artwork.md). The lettering is [Josefin Sans](https://github.com/googlefonts/josefinsans) (SIL Open Font License).
