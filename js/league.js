// A season is three qualifying games by total pins and a head-to-head final.
// Keep results, not derived standings. Rivals bowl the same series on reload.
const League = (() => {
  const ranks = ["Amateur", "Club", "Regional", "National", "Professional"];
  const patterns = ["house", "house", "short", "long", "sport"];
  const shop = [
    ["House", 0, "plastic", "pancake", "polish"],
    ["Arc", 75, "urethane", "control", "2000"],
    ["Nova", 125, "hybrid", "benchmark", "2000"],
    ["Orbit", 200, "solid", "heavy", "1000"]
  ];
  const rivals = ["Jo Rivera", "Max Chen", "Kit Brooks"];
  function create() {
    return { version: 1, name: "Bowler 1", level: 0, season: 1, wins: 0, cash: 0,
      bag: [0], ball: 0, scores: [], last: "", pending: null, drill: "10" };
  }
  function rival(p, i, week) {
    const seed = Math.sin(p.season * 93 + i * 73 + week * 13) * 10000;
    return 65 + i * 11 + 29 * p.level + Math.floor(46 * (seed - Math.floor(seed)));
  }
  function standings(p) {
    const rows = [p.name, ...rivals].map((name, id) => {
      const scores = id ? p.scores.map((_, w) => rival(p, id - 1, w)) : p.scores;
      return { name, id, scores, total: scores.reduce((a, b) => a + b, 0) };
    });
    return rows.sort((a, b) => b.total - a.total || a.id - b.id);
  }
  function event(p) {
    if (p.scores.length < 3) return "Week " + (p.scores.length + 1);
    const opponent = standings(p).find(row => row.id);
    return "Final vs " + opponent.name + " · " + rival(p, opponent.id - 1, 3);
  }
  function finish(p, score) {
    if (!Number.isInteger(score) || score < 0 || score > 300) throw Error("Invalid score");
    const final = p.scores.length === 3;
    const label = event(p);
    const opponent = standings(p).find(row => row.id);
    const won = final && score >= rival(p, opponent.id - 1, 3);
    const prize = 40 + Math.floor(score / 5) + (won ? 100 : 0);
    p.pending = null;
    p.cash += prize;
    p.last = label + "  •  " + score + " pins  •  +$" + prize;
    if (!final) p.scores.push(score);
    if (final || (p.scores.length === 3 && standings(p).findIndex(r => !r.id) > 1)) {
      p.last += won ? "  ★  Champion" : final ? "  •  Runner-up" : "  •  Missed cut";
      if (won) { p.wins++; p.level = Math.min(ranks.length - 1, p.level + 1); }
      p.scores = [];
      p.season++;
    }
    return prize;
  }
  function equip(p, index) {
    if (!shop[index]) return false;
    if (!p.bag.includes(index)) {
      if (p.cash < shop[index][1]) return false;
      p.cash -= shop[index][1];
      p.bag.push(index);
    }
    p.ball = index;
    return true;
  }
  function build(p, defaults) {
    const [, , cover, core, surface] = shop[p.ball];
    return { ...defaults, cover, core, surface };
  }
  function decode(raw, oilSize) {
    const p = JSON.parse(raw);
    const int = (n, max) => Number.isSafeInteger(n) && n >= 0 && n <= max;
    if (!p || p.version !== 1 || !int(p.level, ranks.length-1) || !int(p.season, 1e6) || !p.season ||
        !int(p.wins, p.season) || !int(p.cash, 1e9) || typeof p.last !== "string" || p.last.length > 160 ||
        typeof p.name !== "string" || !p.name.trim() || p.name.length > 16 || !["7","10"].includes(p.drill) ||
        !Array.isArray(p.scores) || p.scores.length > 3 || !p.scores.every(s => int(s, 300)) ||
        !Array.isArray(p.bag) || !p.bag.includes(0) || !p.bag.every(i => int(i, shop.length-1)) ||
        !p.bag.includes(p.ball)) throw Error("Invalid league save");
    if (p.pending) {
      const {rolls, pins, oil} = p.pending;
      if (!Array.isArray(rolls) || !rolls.length || rolls.length > 20 ||
          !Array.isArray(pins) || pins.length !== 10 || !pins.every(v => typeof v === "boolean") ||
          !Array.isArray(oil) || oil.length !== oilSize || !oil.every(v => Number.isFinite(v) && v >= 0 && v <= 1000))
        throw Error("Invalid lane");
      const scoring = typeof Scoring === "undefined" ? require("./scoring.js") : Scoring;
      const game = scoring.create();
      let up = 10;
      for (const r of rolls) {
        if (scoring.next(game).over || !int(r.pins, up) || typeof r.foul !== "boolean" || typeof r.split !== "boolean" || (r.foul && r.pins))
          throw Error("Invalid delivery");
        scoring.roll(game, r.pins, r.foul, r.split);
        up = scoring.next(game).fullRack ? 10 : up - r.pins;
      }
      if (scoring.next(game).over || up !== pins.filter(Boolean).length) throw Error("Invalid rack");
    }
    return p;
  }
  return { create, standings, event, finish, equip, build, decode, ranks, patterns, shop };
})();
if (typeof module !== "undefined") module.exports = League;
