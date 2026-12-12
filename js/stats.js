/*
 * stats.js — the numbers a bowler keeps: per session, per career, per line.
 *
 * A delivery becomes one small plain record (it is saved, so it holds no
 * references). Counters are sums over records, so a session and a career
 * are the same kind of thing and adding one to the other is just addition.
 *
 * Interface
 *   Stats.delivery({ seat, mode, before, after, foul, reading, fullRack? }) -> record
 *       before/after: boolean[10] standing; reading: Calls.read() of the ball (own boards); fullRack:
 *       the ball was thrown at a fresh rack (default: all ten were standing; pass false for a second
 *       ball after a gutter, which is a spare chance at ten pins)
 *       record: { seat, mode, fullRack, pins, left, foul, strike, spare, wasSingle, wasSplit, split, pocket,
 *                 gutter, mph, revs, laydown, arrows, breakpoint, entry, angle }  (numbers or null)
 *       split: a full-rack ball that left a split; wasSingle / wasSplit: a spare ball at one pin / a split
 *   Stats.count(records)          -> counters (all plain numbers)
 *   Stats.add(a, b)               -> counters a + b (either may be undefined)
 *   Stats.summary(counters)       -> [[label, value]] ready to show; "—" where there is no data yet
 *   Stats.spread(records, n)      -> { shots, laydown, arrows, breakpoint, entry, mph, revs } over the
 *       last n full-rack records: each { mean, sd } (sd in boards / mph / rpm), or null if fewer than 2
 *   Stats.newCareer()             -> { counters, games: [], lifetime: { games, total, high } }
 *   Stats.addGame(career, { score, pattern, date, strikes, spares }) keeps the 50 most recent games
 *   Stats.careerSummary(career)   -> [[label, value]]: games, average, high game, last five
 */
