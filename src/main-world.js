// Runs in the page context (MAIN world).
// Intercepts Pikabu feed responses and mixes saved posts into them
// before the site's feed engine processes them. This way cards get
// lazy images, "Read more", player and menu from Pikabu itself.

(() => {
  "use strict";

  const core = globalThis.PSF_CORE;
  if (!core) {
    console.error("[pikabu-saved-feed] mix-core.js is not loaded");
    return;
  }

  if (globalThis.__PSF_MAIN_LOADED__) {
    return;
  }
  globalThis.__PSF_MAIN_LOADED__ = true;

  const DEFAULTS = Object.freeze({
    enabled: true,
    perPage: 1,
  });

  const INSERT_AFTER = 1;
  const STORAGE_URL = "/ajax/saved-stories";
  const PUBLIC_ORIGIN = window.location.origin;

  const settings = { ...DEFAULTS };
  let settingsReady = false;
  const startedAt = Date.now();

  const stats = {
    injected: 0,
    available: null,
    error: null,
  };

  const saved = {
    pool: [],
    nextPage: 1,
    total: null,
    fetched: 0,
    done: false,
    loading: false,
    want: 0,
    retryAt: 0,
  };

  const seen = new Set();
  let initParams = null;
  let initParamsRead = false;
  let topUpTimer = null;
  let initialInjected = 0;
  let initialInjectDone = false;
  let initialInjectTimer = null;
  const initialInjectDeadline = Date.now() + 20000;

  // --- Page settings ------------------------------------------------------

  function readInitParams() {
    if (initParamsRead) {
      return initParams;
    }

    const node = document.querySelector(
      '.app__config[data-entry="initParams"]'
    );

    if (node) {
      try {
        initParams = JSON.parse(node.textContent || "{}");
      } catch (error) {
        console.warn("[pikabu-saved-feed] failed to read initParams", error);
        initParams = null;
      }
      initParamsRead = true;
    }

    return initParams;
  }

  function isMainFeedPage() {
    const params = readInitParams();
    if (!params || !params.pageName) {
      // While the config is not parsed yet, do not restrict: it will be
      // available by the time of the first feed AJAX response.
      return true;
    }

    return core.MAIN_PAGE_NAMES.has(params.pageName);
  }

  function shouldMix() {
    if (!settings.enabled || settings.perPage <= 0) {
      return false;
    }

    // Give the content script time to send real settings from storage
    // so posts are not mixed when the extension is disabled.
    if (!settingsReady && Date.now() - startedAt < 3000) {
      return false;
    }

    if (!isMainFeedPage()) {
      return false;
    }

    return Boolean(document.querySelector(".stories-feed"));
  }

  function applySettings(raw) {
    if (!raw || typeof raw !== "object") {
      return;
    }

    const perPage = Number(raw.perPage);

    settings.enabled = raw.enabled !== false;
    settings.perPage = Number.isFinite(perPage) ? clampInt(perPage, 1, 8) : DEFAULTS.perPage;

    settingsReady = true;

    if (settings.enabled) {
      primeForInitialMix();
    }

    notifyStats();
  }

  function clampInt(value, min, max) {
    return Math.min(max, Math.max(min, Math.floor(value)));
  }

  // --- Loading saved posts ------------------------------------------------

  function savedHeaders() {
    const headers = {
      Accept: "application/json, text/plain, */*",
      "X-Requested-With": "XMLHttpRequest",
    };

    const params = readInitParams();
    if (params && params.csrfToken) {
      headers["X-Csrf-Token"] = params.csrfToken;
    }

    return headers;
  }

  async function fetchSavedPage(page) {
    const response = await fetch(`${STORAGE_URL}?page=${page}`, {
      method: "POST",
      credentials: "same-origin",
      headers: savedHeaders(),
    });

    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }

    const payload = await response.json();
    const data = payload && payload.data;

    if (!payload || !payload.result || !data || !Array.isArray(data.stories)) {
      throw new Error((payload && payload.message) || "invalid response");
    }

    return data;
  }

  function targetPoolSize() {
    return Math.max(settings.perPage * 2, 4);
  }

  function scheduleTopUp(immediate) {
    if (topUpTimer) {
      return;
    }

    const delay = immediate ? 0 : 300;
    topUpTimer = setTimeout(() => {
      topUpTimer = null;
      ensureSaved(targetPoolSize());
    }, delay);
  }

  async function ensureSaved(count) {
    if (!settings.enabled) {
      return;
    }

    saved.want = Math.max(saved.want, count);

    if (saved.loading || saved.done) {
      return;
    }

    if (Date.now() < saved.retryAt) {
      return;
    }

    saved.loading = true;
    notifyStats();

    try {
      while (saved.pool.length < saved.want && !saved.done) {
        if (!settings.enabled) {
          break;
        }

        const page = saved.nextPage;
        const data = await fetchSavedPage(page);
        const stories = (data.stories || []).filter(
          (story) => story && story.html
        );

        if (page === 1) {
          stats.available = Number.isFinite(Number(data.total))
            ? Number(data.total)
            : stories.length;
        }

        if (Number.isFinite(Number(data.total))) {
          saved.total = Number(data.total);
        }

        saved.pool.push(...stories);
        saved.fetched += stories.length;
        saved.nextPage += 1;

        const exhausted =
          stories.length === 0 ||
          (saved.total !== null && saved.fetched >= saved.total);

        if (exhausted) {
          saved.done = true;
        }

        // Protect against an endless series of empty pages.
        if (page >= 500) {
          saved.done = true;
        }
      }

      stats.error = null;
    } catch (error) {
      console.warn("[pikabu-saved-feed] failed to load saved posts", error);
      stats.error = error instanceof Error ? error.message : String(error);
      saved.retryAt = Date.now() + 30000;
    } finally {
      saved.loading = false;
    }

    notifyStats();

    if (saved.pool.length > 0) {
      scheduleInitialInject();
    }
  }

  // --- Mixing into the first, server-rendered batch -----------------------

  // Pikabu keeps the feed instance in the container's jQuery data. Retrieve it
  // to initialize cards natively after DOM insertion.
  function findFeedInstance() {
    const element = document.querySelector(".stories-feed");
    if (!element) {
      return null;
    }

    for (const key of Object.getOwnPropertyNames(element)) {
      if (!key.startsWith("jQuery")) {
        continue;
      }

      let store;
      try {
        store = element[key];
      } catch {
        continue;
      }

      const feed = store && store._uiElement;

      if (feed && typeof feed.initStories === "function" && feed.stories) {
        return feed;
      }
    }

    return null;
  }

  function parseSavedStoryNode(story) {
    if (!story || !story.html) {
      return null;
    }

    const parsed = new DOMParser().parseFromString(
      String(story.html),
      "text/html"
    );

    let node = parsed.body.firstElementChild;

    if (node && node.tagName !== "ARTICLE") {
      node = node.querySelector("article.story");
    }

    if (!node) {
      return null;
    }

    node = document.importNode(node, true);
    node.setAttribute("data-psf-saved", "1");
    return node;  }

  function injectInitialSaved() {
    if (initialInjectDone) {
      return true;
    }

    if (!settings.enabled) {
      return false;
    }

    if (!isMainFeedPage() || !document.querySelector(".stories-feed")) {
      initialInjectDone = true;
      return true;
    }

    if (saved.pool.length === 0) {
      if (saved.done) {
        initialInjectDone = true;
        return true;
      }
      return false;
    }

    const feed = findFeedInstance();
    if (!feed) {
      return false;
    }

    const container =
      feed.$els &&
      feed.$els.container &&
      typeof feed.$els.container.get === "function"
        ? feed.$els.container.get(0)
        : document.querySelector(".stories-feed__container");

    if (!container || !feed.stories || feed.stories.size === 0) {
      return false;
    }

    const feedArticles = Array.from(
      container.querySelectorAll(":scope > article.story")
    ).filter((node) => !node.hasAttribute("data-psf-saved"));

    if (feedArticles.length === 0) {
      return false;
    }

    const requested = Math.min(
      settings.perPage,
      saved.pool.length,
      feedArticles.length
    );

    if (requested <= 0) {
      initialInjectDone = true;
      return true;
    }

    for (const node of feedArticles) {
      const id = Number(node.dataset.storyId);
      if (Number.isFinite(id)) {
        seen.add(id);
      }
    }

    const picked = [];
    const pickedIds = new Set();

    for (const story of saved.pool) {
      if (picked.length >= requested) {
        break;
      }

      const id = Number(story && story.id);
      if (
        !Number.isFinite(id) ||
        !story.html ||
        seen.has(id) ||
        pickedIds.has(id)
      ) {
        continue;
      }

      picked.push(story);
      pickedIds.add(id);
    }

    if (picked.length === 0) {
      initialInjectDone = true;
      return true;
    }

    const positions = core.planPositions(
      feedArticles.length,
      picked.length,
      INSERT_AFTER
    );
    const nodes = picked.map(parseSavedStoryNode);

    if (nodes.some((node) => !node)) {
      initialInjectDone = true;
      return true;
    }

    try {
      for (let index = nodes.length - 1; index >= 0; index -= 1) {
        const position = positions[index];

        if (position >= feedArticles.length) {
          feedArticles[feedArticles.length - 1].after(nodes[index]);
        } else {
          feedArticles[position].before(nodes[index]);
        }
      }

      feed.initStories();
    } catch (error) {
      for (const node of nodes) {
        node.remove();
      }

      console.warn(
        "[pikabu-saved-feed] failed to initialize the first batch",
        error
      );
      initialInjectDone = true;
      return true;
    }

    const injectedIds = new Set(picked.map((story) => Number(story.id)));
    saved.pool = saved.pool.filter(
      (story) => !injectedIds.has(Number(story.id))
    );

    for (const id of injectedIds) {
      seen.add(id);
    }

    initialInjected += picked.length;
    stats.injected += picked.length;
    initialInjectDone = true;

    console.debug(
      "[pikabu-saved-feed] mixed into the first batch:",
      picked.length
    );

    notifyStats();
    scheduleTopUp(false);
    return true;
  }

  function scheduleInitialInject() {
    if (initialInjectDone || initialInjectTimer) {
      return;
    }

    if (Date.now() > initialInjectDeadline) {
      return;
    }

    initialInjectTimer = window.setTimeout(() => {
      initialInjectTimer = null;

      try {
        injectInitialSaved();
      } catch (error) {
        console.warn(
          "[pikabu-saved-feed] error while mixing into the first batch",
          error
        );
      }

      if (!initialInjectDone && Date.now() < initialInjectDeadline) {
        scheduleInitialInject();
      }
    }, 250);
  }

  function primeForInitialMix() {
    if (!settings.enabled) {
      return;
    }

    if (!isMainFeedPage() || !document.querySelector(".stories-feed")) {
      return;
    }

    scheduleTopUp(true);
    scheduleInitialInject();
  }

  // --- Mixing into responses ----------------------------------------------

  function collectDomStoryIds() {
    const result = [];
    document.querySelectorAll(".story[data-story-id]").forEach((node) => {
      const id = Number(node.dataset.storyId);
      if (Number.isFinite(id)) {
        result.push(id);
      }
    });
    return result;
  }

  function mixPayload(raw, url) {
    if (core.isSavedUrl(url)) {
      return null;
    }

    let payload;
    try {
      payload = JSON.parse(raw);
    } catch {
      return null;
    }

    if (!core.isFeedPayload(payload)) {
      return null;
    }

    let changed = false;

    // Posts added to the first server batch are counted by the feed engine
    // too. Increase total so the feed does not end earlier.
    if (initialInjected > 0) {
      const total = Number(payload.data.total);
      if (Number.isFinite(total)) {
        payload.data.total = total + initialInjected;
        changed = true;
      }
    }

    if (!shouldMix()) {
      return changed ? JSON.stringify(payload) : null;
    }

    if (saved.pool.length === 0) {
      // Loading fallback: if the pool is still empty, start loading now.
      // The next feed page will be mixed into.
      if (!saved.done && !saved.loading && Date.now() >= saved.retryAt) {
        scheduleTopUp(false);
      }
      return changed ? JSON.stringify(payload) : null;
    }

    for (const id of collectDomStoryIds()) {
      seen.add(id);
    }

    const result = core.blend(payload, saved.pool, {
      limit: settings.perPage,
      after: INSERT_AFTER,
      seen,
    });

    if (!result.added) {
      return changed ? JSON.stringify(payload) : null;
    }

    const injected = new Set(result.ids);
    saved.pool = saved.pool.filter(
      (story) => !injected.has(Number(story.id))
    );
    stats.injected += result.added;

    console.debug(
      "[pikabu-saved-feed] mixed saved posts:",
      result.added
    );

    notifyStats();
    scheduleTopUp(false);

    return JSON.stringify(payload);
  }

  // --- XHR interception ---------------------------------------------------

  function urlInfo(rawUrl) {
    try {
      return new URL(String(rawUrl), PUBLIC_ORIGIN);
    } catch {
      return null;
    }
  }

  function looksLikeFeedRequest(method, rawUrl) {
    if (String(method).toUpperCase() !== "POST") {
      return false;
    }

    const url = urlInfo(rawUrl);
    if (!url || core.isSavedUrl(url.pathname)) {
      return false;
    }

    const path = url.pathname;

    // New feed engine: /ajax/, /ajax/hot, /ajax/new, ...
    if (path === "/ajax" || path === "/ajax/") {
      return true;
    }

    if (path.startsWith("/ajax/")) {
      const tail = path.slice("/ajax/".length);
      return tail.length > 0 && !tail.includes(".") && !tail.includes("/");
    }

    // Old feed engine: POST to /, /hot, /new, /best, /subs.
    return ["/", "/hot", "/new", "/best", "/subs"].includes(path);
  }

  function attachResponseRewrite(xhr, url) {
    const textDescriptor = Object.getOwnPropertyDescriptor(
      XMLHttpRequest.prototype,
      "responseText"
    );
    const responseDescriptor = Object.getOwnPropertyDescriptor(
      XMLHttpRequest.prototype,
      "response"
    );

    let computed = false;
    let rewritten = null;

    Object.defineProperty(xhr, "responseText", {
      configurable: true,
      get() {
        let raw;
        try {
          raw = textDescriptor.get.call(xhr);
        } catch {
          return "";
        }

        if (xhr.readyState !== 4 || typeof raw !== "string") {
          return raw;
        }

        if (!computed) {
          computed = true;
          rewritten = mixPayload(raw, url);
        }

        return rewritten === null ? raw : rewritten;
      },
    });

    Object.defineProperty(xhr, "response", {
      configurable: true,
      get() {
        const type = xhr.responseType;

        if (!type || type === "text") {
          return xhr.responseText;
        }

        const raw = responseDescriptor.get.call(xhr);

        if (type === "json" && xhr.readyState === 4) {
          const text = xhr.responseText;
          if (text !== raw) {
            try {
              return JSON.parse(text);
            } catch {
              return raw;
            }
          }
        }

        return raw;
      },
    });
  }

  const nativeOpen = XMLHttpRequest.prototype.open;
  const nativeSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function open(method, url) {
    this.__psfRequest = {
      method: String(method || "GET").toUpperCase(),
      url: String(url),
    };
    return nativeOpen.apply(this, arguments);
  };

  XMLHttpRequest.prototype.send = function send() {
    const request = this.__psfRequest;

    if (
      request &&
      !this.__psfPatched &&
      looksLikeFeedRequest(request.method, request.url)
    ) {
      this.__psfPatched = true;
      try {
        attachResponseRewrite(this, request.url);
      } catch (error) {
        console.warn("[pikabu-saved-feed] failed to intercept XHR", error);
      }
    }

    return nativeSend.apply(this, arguments);
  };

  // --- fetch interception (for future and other site builds) --------------

  const nativeFetch = window.fetch;

  window.fetch = async function fetch(input, init) {
    const isRequest = typeof Request !== "undefined" && input instanceof Request;
    const method = String(
      (init && init.method) || (isRequest ? input.method : "GET")
    ).toUpperCase();
    const url = isRequest ? input.url : String(input);

    const response = await nativeFetch.apply(this, arguments);

    if (!looksLikeFeedRequest(method, url)) {
      return response;
    }

    let raw;
    try {
      raw = await response.clone().text();
    } catch {
      return response;
    }

    const rewritten = mixPayload(raw, url);
    if (rewritten === null) {
      return response;
    }

    const headers = new Headers(response.headers);
    headers.delete("content-length");
    headers.delete("content-encoding");

    return new Response(rewritten, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };

  // --- Bridge with the content script -------------------------------------

  function postToContent(type, payload) {
    window.postMessage(
      { source: "psf-main", type, ...(payload || {}) },
      PUBLIC_ORIGIN
    );
  }

  function notifyStats() {
    postToContent("stats", {
      stats: {
        available: stats.available,
        injected: stats.injected,
        pool: saved.pool.length,
        fetched: saved.fetched,
        done: saved.done,
        loading: saved.loading,
        error: stats.error,
        enabled: settings.enabled,
        perPage: settings.perPage,
      },
    });
  }

  window.addEventListener("message", (event) => {
    if (event.source !== window) {
      return;
    }

    const message = event.data;
    if (!message || message.source !== "psf-content") {
      return;
    }

    switch (message.type) {
      case "settings":
        applySettings(message.settings);
        break;
      case "stats":
        notifyStats();
        break;
      case "prime":
        scheduleTopUp(true);
        break;
      default:
        break;
    }
  });

  // --- Start --------------------------------------------------------------

  function boot() {
    notifyStats();

    // Scrolling and opening the panel also start loading as a fallback.
    window.addEventListener(
      "scroll",
      () => {
        if (settingsReady && settings.enabled) {
          scheduleTopUp(true);
        }
      },
      { passive: true }
    );
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", boot, { once: true });
  } else {
    boot();
  }

  console.debug("[pikabu-saved-feed] main world loaded");
})();
