// XR timestamps describe callback cadence, not compositor or GPU performance.
const QuestTiming = (() => {
  const warm = 300000, duration = 1200000;
  function summarize(values) {
    values.sort((a,b) => a-b);
    const pct = q => +values[Math.ceil(q*values.length)-1].toFixed(3);
    return { frames:values.length, p50:pct(.5), p95:pct(.95), p99:pct(.99),
      max:pct(1), gaps:values.filter(v => v > 20.8).length };
  }
  function create() {
    let last = null, previous, elapsed = 0, interruptions = 0, rate, changed = false;
    const groups = new Map(), counts = { full:0, spare:0, replay:0 };
    function pause() {
      if (last !== null && elapsed < warm + duration) interruptions++;
      last = null;
    }
    function frame(time, phase, hz) {
      if (elapsed >= warm + duration) return;
      if (last === null) {
        last = time;
        previous = phase;
        if (rate === undefined) rate = hz ?? null;
        return;
      }
      if ((hz ?? null) !== rate) changed = true;
      const dt = time - last;
      last = time;
      // Attribute the interval to the work submitted by the previous callback.
      if (dt > 0 && elapsed >= warm) {
        if (!groups.has(previous)) groups.set(previous, []);
        groups.get(previous).push(dt);
        if (phase !== previous && Object.hasOwn(counts, phase)) counts[phase]++;
      }
      previous = phase;
      elapsed += Math.max(0,dt);
    }
    function report() {
      const byPhase = {};
      for (const [name, values] of groups) byPhase[name] = summarize(values);
      const all = Array.from(groups.values()).flat();
      return { recordedSeconds:Math.max(0, Math.min(duration, elapsed-warm))/1000,
        complete:elapsed >= warm + duration, interruptions, hz:rate ?? null, rateChanged:changed,
        counts, overall:all.length ? summarize(all) : null, byPhase };
    }
    return { frame, pause, report };
  }
  return { create };
})();
if (typeof module !== "undefined") module.exports = QuestTiming;