const Stats = (function () {
  "use strict";

  const node = typeof module !== "undefined" && module.exports;
  const CallsLib = node ? require("./calls.js") : Calls;

  function delivery(o) {
    const r = o.reading, fullRack = o.fullRack === undefined ? o.before.every(Boolean) : !!o.fullRack;
    const up = function (s) { return s.filter(Boolean).length; };
    const leftAfter = up(o.after), wasUp = up(o.before);
    const call = CallsLib.hit(r, fullRack && leftAfter === 0);
    const n = function (v) { return v === null || v === undefined ? null : Math.round(v * 10) / 10; };
    return {
      seat: o.seat || 0, mode: o.mode || "game", fullRack: fullRack,
      pins: o.foul ? 0 : wasUp - leftAfter, left: o.foul ? wasUp : leftAfter, foul: !!o.foul,
      strike: fullRack && !o.foul && leftAfter === 0,
      spare: !fullRack && !o.foul && leftAfter === 0,
      wasSingle: !fullRack && wasUp === 1,
      wasSplit: !fullRack && CallsLib.isSplit(o.before),
      split: fullRack && !o.foul && CallsLib.isSplit(o.after),
      pocket: fullRack && (call.id === "pocket" || (call.id === "high" && call.offset <= 1.5) || (call.id === "light" && call.offset >= -1.5)),
      gutter: r.gutter,
      mph: n(r.mph), revs: Math.round(r.revs), laydown: n(r.laydown), arrows: n(r.arrows),
      breakpoint: r.breakpoint ? n(r.breakpoint.board) : null, entry: r.entry ? n(r.entry.board) : null, angle: r.entry ? n(r.entry.angle) : null,
    };
  }

  const ZERO = { balls: 0, firstBalls: 0, firstPins: 0, strikes: 0, spareChances: 0, spares: 0, singleChances: 0, singles: 0,
    splits: 0, splitChances: 0, splitsMade: 0, pocket: 0, pocketStrikes: 0, mphSum: 0, revsSum: 0, timed: 0, gutters: 0, fouls: 0 };

  function count(records) {
    const c = Object.assign({}, ZERO);
    for (const d of records) {
      c.balls++;
      if (d.foul) c.fouls++;
      if (d.gutter) c.gutters++;
      if (d.mph) { c.mphSum += d.mph; c.revsSum += d.revs; c.timed++; }
      if (d.fullRack) {
        c.firstBalls++; c.firstPins += d.pins;
        if (d.strike) c.strikes++;
        if (d.split) c.splits++;
        if (d.pocket) { c.pocket++; if (d.strike) c.pocketStrikes++; }
      } else {
        c.spareChances++;
        if (d.spare) c.spares++;
        if (d.wasSingle) { c.singleChances++; if (d.spare) c.singles++; }
        if (d.wasSplit) { c.splitChances++; if (d.spare) c.splitsMade++; }
      }
    }
    return c;
  }

  function add(a, b) {
    const c = Object.assign({}, ZERO);
    for (const k in ZERO) c[k] = ((a && a[k]) || 0) + ((b && b[k]) || 0);
    return c;
  }

  function pct(n, d) { return d ? Math.round(100 * n / d) + "%  (" + n + "/" + d + ")" : "—"; }

  function summary(c) {
    return [
      ["Strikes", pct(c.strikes, c.firstBalls)],
      ["Spares made", pct(c.spares, c.spareChances)],
      ["Single pins", pct(c.singles, c.singleChances)],
      ["Splits left / made", c.splits + " / " + (c.splitChances ? c.splitsMade + " of " + c.splitChances : "0")],
      ["First-ball average", c.firstBalls ? (c.firstPins / c.firstBalls).toFixed(1) + " pins" : "—"],
      ["Pocket hits", pct(c.pocket, c.firstBalls)],
      ["Carry (strikes / pocket)", pct(c.pocketStrikes, c.pocket)],
      ["Speed · revs", c.timed ? (c.mphSum / c.timed).toFixed(1) + " mph · " + Math.round(c.revsSum / c.timed) + " rpm" : "—"],
    ];
  }

  function spread(records, n) {
    const shots = records.filter(function (d) { return d.fullRack && !d.foul; }).slice(-(n || 10));
    function of(key) {
      const v = shots.map(function (d) { return d[key]; }).filter(function (x) { return x !== null && x !== undefined; });
      if (v.length < 2) return null;
      const mean = v.reduce(function (a, b) { return a + b; }, 0) / v.length;
      return { mean: mean, sd: Math.sqrt(v.reduce(function (a, b) { return a + (b - mean) * (b - mean); }, 0) / (v.length - 1)) };
    }
    return { shots: shots.length, laydown: of("laydown"), arrows: of("arrows"), breakpoint: of("breakpoint"), entry: of("entry"), mph: of("mph"), revs: of("revs") };
  }

  function newCareer() { return { counters: Object.assign({}, ZERO), games: [], lifetime: { games: 0, total: 0, high: null } }; }

  // Legacy saves contain only the recent list; seed lifetime values from scores available there.
  function normalizeCareer(career) {
    if (!career.counters) career.counters = Object.assign({}, ZERO);
    career.games = Array.isArray(career.games) ? career.games : [];
    if (!career.lifetime || typeof career.lifetime.games !== "number" || typeof career.lifetime.total !== "number") {
      const scores = career.games.map(function (g) { return Number(g.score) || 0; });
      career.lifetime = { games: scores.length, total: scores.reduce(function (a, b) { return a + b; }, 0), high: scores.length ? Math.max.apply(null, scores) : null };
    } else if (typeof career.lifetime.high !== "number" && career.lifetime.high !== null) {
      career.lifetime.high = career.games.length ? Math.max.apply(null, career.games.map(function (g) { return Number(g.score) || 0; })) : null;
    }
    return career;
  }

  function addGame(career, g) {
    normalizeCareer(career);
    const score = Number(g.score) || 0;
    career.games.push({ score: score, pattern: g.pattern || "", date: g.date || "", strikes: g.strikes || 0, spares: g.spares || 0 });
    career.lifetime.games++;
    career.lifetime.total += score;
    career.lifetime.high = Math.max(career.lifetime.high || 0, score);
    if (career.games.length > 50) career.games.splice(0, career.games.length - 50);
  }

  function careerSummary(career) {
    normalizeCareer(career);
    const g = career.games, scores = g.map(function (x) { return x.score; }), life = career.lifetime;
    return [
      ["Games", String(life.games)],
      ["Average", life.games ? (life.total / life.games).toFixed(1) : "—"],
      ["High game", life.high !== null ? String(life.high) : "—"],
      ["Last five", g.length ? scores.slice(-5).join("  ") : "—"],
    ];
  }

  return { delivery: delivery, count: count, add: add, summary: summary, spread: spread, newCareer: newCareer, normalizeCareer: normalizeCareer, addGame: addGame, careerSummary: careerSummary };
})();

if (typeof module !== "undefined" && module.exports) module.exports = Stats;
