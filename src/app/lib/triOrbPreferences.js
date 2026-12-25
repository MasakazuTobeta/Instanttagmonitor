const sizesKey = 'triorb.sizes.v1';
const fovPrefix = 'triorb.fov.v1.';
const sheet = { 16: 120, 256: 64, 511: 48 };

export function isTagId(value) {
  return Number.isInteger(value) && value >= 0 && value <= 511;
}

export function validSize(value) {
  return Number.isFinite(value) && value >= 1 && value <= 10000;
}

export function validFov(value) {
  return Number.isFinite(value) && value >= 10 && value <= 150;
}

// Keep the current session usable in browsers with disabled or full local storage.
export function createPreferences() {
  const session = new Map();
  function read(key) {
    if (session.has(key)) return session.get(key);
    try {
      return JSON.parse(localStorage.getItem(key) ?? 'null');
    } catch {
      return null;
    }
  }
  function write(key, value) {
    session.set(key, value);
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch {
      return false;
    }
  }

  return {
    sizes() {
      const data = read(sizesKey);
      if (!data?.sizesMm || typeof data.sizesMm !== 'object' || Array.isArray(data.sizesMm)) {
        return { sizesMm: { ...sheet }, sideMm: null };
      }
      const entries = Object.entries(data.sizesMm).filter(([id, size]) =>
        isTagId(Number(id)) && String(Number(id)) === id && validSize(size));
      return { sizesMm: Object.fromEntries(entries), sideMm: validSize(data.sideMm) ? data.sideMm : null };
    },
    saveSizes({ sizesMm, sideMm }) {
      return write(sizesKey, { sizesMm, sideMm });
    },
    fov(cameraKey) {
      const value = read(fovPrefix + cameraKey);
      return validFov(value) ? value : null;
    },
    saveFov(cameraKey, value) {
      return write(fovPrefix + cameraKey, value);
    },
  };
}
