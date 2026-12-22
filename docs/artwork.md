# Soar artwork

Everything below is generated, so it stays in step with the game:

```sh
npm run dev        # in one terminal
npm run artwork    # in another (add a URL if the dev server isn't on port 5173: node scripts/artwork.mjs URL)
```

It needs Playwright's headless Chromium or Chrome (set `CHROME_BIN` to point elsewhere), and Python with Pillow for the launch images.

- **Icons** (`public/assets/ui/`): drawn from `brand/icon.svg`. They are square and full-bleed, because iOS and Android cut their own corners.
- **Logo** (`brand/logo.png`): the real title lettering at 260 px and double resolution, on a transparent background. The O is the sun, with the bird crossing it.
- **Social card** (`public/assets/img/og-image.jpg`): the title over a fixed moment of a fixed flight, so it comes out the same every time. If you change the moment, keep the sun clear of the lettering.
- **iOS launch images** (`public/assets/startup/`): `scripts/startup-images.py` draws the page's background gradient and the logo where the title puts it, so launching runs straight into the title. They aren't committed; the workflow generates them before each build. The matching `<link>` tags are in `index.html`, so add new devices to both.

## Colours

The four times of day are in `src/game/Palette.ts`. Colours are mixed as they appear on screen, like paint, so a hex value there is the colour you see. The page's background gradient in `src/style.css` matches golden hour, and `STOPS` in `scripts/startup-images.py` repeats it.

| | |
| --- | --- |
| Cream (lettering, sun) | `#fff6e2` |
| Dusk blue (icon bird, shadows) | `#2f3a5c` |
| Launch and theme colour | `#5b83a6` |
