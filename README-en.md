# Pikabu Saved Feed

[Русский](./README.md)

A Firefox and Chrome (Chromium) extension that mixes posts from the [Pikabu](https://pikabu.ru) "Saved" section into algorithmic feeds. This extension is not official, and the author is not affiliated with the Pikabu development team in any way.

Plenty of saved posts that will never be read! Empty your saved folder and doomscroll with purpose!

### Status

The project is in open testing. Version 0.1.1 is the release build. Saved posts are mixed into the first server-rendered feed batch and into the subsequent AJAX pages. The available options are mixing frequency and an on/off switch. The UI is localized into English and Russian. The Chrome build is produced from the same source and requires Chrome 111 or newer.

### How it works

1. `src/main-world.js` runs in the page context and intercepts feed responses (`POST /ajax/...` as well as the legacy `POST /` variant).
2. Pikabu renders the first feed batch as HTML on the server. The extension inserts saved cards into it after loading and calls the site's own `initStories()` so the cards get lazy images, the player, and behave like native cards.
3. Subsequent feed pages are loaded via AJAX. Saved posts are inserted directly into the JSON response.
4. Saved posts are fetched through the same internal Pikabu API: `POST /ajax/saved-stories?page=N`, one page at a time as needed.
5. Saved cards are inserted into `data.stories` (the `{ id, html }` format matches the feed format). The first saved post goes second, right after the first feed post, and the rest are distributed evenly.
6. Pikabu's own feed engine renders the cards: lazy images, "Read more", the player, and menus work as usual.
7. `total` is increased by the number of inserted posts so the feed does not end earlier than it should.

Deduplication is done by post `id`: already loaded cards, posts from the DOM, and previously inserted saved posts are all taken into account.

### Settings

![](./docs/screenshots/02-expanded-ru.png)

The panel appears in the bottom-left corner on feed pages.

- **Mix into feed** — enable or disable.
- **Frequency** — a slider from 1 to 8: how many saved posts to add per 8 feed posts (1 by default). Below the slider is an explanation and a mini preview of the page.

Saved posts are mixed only into the main feeds: Hot, New, Best, and Subscriptions. Profiles, communities, search, and other feeds are not affected. Settings are stored in the extension's local storage (`browser.storage.local` in Firefox, `chrome.storage.local` in Chrome) and synced across tabs.

### Localization

English is the default language. If the browser language is Russian, the UI, name, and description of the extension are automatically shown in Russian. The strings live in `_locales/en/messages.json` and `_locales/ru/messages.json`.

### Installation

**Firefox**

If the extension is published, install it from addons.mozilla.org. For a temporary install:

1. Open `about:debugging#/runtime/this-firefox`.
2. Click "Load Temporary Add-on…".
3. Select `manifest.json` from the repository root.

**Chrome and Chromium**

If the extension is published, install it from the Chrome Web Store. Before publication, or for testing:

```bash
npm run build
```

1. Open `chrome://extensions`.
2. Enable "Developer mode".
3. Click "Load unpacked" and select the `dist/chrome` folder.

Chrome 111 or newer is required: older versions do not support content scripts in the `MAIN` world.

### Development setup

```bash
npm run build
npx web-ext run --source-dir dist/firefox
```

### Release build

```bash
npm run build
npx web-ext lint --source-dir dist/firefox
npx web-ext sign --source-dir dist/firefox --api-key=... --api-secret=... --channel=listed
```

`npm run build` builds both variants and creates the archives:

- `web-ext-artifacts/pikabu-saved-feed-firefox-<version>.zip` — for AMO;
- `web-ext-artifacts/pikabu-saved-feed-chrome-<version>.zip` — for the Chrome Web Store.

Shared settings live in `manifest.json` (Firefox), Chrome-specific overrides live in `manifest.chrome.json`. The `scripts/build.mjs` builder merges them and drops keys that Chrome does not support.

### Tests

```bash
npm test
```

### License

MIT. Copyright (c) 2026 shaan-kun. The full text is in the `LICENSE` file.
