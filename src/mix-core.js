// Pure logic for mixing saved posts into a feed response.
// Loaded in the MAIN world before main-world.js and imported by Node tests.

(function (root, factory) {
  "use strict";

  const api = factory();

  if (typeof module === "object" && module.exports) {
    module.exports = api;
  }

  root.PSF_CORE = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  // Pikabu main feeds that are suitable for mixing saved posts.
  const MAIN_PAGE_NAMES = new Set([
    "hot-stories",
    "new-stories",
    "best-stories",
    "subs-stories",
  ]);

  const SAVED_URL_RE = /\/ajax\/saved-stories(?:[?#]|$)/i;

  function isSavedUrl(url) {
    return SAVED_URL_RE.test(String(url || ""));
  }

  function isFeedPayload(payload) {
    return Boolean(
      payload &&
        typeof payload === "object" &&
        payload.data &&
        typeof payload.data === "object" &&
        Array.isArray(payload.data.stories)
    );
  }

  function storyId(story) {
    const id = Number(story && story.id);
    return Number.isFinite(id) ? id : null;
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  /**
   * Plans insertion positions for saved posts among feed posts.
   * The first saved post goes after `after` feed posts, the last one near
   * the end of the page, and the rest are distributed evenly.
   *
   * @param {number} feedCount number of feed posts on the page
   * @param {number} savedCount number of saved posts to insert
   * @param {number} after insert the first saved post after this feed post
   * @returns {number[]} positions in the original feed posts array
   */
  function planPositions(feedCount, savedCount, after) {
    const n = Math.max(0, Math.floor(Number(feedCount) || 0));
    const k = Math.min(Math.max(0, Math.floor(Number(savedCount) || 0)), n);

    if (k === 0 || n === 0) {
      return [];
    }

    const base = clamp(Math.max(0, Math.floor(Number(after) || 0)), 0, n);
    const span = Math.max(0, n - base);

    if (k === 1) {
      return [base];
    }

    const divisor = Math.max(k - 1, 2);
    const positions = [];

    for (let index = 0; index < k; index += 1) {
      positions.push(
        clamp(base + Math.round((span * index) / divisor), 0, n)
      );
    }

    return positions;
  }

  /**
   * Returns the page layout: true for a saved post, false for a feed post.
   * Used both for actual insertion and for the settings preview.
   */
  function planSlots(feedCount, savedCount, after) {
    const n = Math.max(0, Math.floor(Number(feedCount) || 0));
    const slots = new Array(n).fill(false);
    const positions = planPositions(n, savedCount, after);

    for (let index = positions.length - 1; index >= 0; index -= 1) {
      slots.splice(positions[index], 0, true);
    }

    return slots;
  }

  // Shift numeric advert positions so they keep their place relative to
  // feed posts after saved cards are inserted.
  function adjustAdverts(data, positions) {
    if (!data || !Array.isArray(data.adverts)) {
      return;
    }

    for (const advert of data.adverts) {
      if (!advert || typeof advert !== "object") {
        continue;
      }

      const position = Number.parseInt(advert.position, 10);
      if (!Number.isFinite(position)) {
        continue;
      }

      let shift = 0;
      for (const insertedAt of positions) {
        if (insertedAt <= position) {
          shift += 1;
        }
      }

      if (shift > 0) {
        advert.position = position + shift;
      }
    }
  }

  /**
   * Inserts saved posts into a feed response payload.
   *
   * @param {object} payload feed AJAX response
   * @param {Array<{id: number|string, html: string}>} savedStories available saved posts
   * @param {{limit?: number, after?: number, seen?: Set<number>}} options
   * @returns {{added: number, ids: number[], positions: number[]}}
   */
  function blend(payload, savedStories, options) {
    const opts = options || {};
    const requestedLimit = Number.isFinite(opts.limit)
      ? Math.max(0, Math.floor(opts.limit))
      : 0;
    const after = Number.isFinite(opts.after) ? Math.max(0, Math.floor(opts.after)) : 0;
    const seen = opts.seen instanceof Set ? opts.seen : new Set();
    const result = { added: 0, ids: [], positions: [] };

    if (!requestedLimit || !isFeedPayload(payload) || !Array.isArray(savedStories)) {
      return result;
    }

    const data = payload.data;
    const stories = data.stories;
    if (stories.length === 0) {
      return result;
    }

    // On a short page do not add more saved posts than there are feed posts:
    // the saved share must not exceed 50%.
    const limit = Math.min(requestedLimit, stories.length);

    const present = new Set();
    for (const story of stories) {
      const id = storyId(story);
      if (id !== null) {
        present.add(id);
      }
    }

    const picked = [];
    for (const story of savedStories) {
      if (picked.length >= limit) {
        break;
      }

      const id = storyId(story);
      if (id === null || !story.html || present.has(id) || seen.has(id)) {
        continue;
      }

      picked.push(story);
      present.add(id);
    }

    if (picked.length === 0) {
      return result;
    }

    // Place the first saved post after `after` feed posts and distribute
    // the rest evenly towards the end of the page.
    const positions = planPositions(stories.length, picked.length, after);

    // Insert from the end so indices do not need recalculation.
    for (let index = picked.length - 1; index >= 0; index -= 1) {
      stories.splice(positions[index], 0, picked[index]);
      seen.add(storyId(picked[index]));
    }

    adjustAdverts(data, positions);

    // The feed engine uses total to detect the end. Saved cards are counted
    // too, so increase total; otherwise the feed would end earlier.
    const total = Number(data.total);
    if (Number.isFinite(total)) {
      data.total = total + picked.length;
    }

    result.added = picked.length;
    result.ids = picked.map(storyId);
    result.positions = positions;
    return result;
  }

  return {
    MAIN_PAGE_NAMES,
    blend,
    isFeedPayload,
    isSavedUrl,
    planPositions,
    planSlots,
  };
});
