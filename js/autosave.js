// Snapshot only completed updates. A retry must never read a moving ball,
// re-score a delivery or replace a newer save made in a different tab.
const Autosave = (() => {
  function slot(key, decode, storage = () => localStorage) {
    const backup = key + "/previous";
    let observed, valid, pending, problem = "", recovered = false;
    function load(fallback) {
      try {
        const db = storage();
        observed = db.getItem(key);
        for (const raw of [observed, db.getItem(backup)]) {
          if (raw === null) continue;
          try {
            const value = decode(raw);
            valid = raw;
            recovered = raw !== observed;
            return value;
          } catch { problem = "damaged"; }
        }
      } catch { problem = "storage"; }
      return fallback;
    }
    function flush() {
      if (pending === undefined) return true;
      try {
        const db = storage();
        const current = db.getItem(key);
        if (current !== (observed ?? null) && current !== pending) {
          problem = "conflict";
          return false;
        }
        if (current !== pending) {
          // A failed rotation must not stop a smaller new primary from fitting.
          if (valid !== undefined && valid === observed) {
            try { db.setItem(backup, valid); } catch { /* preserve the existing backup */ }
          }
          db.setItem(key, pending);
        }
        observed = valid = pending;
        pending = undefined;
        recovered = false;
        problem = "";
        return true;
      } catch { problem = "storage"; return false; }
    }
    function write(value) {
      pending = JSON.stringify(value);
      return flush();
    }
    return { load, write, flush, get dirty() { return pending !== undefined; },
      get status() { return recovered && !pending ? "recovered" : problem; } };
  }
  return {slot};
})();
if (typeof module !== "undefined") module.exports = Autosave;
