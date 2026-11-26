// Extension background script.
// In Firefox MV3 this is an event page (background.scripts), not a service worker.

const DEFAULTS = Object.freeze({
  enabled: true,
  perPage: 1,
});

browser.runtime.onInstalled.addListener(async () => {
  console.debug("[pikabu-saved-feed] installed");

  try {
    const stored = await browser.storage.local.get("psfSettings");
    if (!stored.psfSettings) {
      await browser.storage.local.set({ psfSettings: { ...DEFAULTS } });
    }
  } catch (error) {
    console.warn("[pikabu-saved-feed] failed to write settings", error);
  }
});
