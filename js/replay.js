// Keep the last pinfall and a short lead-in, even for a very slow roller.
// One slot per body stores its visible position and orientation, never a
// reference to a live body. NaN in the first coordinate means hidden.
const BowlingReplay = (function () {
  const STRIDE = 7, FRAME = 11 * STRIDE;
  function create(dt) {
    // Keep every collision tick so interpolation cannot skip a rebound.
    const hz = 1 / dt, capacity = Math.ceil(5 * hz);
    const data = new Float32Array(capacity * FRAME), pos = [0, 0, 0];
    let count = 0, impact = -1, start = 0;
    function reset() { count = start = 0; impact = -1; }
    function capture(sim) {
      if (sim.phase === "idle") return;
      if (impact < 0 && sim.phase === "pinfall") {
        impact = count;
        start = Math.max(0, impact - Math.round(hz * 0.22));
      }
      const base = (count++ % capacity) * FRAME;
      for (let i = 0; i <= 10; i++) {
        const b = i === 10 ? sim.ball : sim.pins[i], k = base + i * STRIDE;
        if (!b || !b.enabled) { data[k] = NaN; continue; }
        if (i === 10) sim.ballCenter(pos);
        else sim.pinBase(i, pos);
        data[k] = pos[0]; data[k + 1] = pos[1]; data[k + 2] = pos[2];
        data[k + 3] = b.qx; data[k + 4] = b.qy; data[k + 5] = b.qz; data[k + 6] = b.qw;
      }
      start = Math.max(start, count - capacity);
    }
    function pose(seconds, alley, q, next) {
      const frame = Math.min(count - 1, start + Math.max(0, seconds) * hz);
      const a = Math.floor(frame), b = Math.min(count - 1, a + 1), t = frame - a;
      for (let i = 0; i <= 10; i++) {
        const k = (a % capacity) * FRAME + i * STRIDE, l = (b % capacity) * FRAME + i * STRIDE;
        const visible = !Number.isNaN(data[k]);
        if (visible) {
          const u = Number.isNaN(data[l]) ? k : l;
          for (let j = 0; j < 3; j++) pos[j] = data[k + j] + t * (data[u + j] - data[k + j]);
          q.fromArray(data, k + 3).slerp(next.fromArray(data, u + 3), t);
        }
        if (i === 10) alley.setBall(visible ? pos : null, q);
        else alley.setPin(i, visible ? pos : null, q);
      }
    }
    return { reset, capture, pose, get duration() { return impact < 0 ? 0 : (count - 1 - start) / hz; } };
  }
  return { create };
})();
if (typeof module !== "undefined" && module.exports) module.exports = BowlingReplay;
