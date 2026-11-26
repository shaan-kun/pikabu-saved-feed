"use strict";

const test = require("node:test");
const assert = require("node:assert/strict");

const core = require("../src/mix-core.js");

function feedPayload(ids, extra) {
  return {
    result: true,
    data: {
      stories: ids.map((id) => ({ id, html: `<article data-story-id="${id}"></article>` })),
      total: 100,
      ...(extra || {}),
    },
  };
}

function savedStories(ids) {
  return ids.map((id) => ({ id, html: `<article data-story-id="${id}"></article>` }));
}

function ids(payload) {
  return payload.data.stories.map((story) => story.id);
}

test("isSavedUrl recognizes only saved URLs", () => {
  assert.equal(core.isSavedUrl("/ajax/saved-stories?page=2"), true);
  assert.equal(core.isSavedUrl("/ajax/saved-stories"), true);
  assert.equal(core.isSavedUrl("/ajax/"), false);
  assert.equal(core.isSavedUrl("/ajax/saved-stories-extra"), false);
});

test("isFeedPayload distinguishes feed payloads from junk", () => {
  assert.equal(core.isFeedPayload(feedPayload([1])), true);
  assert.equal(core.isFeedPayload({ result: true, data: {} }), false);
  assert.equal(core.isFeedPayload(null), false);
});

test("mixes posts after the specified position", () => {
  const payload = feedPayload([1, 2, 3, 4, 5, 6, 7, 8]);
  const result = core.blend(payload, savedStories([100, 101]), {
    limit: 2,
    after: 2,
    seen: new Set(),
  });

  assert.equal(result.added, 2);
  assert.deepEqual(result.positions, [2, 5]);
  assert.deepEqual(ids(payload), [1, 2, 100, 3, 4, 5, 101, 6, 7, 8]);
  assert.equal(payload.data.total, 102);
});

test("respects the limit and saved post order", () => {
  const payload = feedPayload([1, 2, 3, 4]);
  const result = core.blend(payload, savedStories([100, 101, 102]), {
    limit: 1,
    after: 0,
    seen: new Set(),
  });

  assert.equal(result.added, 1);
  assert.deepEqual(result.ids, [100]);
  assert.deepEqual(ids(payload), [100, 1, 2, 3, 4]);
});

test("does not insert duplicates or already seen posts", () => {
  const payload = feedPayload([1, 2, 3]);
  const result = core.blend(payload, savedStories([2, 100, 101]), {
    limit: 5,
    after: 0,
    seen: new Set([101]),
  });

  assert.deepEqual(result.ids, [100]);
  assert.deepEqual(ids(payload), [100, 1, 2, 3]);
});

test("works without seen and does not fail on empty data", () => {
  const payload = feedPayload([1, 2]);
  const result = core.blend(payload, savedStories([100]), { limit: 1, after: 0 });
  assert.equal(result.added, 1);
  assert.equal(core.blend(payload, [], { limit: 2 }).added, 0);
  assert.equal(core.blend(null, savedStories([100]), { limit: 1 }).added, 0);
  assert.equal(core.blend(feedPayload([]), savedStories([100]), { limit: 1 }).added, 0);
});

test("does nothing when the limit is zero", () => {
  const payload = feedPayload([1, 2]);
  const result = core.blend(payload, savedStories([100]), { limit: 0, after: 0 });
  assert.equal(result.added, 0);
  assert.deepEqual(ids(payload), [1, 2]);
});

test("shifts numeric advert positions", () => {
  const payload = feedPayload([1, 2, 3, 4], {
    adverts: [
      { id: 500, position: 0, html: "<article></article>" },
      { id: 501, position: 2, html: "<article></article>" },
      { id: 502, position: "before", html: "<article></article>" },
    ],
  });

  core.blend(payload, savedStories([100, 101]), {
    limit: 2,
    after: 0,
    seen: new Set(),
  });

  assert.equal(payload.data.adverts[0].position, 1);
  assert.equal(payload.data.adverts[1].position, 4);
  assert.equal(payload.data.adverts[2].position, "before");
});

test("planSlots puts the saved post second", () => {
  assert.deepEqual(core.planSlots(8, 1, 1), [
    false,
    true,
    false,
    false,
    false,
    false,
    false,
    false,
    false,
  ]);

  assert.deepEqual(core.planSlots(8, 2, 1), [
    false,
    true,
    false,
    false,
    false,
    false,
    true,
    false,
    false,
    false,
  ]);
});

test("posts alternate at maximum fill", () => {
  assert.deepEqual(core.planPositions(8, 8, 1), [1, 2, 3, 4, 5, 6, 7, 8]);

  const slots = core.planSlots(8, 8, 1);
  assert.equal(slots.length, 16);
  assert.equal(slots.filter(Boolean).length, 8);

  for (let index = 1; index < slots.length; index += 1) {
    assert.notEqual(
      slots[index],
      slots[index - 1],
      `posts stuck together at position ${index}`
    );
  }
});

test("planSlots does not lose or duplicate saved posts", () => {
  for (let saved = 1; saved <= 8; saved += 1) {
    for (let after = 0; after <= 5; after += 1) {
      const slots = core.planSlots(8, saved, after);
      const injected = slots.filter(Boolean).length;
      assert.equal(injected, saved, `saved=${saved}, after=${after}`);
      assert.equal(slots.length, 8 + saved);
    }
  }
});

test("planPositions distributes frequent insertions without long runs", () => {
  assert.deepEqual(core.planPositions(8, 1, 2), [2]);
  assert.deepEqual(core.planPositions(8, 2, 2), [2, 5]);
  assert.deepEqual(core.planPositions(8, 8, 2), [2, 3, 4, 5, 5, 6, 7, 8]);

  for (let saved = 1; saved <= 8; saved += 1) {
    const positions = core.planPositions(8, saved, 0);
    assert.equal(positions.length, saved);
    assert.ok(positions.every((position) => position >= 0 && position <= 8));
    assert.ok(
      positions.every(
        (position, index) => index === 0 || position >= positions[index - 1]
      )
    );

    let run = 1;
    let maxRun = 1;
    for (let index = 1; index < positions.length; index += 1) {
      run = positions[index] === positions[index - 1] ? run + 1 : 1;
      maxRun = Math.max(maxRun, run);
    }
    assert.ok(maxRun <= 2, `too long a run for ${saved}: ${positions}`);
  }
});

test("on a short page the addition does not exceed the number of feed posts", () => {
  const payload = feedPayload([1, 2, 3]);
  const result = core.blend(payload, savedStories([100, 101, 102, 103, 104]), {
    limit: 8,
    after: 0,
    seen: new Set(),
  });

  assert.equal(result.added, 3);
  assert.deepEqual(ids(payload), [100, 1, 2, 101, 3, 102]);
  assert.equal(payload.data.total, 103);
});
