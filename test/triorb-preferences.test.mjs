import assert from 'node:assert/strict';
import test from 'node:test';
import { createPreferences } from '../src/app/lib/triOrbPreferences.js';

function fakeStorage(t, blocked = false) {
  const store = new Map();
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  const storage = {
    getItem: key => store.get(key),
    setItem: (key, value) => store.set(key, value),
  };
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    get() {
      if (blocked) throw new Error('Storage access denied');
      return storage;
    },
  });
  t.after(() => {
    if (previous) Object.defineProperty(globalThis, 'localStorage', previous);
    else delete globalThis.localStorage;
  });
  return store;
}

test('sizes and per-camera field of view survive reload and ID deletion', t => {
  fakeStorage(t);
  const preferences = createPreferences();
  assert.deepEqual(preferences.sizes().sizesMm, {16: 120, 256: 64, 511: 48});
  assert.ok(preferences.saveSizes({sizesMm: {0: 32.5, 511: 50}, sideMm: null}));
  assert.ok(preferences.saveFov('back-balanced', 71.25));
  assert.ok(preferences.saveFov('back-full', 77));
  const restored = createPreferences();
  assert.deepEqual(restored.sizes(), {sizesMm: {0: 32.5, 511: 50}, sideMm: null});
  assert.equal(restored.fov('back-balanced'), 71.25);
  assert.equal(restored.fov('back-full'), 77);
  assert.equal(restored.fov('other-camera'), null);
  restored.saveSizes({sizesMm: {}, sideMm: 120});
  assert.deepEqual(createPreferences().sizes(), {sizesMm: {}, sideMm: 120});
});

test('invalid persisted values cannot silently generate measurements', t => {
  const store = fakeStorage(t);
  const prefs = createPreferences();
  prefs.saveSizes({sizesMm: {1: 0, 2: -4, 3: null, 4: 60, 512: 80}, sideMm: 0});
  prefs.saveFov('bad', -25);
  const restored = createPreferences();
  assert.deepEqual(restored.sizes(), {sizesMm: {4: 60}, sideMm: null});
  assert.equal(restored.fov('bad'), null);
  store.set('triorb.sizes.v1', '{');
  assert.equal(createPreferences().sizes().sizesMm[16], 120);
});

test('blocked storage keeps the estimate in session memory', t => {
  fakeStorage(t, true);
  const prefs = createPreferences();
  assert.equal(prefs.saveFov('camera', 61), false);
  assert.equal(prefs.fov('camera'), 61);
});

test('sizes are isolated by family and keep legacy 6x6 keys', t => {
  fakeStorage(t);
  const valid = { 16: 120, 'TriOrb_Arc_5x5:16': 50, 'TriOrb_Arc_7x7:16': 70, 'TriOrb_Arc_7x7:2047': 80 };
  createPreferences().saveSizes({
    sizesMm: { ...valid, 'TriOrb_Arc_5x5:256': 40, 'TriOrb_Arc_7x7:2048': 50, 'unknown:16': 30 },
    sideMm: null,
  });
  assert.deepEqual(createPreferences().sizes().sizesMm, valid);
});
