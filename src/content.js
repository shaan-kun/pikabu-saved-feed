// Isolated content script: settings, compact panel, and the bridge
// to main-world.js via window.postMessage.

(() => {
  "use strict";

  // Firefox exposes `browser`, Chrome exposes `chrome`.
  const api = globalThis.browser ?? globalThis.chrome;

  const core = globalThis.PSF_CORE;
  if (!core) {
    console.warn(
      "[pikabu-saved-feed] mix-core.js is not loaded in the content script"
    );
  }

  const DEFAULTS = Object.freeze({
    enabled: true,
    perPage: 1,
  });

  // The first saved post always goes second, right after the first feed post.
  const INSERT_AFTER = 1;

  const STORAGE_KEY = "psfSettings";
  const CSS_ID = "psf-style";
  const ROOT_ID = "psf-root";
  const UI_LOCALE = api.i18n.getUILanguage() || "en";
  const pluralRules =
    typeof Intl !== "undefined" && Intl.PluralRules
      ? new Intl.PluralRules(UI_LOCALE)
      : null;

  let settings = { ...DEFAULTS };
  let stats = null;
  let root = null;
  let badge = null;
  let statusNode = null;
  let perPageValue = null;
  let frequencyText = null;
  let previewNode = null;
  let statsTimer = null;
  let checkTimer = null;
  let lastCheckAt = 0;

  const controls = {};

  function t(key, substitutions) {
    return api.i18n.getMessage(key, substitutions) || key;
  }

  function frequencyNote(count) {
    const category = pluralRules
      ? pluralRules.select(count)
      : count === 1
        ? "one"
        : "other";

    return (
      api.i18n.getMessage(`frequencyNote_${category}`, [String(count)]) ||
      api.i18n.getMessage("frequencyNote_other", [String(count)]) ||
      String(count)
    );
  }

  function clampInt(value, min, max, fallback) {
    const number = Number(value);
    if (!Number.isFinite(number)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, Math.floor(number)));
  }

  function sanitizeSettings(raw) {
    const source = raw && typeof raw === "object" ? raw : {};
    return {
      enabled: source.enabled !== false,
      perPage: clampInt(source.perPage, 1, 8, DEFAULTS.perPage),
    };
  }

  function sameSettings(a, b) {
    return a.enabled === b.enabled && a.perPage === b.perPage;
  }

  function post(type, payload) {
    window.postMessage(
      { source: "psf-content", type, ...(payload || {}) },
      window.location.origin
    );
  }

  function sendSettings() {
    post("settings", { settings: { ...settings } });
  }

  function requestStats() {
    post("stats");
  }

  async function loadSettings() {
    try {
      const stored = await api.storage.local.get(STORAGE_KEY);
      settings = sanitizeSettings(stored[STORAGE_KEY]);
    } catch (error) {
      console.warn("[pikabu-saved-feed] failed to read settings", error);
    }
  }

  async function persistSettings() {
    renderControls();
    renderStatus();

    try {
      await api.storage.local.set({ [STORAGE_KEY]: { ...settings } });
    } catch (error) {
      console.warn("[pikabu-saved-feed] failed to save settings", error);
    }

    sendSettings();

    if (settings.enabled) {
      post("prime");
    }
  }

  // --- UI -----------------------------------------------------------------

  const CSS = `
#psf-root {
  position: fixed;
  left: 16px;
  bottom: 16px;
  z-index: 2147483000;
  font: 13px/1.35 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif;
  color: #e8eaed;
  text-align: left;
}
#psf-root[hidden] { display: none !important; }
#psf-root * { box-sizing: border-box; }
#psf-fab {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-width: 44px;
  height: 40px;
  padding: 0 12px;
  border: 0;
  border-radius: 20px;
  background: #4b7f2a;
  color: #fff;
  cursor: pointer;
  box-shadow: 0 4px 14px rgba(0, 0, 0, .35);
  font: inherit;
}
#psf-fab:hover { background: #5a9134; }
#psf-fab:focus-visible { outline: 2px solid #9ccc65; outline-offset: 2px; }
#psf-badge {
  display: none;
  min-width: 18px;
  height: 18px;
  padding: 0 5px;
  border-radius: 9px;
  background: rgba(255, 255, 255, .24);
  font-size: 11px;
  line-height: 18px;
  text-align: center;
}
#psf-badge.psf-visible { display: inline-block; }
#psf-panel {
  display: none;
  position: absolute;
  left: 0;
  bottom: 50px;
  width: 276px;
  padding: 12px;
  border: 1px solid #3a4333;
  border-radius: 12px;
  background: #202521;
  color: #e8eaed;
  box-shadow: 0 10px 30px rgba(0, 0, 0, .45);
}
#psf-root.psf-open #psf-panel { display: block; }
.psf-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-bottom: 10px;
  font-weight: 600;
}
#psf-close {
  width: 24px;
  height: 24px;
  padding: 0;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: #aeb6a6;
  cursor: pointer;
  font: 18px/1 system-ui, sans-serif;
}
#psf-close:hover { background: #2f362b; color: #fff; }
.psf-check {
  display: flex;
  align-items: center;
  gap: 8px;
  margin: 8px 0;
  cursor: pointer;
}
.psf-check input { accent-color: #6a9e3e; margin: 0; }
.psf-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 10px;
  margin: 8px 0;
}
.psf-range {
  display: flex;
  align-items: center;
  gap: 8px;
}
.psf-range input[type="range"] {
  width: 108px;
  margin: 0;
  accent-color: #6a9e3e;
}
.psf-range output {
  min-width: 30px;
  text-align: right;
  color: #cfe3b8;
  font-weight: 600;
  font-variant-numeric: tabular-nums;
}
.psf-field {
  margin: 10px 0 12px;
}
.psf-row_top {
  margin-top: 0;
  margin-bottom: 0;
}
.psf-hint {
  margin: 6px 0 0;
  color: #c7cfc0;
  font-size: 11.5px;
  line-height: 1.35;
}
.psf-preview {
  display: flex;
  gap: 2px;
  height: 13px;
  margin-top: 7px;
}
.psf-chip {
  flex: 0 0 13px;
  height: 13px;
  border-radius: 3px;
  background: #6f7a65;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .12);
}
.psf-chip_saved {
  background: #7fb43f;
  box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .22);
}
.psf-status {
  margin: 10px 0 0;
  padding-top: 9px;
  border-top: 1px solid #3a4333;
  color: #aeb6a6;
  font-size: 12px;
}
`;

  function ensureStyles() {
    if (document.getElementById(CSS_ID)) {
      return;
    }

    const style = document.createElement("style");
    style.id = CSS_ID;
    style.textContent = CSS;
    (document.head || document.documentElement).appendChild(style);
  }

  function buildUi() {
    ensureStyles();

    const parsed = new DOMParser().parseFromString(
      `
      <div id="${ROOT_ID}">
        <button id="psf-fab" type="button" title="${t("fabTitle")}" aria-label="${t("fabAria")}" aria-expanded="false">
          <svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor" aria-hidden="true">
            <path d="M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1z"></path>
          </svg>
          <span>${t("fabLabel")}</span>
          <span id="psf-badge"></span>
        </button>
        <section id="psf-panel" aria-label="${t("panelTitle")}">
          <div class="psf-head">
            <span>${t("panelTitle")}</span>
            <button id="psf-close" type="button" aria-label="${t("closeAria")}">&times;</button>
          </div>
          <label class="psf-check">
            <input id="psf-enabled" type="checkbox">
            <span>${t("enabledLabel")}</span>
          </label>
          <div class="psf-field">
            <div class="psf-row psf-row_top">
              <span>${t("frequencyLabel")}</span>
              <span class="psf-range">
                <input id="psf-per-page" type="range" min="1" max="8" step="1" aria-label="${t("frequencyRangeAria")}">
                <output id="psf-per-page-value" for="psf-per-page">1 / 8</output>
              </span>
            </div>
            <p class="psf-hint" id="psf-frequency-text">${frequencyNote(1)}</p>
            <div class="psf-preview" id="psf-preview" role="img"></div>
          </div>
          <p class="psf-status" id="psf-status">${t("statusLoading")}</p>
        </section>
      </div>
      `,
      "text/html"
    );

    root = document.importNode(parsed.body.firstElementChild, true);
    document.body.appendChild(root);

    controls.fab = root.querySelector("#psf-fab");
    controls.panel = root.querySelector("#psf-panel");
    controls.close = root.querySelector("#psf-close");
    controls.enabled = root.querySelector("#psf-enabled");
    controls.perPage = root.querySelector("#psf-per-page");
    badge = root.querySelector("#psf-badge");
    statusNode = root.querySelector("#psf-status");
    perPageValue = root.querySelector("#psf-per-page-value");
    frequencyText = root.querySelector("#psf-frequency-text");
    previewNode = root.querySelector("#psf-preview");

    controls.fab.addEventListener("click", () => {
      setOpen(!root.classList.contains("psf-open"));
    });

    controls.close.addEventListener("click", () => setOpen(false));

    root.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        setOpen(false);
      }
    });

    controls.enabled.addEventListener("change", () => {
      settings.enabled = controls.enabled.checked;
      persistSettings();
    });

    controls.perPage.addEventListener("input", () => {
      settings.perPage = clampInt(
        controls.perPage.value,
        1,
        8,
        DEFAULTS.perPage
      );
      renderFrequency();
      sendSettings();
    });

    controls.perPage.addEventListener("change", () => {
      persistSettings();
    });

    renderControls();
    renderStatus();
  }

  function setOpen(open) {
    if (!root) {
      return;
    }

    root.classList.toggle("psf-open", open);
    controls.fab.setAttribute("aria-expanded", String(open));

    if (open) {
      requestStats();
      post("prime");
      if (!statsTimer) {
        statsTimer = window.setInterval(requestStats, 3000);
      }
    } else if (statsTimer) {
      window.clearInterval(statsTimer);
      statsTimer = null;
    }
  }

  function renderControls() {
    if (!root) {
      return;
    }

    controls.enabled.checked = settings.enabled;
    controls.perPage.value = String(settings.perPage || 1);
    renderFrequency();
  }

  function renderFrequency() {
    const savedCount = clampInt(settings.perPage, 1, 8, DEFAULTS.perPage);

    if (perPageValue) {
      perPageValue.textContent = `${savedCount} / 8`;
    }

    if (frequencyText) {
      frequencyText.textContent = frequencyNote(savedCount);
    }

    renderPreview(savedCount, INSERT_AFTER);
  }

  function renderPreview(savedCount, after) {
    if (!previewNode) {
      return;
    }

    const slots =
      core && typeof core.planSlots === "function"
        ? core.planSlots(8, savedCount, after)
        : new Array(8).fill(false);

    const fragment = document.createDocumentFragment();
    for (const saved of slots) {
      const chip = document.createElement("span");
      chip.className = saved ? "psf-chip psf-chip_saved" : "psf-chip";
      fragment.appendChild(chip);
    }

    previewNode.replaceChildren(fragment);
    previewNode.setAttribute("aria-label", t("previewAria"));
  }

  function renderStatus() {
    if (!statusNode) {
      return;
    }

    statusNode.textContent = statusText();

    if (badge) {
      const count = stats && Number.isFinite(stats.injected) ? stats.injected : 0;
      badge.textContent = String(count);
      badge.classList.toggle("psf-visible", count > 0);
    }
  }

  function statusText() {
    if (!settings.enabled) {
      return t("statusDisabled");
    }

    if (!stats) {
      return t("statusWaiting");
    }

    if (stats.error) {
      return t("statusError", [String(stats.error)]);
    }

    if (stats.available === 0) {
      return t("statusNoSaved");
    }

    if (stats.available === null || stats.available === undefined) {
      return stats.loading ? t("statusFetching") : t("statusIdle");
    }

    const substitutions = [String(stats.available), String(stats.injected)];

    return stats.done
      ? t("statusStatsDone", substitutions)
      : t("statusStats", substitutions);
  }

  function checkVisibility() {
    const onFeed = Boolean(document.querySelector(".stories-feed"));

    if (!onFeed) {
      if (root) {
        root.hidden = true;
      }
      return;
    }

    if (!root) {
      buildUi();
    }

    root.hidden = false;
  }

  function scheduleVisibilityCheck() {
    if (checkTimer) {
      return;
    }

    const wait = Math.max(0, 1000 - (Date.now() - lastCheckAt));
    checkTimer = window.setTimeout(() => {
      checkTimer = null;
      lastCheckAt = Date.now();
      checkVisibility();
    }, wait);
  }

  // --- Events -------------------------------------------------------------

  window.addEventListener("message", (event) => {
    if (event.source !== window) {
      return;
    }

    const message = event.data;
    if (!message || message.source !== "psf-main") {
      return;
    }

    if (message.type === "stats" && message.stats) {
      stats = message.stats;
      renderStatus();
    }
  });

  api.storage.onChanged.addListener((changes, area) => {
    if (area !== "local" || !changes[STORAGE_KEY]) {
      return;
    }

    const next = sanitizeSettings(changes[STORAGE_KEY].newValue);
    if (sameSettings(next, settings)) {
      return;
    }

    settings = next;
    renderControls();
    renderStatus();
    sendSettings();
  });

  // --- Start --------------------------------------------------------------

  (async () => {
    await loadSettings();
    sendSettings();

    const observer = new MutationObserver(scheduleVisibilityCheck);
    observer.observe(document.documentElement, {
      childList: true,
      subtree: true,
    });

    checkVisibility();
    console.debug("[pikabu-saved-feed] content script loaded");
  })();
})();
