// Extension background script.
// Firefox MV3 runs this as an event page (background.scripts),
// Chrome MV3 runs it as a service worker (background.service_worker).

// Firefox exposes `browser`, Chrome exposes `chrome`.
const api = globalThis.browser ?? globalThis.chrome;

const DEFAULTS = Object.freeze({
  enabled: true,
  perPage: 1,
});

api.runtime.onInstalled.addListener(() => {
  console.debug("[pikabu-saved-feed] installed");

  api.storage.local
    .get("psfSettings")
    .then((stored) => {
      if (!stored.psfSettings) {
        return api.storage.local.set({ psfSettings: { ...DEFAULTS } });
      }

      return undefined;
    })
    .catch((error) => {
      console.warn("[pikabu-saved-feed] failed to write settings", error);
    });
});
