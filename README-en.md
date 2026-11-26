# Pikabu Saved Feed

[Русский](./README.md)

A Firefox extension that mixes posts from the [Pikabu](https://pikabu.ru) "Saved" section into algorithmic feeds. This extension is not official, and the author is not affiliated with the Pikabu development team in any way.

Plenty of saved posts that will never be read! Empty your saved folder and doomscroll with purpose!

### Status

The project is in open testing. Version 0.1.0 is the release build. Saved posts are mixed into the first server-rendered feed batch and into the subsequent AJAX pages. The available options are mixing frequency and an on/off switch. The UI is localized into English and Russian.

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

Saved posts are mixed only into the main feeds: Hot, New, Best, and Subscriptions. Profiles, communities, search, and other feeds are not affected. Settings are stored in `browser.storage.local` and synced across tabs.

### Localization

English is the default language. If the browser language is Russian, the UI, name, and description of the extension are automatically shown in Russian. The strings live in `_locales/en/messages.json` and `_locales/ru/messages.json`.

### Development setup

1. Open `about:debugging#/runtime/this-firefox`.
2. Click "Load Temporary Add-on…".
3. Select `manifest.json` from this folder.

Or use `web-ext`:

```bash
npx web-ext run --source-dir .
```

### Release build

```bash
npx web-ext lint --source-dir .
npx web-ext build \
  --source-dir . \
  --artifacts-dir web-ext-artifacts \
  --ignore-files "docs" "docs/**" "store" "store/**" "test" "test/**" "web-ext-artifacts" "web-ext-artifacts/**"
```

The resulting `.zip` will appear in `web-ext-artifacts/`. To publish on AMO:

```bash
npx web-ext sign --source-dir . --api-key=... --api-secret=... --channel=listed
```

### Tests

```bash
node --test test/*.test.js
```

### License

MIT. Copyright (c) 2026 shaan-kun. The full text is in the `LICENSE` file.
