/*
 * panels.js — the three screens in the alley, drawn on canvases.
 *
 *   const panels = createPanels(THREE);
 *   panels.score.texture / panels.stats.texture / panels.menu.texture
 *
 *   panels.score.draw({ title, status, lines, practice, deck, banner, call, flash })
 *       The overhead scoreboard, read from the approach (~5 m).
 *       lines: [{ name, color, frames, total, up }] one per bowler (frames: Scoring.frames(), with splits)
 *       practice: { results: [{ text, good }], rows: [[label, value]] } shown instead of lines when set
 *       deck: boolean[10] pins standing for the pindicator (null: none shown); banner: the result in
 *       big letters; call: a smaller line under it (the hit, the leave)
 *       flash: "strike" | "spare" | "split" | null  plays a short celebration (redraws itself for
 *       ~1.8 s on a timer, then stops; later draws during it keep it going with the new data)
 *   panels.stats.draw({ bowler, color, ballName, standingBoard, reading, prev, path, prevPath, lane, hand,
 *                       call, leave, coach, tip, pocket })
 *       The shot monitor beside the approach. reading/prev: Calls.read() of the last and previous shot
 *       (own boards) or null; path/prevPath: sim shot paths (world x, z) for the lane map; coach: lines
 *       of advice; tip: a line for the ball about to be thrown (null for none); pocket: false for a spare
 *       ball (its arrival is not measured against the pocket)
 *   panels.menu.draw(pages, tab)
 *       pages: [{ title, rows, note? }] where a row is one of
 *         { label, options: [{ id, name, short?, blurb? }], value, pick(id) }   a choice (short: chip text)
 *         { button, click(), blurb? }                                      an action
 *         { text }                                                        a paragraph (\n splits lines)
 *         { table: [[cell, ...]], head?: [cell, ...] }                    columns of figures
 *   panels.menu.point(u, v)    -> true if the highlight changed (u, v in 0..1, v up); pass null to clear
 *   panels.menu.press()        activate whatever is highlighted; returns true if something was
 *   panels.menu.tab            index of the page showing (press on a tab changes it)
 */
const Spec = LaneSpec;

export function createPanels(THREE) {
  function surface(w, h) {
    const canvas = document.createElement("canvas");
    canvas.width = w; canvas.height = h;
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return { canvas: canvas, ctx: canvas.getContext("2d"), texture: texture, w: w, h: h };
  }

  const INK = "#f2efe6", DIM = "#9aa0b4", GOLD = "#ffd23d", PINK = "#ff3d7f", TEAL = "#27d6c4", BG = "#0b0e1c", CARD = "#161b33";
  const FONT = "Arial, Helvetica, sans-serif";

  function fit(c, text, x, y, maxWidth) {           // fillText, squeezed rather than spilled
    const wide = c.measureText(text).width;
    if (wide <= maxWidth) { c.fillText(text, x, y); return; }
    c.save(); c.translate(x, y); c.scale(maxWidth / wide, 1); c.fillText(text, 0, 0); c.restore();
  }

  // The pin deck as overhead displays show it: back row on top, head pin nearest the bowler; lit = standing.
  function pindicator(c, deck, cx, top, gap, r, glow) {
    const rows = [[7, 8, 9, 10], [4, 5, 6], [2, 3], [1]];
    rows.forEach(function (row, k) {
      row.forEach(function (pin, j) {
        const x = cx + (j - (row.length - 1) / 2) * gap, y = top + k * gap * 0.87;
        const upNow = deck && deck[pin - 1];
        c.beginPath(); c.arc(x, y, r, 0, Math.PI * 2);
        if (upNow) { c.fillStyle = glow || INK; c.fill(); }
        else { c.fillStyle = "#1d2240"; c.fill(); c.strokeStyle = "#3a4270"; c.lineWidth = 3; c.stroke(); }
        c.fillStyle = upNow ? BG : "#4b5385"; c.font = "700 " + Math.round(r * 0.95) + "px " + FONT;
        c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(String(pin), x, y + 1);
      });
    });
  }

  // ---- scoreboard ---------------------------------------------------------

  const score = surface(2048, 512);
  let scoreData = null, anim = null, animTimer = null;
  const FLASH_S = 1.8;

  score.draw = function (s) {
    scoreData = s;
    if (s.flash) {
      anim = { kind: s.flash, t0: performance.now() };
      if (!animTimer) animTimer = setInterval(tick, 50);
    }
    render(anim ? (performance.now() - anim.t0) / 1000 : FLASH_S);
  };

  function tick() {
    const t = (performance.now() - anim.t0) / 1000;
    if (t >= FLASH_S) { clearInterval(animTimer); animTimer = null; anim = null; render(FLASH_S); return; }
    render(t);
  }

  function frameRow(c, line, x0, y0, w, h, labels) {
    const nameW = line.name ? 190 : 0, totalW = 230;
    const fw = (w - nameW - totalW) / 10;
    if (line.name) {
      c.fillStyle = line.up ? line.color : CARD; c.fillRect(x0, y0, nameW - 10, h);
      c.fillStyle = line.up ? BG : line.color; c.textAlign = "left"; c.textBaseline = "middle";
      c.font = "700 " + Math.min(46, Math.round(h * 0.42)) + "px " + FONT;
      if (line.portrait) {
        const size = Math.min(148, h * 0.62);
        c.drawImage(line.portrait, x0 + 90 - size / 2, y0 + h * 0.07, size, size);
      }
      fit(c, line.name, x0 + 14, y0 + h * (line.portrait ? 0.84 : 0.5), nameW - 34);
    }
    const fx = x0 + nameW;
    const markH = Math.round(h * (labels ? 0.36 : 0.46)), markY = y0 + (labels ? h * 0.2 : 6);
    const markFont = Math.round(markH * 0.78), totalFont = Math.round(Math.min(92, h * (labels ? 0.3 : 0.44)));
    for (let f = 0; f < 10; f++) {
      const fr = line.frames[f], x = fx + f * fw, current = line.up && line.current === f + 1;
      c.fillStyle = current ? "#26306a" : CARD; c.fillRect(x + 3, y0, fw - 6, h);
      if (current) { c.strokeStyle = GOLD; c.lineWidth = 5; c.strokeRect(x + 3, y0, fw - 6, h); }
      if (labels) { c.fillStyle = DIM; c.font = "700 30px " + FONT; c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(String(f + 1), x + fw / 2, y0 + h * 0.1); }
      const slots = f === 9 ? 3 : 2, sw = (fw - 14) / slots;
      for (let k = 0; k < slots; k++) {
        const sx = x + 7 + k * sw;
        c.strokeStyle = "#3a4270"; c.lineWidth = 2; c.strokeRect(sx + 2, markY, sw - 4, markH);
        const m = fr.marks[k];
        if (!m) continue;
        const mx = sx + sw / 2, my = markY + markH / 2;
        if (fr.splits && fr.splits[k]) {          // a split is circled on the sheet
          c.strokeStyle = PINK; c.lineWidth = 4; c.beginPath(); c.arc(mx, my + 1, markH * 0.4, 0, Math.PI * 2); c.stroke();
        }
        c.fillStyle = m === "X" ? PINK : m === "/" ? TEAL : INK;
        c.font = "700 " + (fr.splits && fr.splits[k] ? Math.round(markFont * 0.8) : markFont) + "px " + FONT;
        c.textAlign = "center"; c.textBaseline = "middle"; c.fillText(m, mx, my + 2);
      }
      if (fr.total !== null) {
        c.fillStyle = INK; c.font = "700 " + totalFont + "px " + FONT; c.textAlign = "center"; c.textBaseline = "middle";
        c.fillText(String(fr.total), x + fw / 2, markY + markH + (y0 + h - markY - markH) / 2 + 2);
      }
    }
    const tx = fx + 10 * fw + 8;
    c.fillStyle = line.up ? "#26306a" : CARD; c.fillRect(tx, y0, totalW - 8, h);
    if (labels) { c.fillStyle = DIM; c.font = "700 30px " + FONT; c.textAlign = "center"; c.fillText("TOTAL", tx + (totalW - 8) / 2, y0 + h * 0.1); }
    c.fillStyle = GOLD; c.font = "700 " + Math.round(Math.min(150, h * (labels ? 0.5 : 0.7))) + "px " + FONT; c.textAlign = "center"; c.textBaseline = "middle";
    c.fillText(String(line.total), tx + (totalW - 8) / 2, y0 + h * (labels ? 0.6 : 0.52));
  }

  function practiceSheet(c, p, x0, y0, w, h) {
    c.fillStyle = CARD; c.fillRect(x0, y0, w, h);
    const n = Math.min(12, p.results.length), cw = w / 12;
    c.textAlign = "center"; c.textBaseline = "middle";
    p.results.slice(-12).forEach(function (r, i) {
      c.fillStyle = r.good ? TEAL : "#26306a"; c.beginPath(); c.roundRect(x0 + i * cw + 8, y0 + 16, cw - 16, 120, 14); c.fill();
      c.fillStyle = r.good ? BG : INK; c.font = "700 54px " + FONT; fit(c, r.text, x0 + i * cw + cw / 2, y0 + 78, cw - 28);
    });
    if (!n) { c.fillStyle = DIM; c.font = "400 44px " + FONT; c.fillText("Each ball you throw appears here", x0 + w / 2, y0 + 76); }
    const rows = p.rows || [], colW = w / Math.max(1, rows.length);
    rows.forEach(function (r, i) {
      c.fillStyle = DIM; c.font = "700 34px " + FONT; fit(c, r[0].toUpperCase(), x0 + i * colW + colW / 2, y0 + 190, colW - 20);
      c.fillStyle = INK; c.font = "700 64px " + FONT; fit(c, r[1], x0 + i * colW + colW / 2, y0 + 262, colW - 20);
    });
  }

  function render(t) {
    const s = scoreData, c = score.ctx, w = score.w, h = score.h;
    const flashing = anim && t < FLASH_S, k = flashing ? t / FLASH_S : 1;
    const hue = !flashing ? null : anim.kind === "strike" ? PINK : anim.kind === "spare" ? TEAL : GOLD;
    c.fillStyle = BG; c.fillRect(0, 0, w, h);
    c.textBaseline = "middle"; c.textAlign = "left";
    c.fillStyle = GOLD; c.font = "700 50px " + FONT; c.fillText("LANE 13", 28, 50);
    c.fillStyle = INK; c.font = "400 42px " + FONT; fit(c, s.status || "", 250, 52, 1340);

    const panelX = 1650, left = 20, right = panelX - 24, top = 100, bottom = h - 14;
    if (s.practice) practiceSheet(c, s.practice, left, top, right - left, bottom - top);
    else {
      const n = s.lines.length, gap = n > 1 ? 8 : 0, rh = (bottom - top - gap * (n - 1)) / n;
      s.lines.forEach(function (line, i) { frameRow(c, line, left, top + i * (rh + gap), right - left, rh, n === 1); });
    }

    // Right: the pindicator, and what just happened.
    c.fillStyle = "#11152b"; c.fillRect(panelX, 0, w - panelX, h);
    if (flashing) {             // a sweep of colour across the board, fading
      const a = Math.max(0, 1 - k * 1.3);
      const g = c.createLinearGradient(-400 + k * (w + 800) - 300, 0, -400 + k * (w + 800) + 300, 0);
      g.addColorStop(0, "rgba(0,0,0,0)"); g.addColorStop(0.5, hue); g.addColorStop(1, "rgba(0,0,0,0)");
      c.globalAlpha = 0.45 * a + 0.1; c.fillStyle = g; c.fillRect(0, 0, w, h); c.globalAlpha = 1;
    }
    const cx = panelX + (w - panelX) / 2;
    if (s.deck) {
      // During a strike the lights go out row by row, back row first, like the pins flying.
      let deck = s.deck;
      if (flashing && anim.kind === "strike") {
        const rowFromBack = [3, 2, 2, 1, 1, 1, 0, 0, 0, 0];
        deck = rowFromBack.map(function (row) { return t < 0.15 + 0.15 * row; });
      }
      pindicator(c, deck, cx, 52, 78, 30, flashing && anim.kind === "split" ? PINK : null);
    }
    c.textAlign = "center"; c.textBaseline = "middle";
    const pop = flashing ? 1 + 0.45 * Math.max(0, 1 - k * 2.5) : 1;
    c.save(); c.translate(cx, 362); c.scale(pop, pop);
    c.fillStyle = hue || (s.banner === "STRIKE!" ? PINK : s.banner === "SPARE" ? TEAL : INK);
    c.font = "900 70px " + FONT; fit(c, s.banner || "", 0, 0, (w - panelX - 30) / pop);
    c.restore();
    c.fillStyle = DIM; c.font = "700 38px " + FONT; fit(c, s.call || "", cx, 432, w - panelX - 30);
    score.texture.needsUpdate = true;
  }

  // ---- shot monitor ------------------------------------------------------
  //
  // Three things matter about a shot and get big type: where it started (laydown and arrows), where it
  // turned (breakpoint) and how it arrived (entry board against the pocket, and angle). Release numbers
  // are one smaller line. The previous shot is shown faintly beside each for comparison.

  const stats = surface(768, 768);
  function f1(v) { return v === null || v === undefined || Number.isNaN(v) ? "—" : (Math.round(v * 2) / 2).toFixed(1).replace(".0", "").replace(".5", "½"); }
  function wrapLines(c, text, maxWidth) {
    const out = [];
    let line = "";
    for (const word of text.split(" ")) {
      if (line && c.measureText(line + " " + word).width > maxWidth) { out.push(line); line = word; } else line = line ? line + " " + word : word;
    }
    if (line) out.push(line);
    return out;
  }

  stats.draw = function (s) {
    const c = stats.ctx, w = stats.w, h = stats.h, r = s.reading, p = s.prev;
    c.fillStyle = BG; c.fillRect(0, 0, w, h);
    c.textBaseline = "middle";
    // Who is up, with what, standing where.
    c.fillStyle = s.color || GOLD; c.fillRect(0, 0, 12, 64);
    c.textAlign = "left"; c.fillStyle = s.color || GOLD; c.font = "700 34px " + FONT; fit(c, (s.bowler || "Bowler") + (s.hand === "left" ? " · L" : " · R"), 26, 30, 260);
    c.fillStyle = DIM; c.font = "400 22px " + FONT; fit(c, s.ballName || "", 300, 30, 270);
    c.fillStyle = TEAL; c.font = "700 26px " + FONT; c.textAlign = "right"; c.fillText("Feet " + f1(s.standingBoard), 742, 30);

    const TX = 24, TW = 548;            // text column; the lane map is to the right of it
    c.textAlign = "left";
    if (r) {
      c.fillStyle = s.callColor || INK; c.font = "900 44px " + FONT; fit(c, (s.call || "").toUpperCase(), TX, 96, TW);
      c.fillStyle = INK; c.font = "700 30px " + FONT; fit(c, s.leave || "", TX, 138, TW);
      const ahead = r.entry && s.pocket !== false ? r.entry.board - 17.5 : null;
      const blocks = [
        ["STARTED", "lay " + f1(r.laydown) + " · arrows " + f1(r.arrows), p ? "was " + f1(p.laydown) + " · " + f1(p.arrows) : ""],
        ["TURNED", r.breakpoint ? "board " + f1(r.breakpoint.board) + " at " + Math.round(r.breakpoint.feet) + " ft" : "no breakpoint", p && p.breakpoint ? "was " + f1(p.breakpoint.board) + " at " + Math.round(p.breakpoint.feet) : ""],
        ["ARRIVED", r.entry ? "board " + f1(r.entry.board) + " · " + r.entry.angle.toFixed(1) + "°" : r.gutter ? "gutter" : "—", p && p.entry ? "was " + f1(p.entry.board) + " · " + p.entry.angle.toFixed(1) + "°" : ""],
      ];
      blocks.forEach(function (b, i) {
        const y = 190 + i * 74;
        c.fillStyle = DIM; c.font = "700 20px " + FONT; c.fillText(b[0], TX, y - 18);
        c.fillStyle = INK; c.font = "700 36px " + FONT; fit(c, b[1], TX, y + 14, 360);
        c.fillStyle = "#666c86"; c.font = "400 22px " + FONT; c.textAlign = "right"; fit(c, b[2], TX + TW, y + 14, 180); c.textAlign = "left";
      });
      if (ahead !== null) {             // how far off the pocket, in words a bowler uses
        const off = Math.abs(ahead) < 0.75 ? "in the pocket" : f1(Math.abs(ahead)) + (ahead > 0 ? " high" : " light");
        c.fillStyle = Math.abs(ahead) < 0.75 ? TEAL : GOLD; c.font = "700 22px " + FONT; c.fillText(off, TX + 250, 190 + 2 * 74 - 18);
      }
      c.fillStyle = DIM; c.font = "400 23px " + FONT;
      fit(c, r.mph.toFixed(1) + " mph · " + Math.round(r.revs) + " rpm · rot " + Math.round(r.rotation) + "° · tilt " + Math.round(r.tilt) + "° · loft " + f1(r.loft) + " ft", TX, s.lift ? 389 : 404, TW);
      if (s.lift) {
        const lift = s.lift;
        const lead = (lift.twoHanded ? "Two hands · " : "") + (lift.noThumb ? "No thumb" :
          lift.autoLead!=null ? "Auto finish · "+Math.round(lift.autoLead*1000)+" ms" :
          lift.thumbLead == null ? "Estimated lift" : "Thumb lead ≈ " + Math.round(lift.thumbLead*1000) + " ms");
        c.fillStyle = TEAL; c.font = "700 21px " + FONT;
        fit(c, lead + "   ·   " + Math.round(lift.carried*30/Math.PI) + " → " + Math.round(r.revs) + " rpm", TX, 417, TW);
      }
    } else {
      c.fillStyle = GOLD; c.font = "700 32px " + FONT;
      c.fillText("First roll", TX, 100);
      const steps = s.releaseMode === "thumb" ? [
        ["Hold B or Y with your thumb", "B on the right hand, Y on the left."],
        ["Swing forward", "Lift your thumb just before your ankle."],
        ["Keep hold of the handle", "Follow through. The fingers finish the roll."],
      ] : s.releaseMode === "roll" ? [
        ["Hold side grip and B or Y", "B on the right hand, Y on the left."],
        ["Lift your thumb first", "Feel a light tick. Keep holding the handle."],
        ["Ease off the side button", "Use your middle finger to time the roll."],
      ] : [
        ["Hold the index trigger", "Keep a secure grip on the handle."],
        [s.fitted ? "Straight grip set" : "Rest your arm by your thigh", s.fitted ? "Check the gold rod across the lane." : "Hold still. Tap B or Y to set straight."],
        s.releaseMode === "swing" ? ["Swing low with the trigger held", "The ball rolls off automatically."] :
        s.releaseMode === "fingers" ? ["Thumb stays out of the ball", "Lift the index finger at your ankle."] :
          ["Swing forward past your ankle", s.releaseMode === "classic" ? "Release both buttons. Keep your grip." : "Lift only your index finger."],
      ];
      steps.forEach(([title, detail], i) => {
        const y = 152 + i * 92;
        c.fillStyle = TEAL; c.font = "700 29px " + FONT;
        c.fillText(String(i + 1), TX, y);
        c.fillStyle = INK; fit(c, title, TX + 40, y, TW - 40);
        c.fillStyle = DIM; c.font = "400 26px " + FONT;
        fit(c, detail, TX + 40, y + 34, TW - 40);
      });
      c.fillStyle = TEAL; c.font = "700 22px " + FONT;
      c.fillText("A / X   →   Help for grip and hook tips", TX, 411);
    }

    // The coach: the advice for this shot, then the tip for the next ball.
    const lines = s.retry ? [s.retry] : (s.coach || []).filter(Boolean).concat(s.tip ? [s.tip] : []);
    if (lines.length) {
      c.font = "400 28px " + FONT;
      const wrapped = [];
      lines.forEach(function (t, i) { wrapLines(c, t, TW - 32).forEach(function (l) { wrapped.push({ text: l, tip: s.tip && i === lines.length - 1, head: i === 0 && !!(s.coach || []).length }); }); });
      const shown = wrapped.slice(0, 8), boxY = 436, boxH = h - boxY - 20;
      c.fillStyle = "#10243a"; c.beginPath(); c.roundRect(TX - 10, boxY, TW + 10, boxH, 14); c.fill();
      c.fillStyle = TEAL; c.font = "700 19px " + FONT; c.fillText(s.retry?"TRY AGAIN  ·  NO BALL COUNTED":"COACH", TX + 6, boxY + 20);
      shown.forEach(function (l, i) {
        c.fillStyle = l.tip ? GOLD : l.head ? INK : "#bdf3ec"; c.font = (l.head ? "700 " : "400 ") + "28px " + FONT;
        c.fillText(l.text, TX + 6, boxY + 54 + i * 36);
      });
    }

    // Lane map: 39 boards by 60 ft, width exaggerated, oil in blue, this shot bright and the last one faint.
    const mx = 594, my = 70, mw = 150, mh = 640;
    c.fillStyle = "#c9a36a"; c.fillRect(mx, my, mw, mh);
    if (s.lane) {
      const cols = 39, rows2 = 60, cw = mw / cols, ch = mh / rows2;
      for (let rr = 0; rr < rows2; rr++) {
        for (let k = 0; k < cols; k++) {
          const u = Oil.unitsAt(s.lane, -Spec.HALF_WIDTH + (k + 0.5) * Spec.BOARD_WIDTH, -(rr + 0.5) * Spec.FOOT);
          if (u < 0.3) continue;
          c.fillStyle = "rgba(40,110,255," + Math.min(0.85, Math.pow(u / 80, 0.55)) + ")";
          c.fillRect(mx + k * cw, my + mh - (rr + 1) * ch, cw + 0.6, ch + 0.6);
        }
      }
    }
    const X = function (x) { return mx + (x + Spec.HALF_WIDTH) / Spec.WIDTH * mw; }, Z = function (z) { return my + mh + z / (60 * Spec.FOOT) * mh; };
    c.strokeStyle = "rgba(0,0,0,0.35)"; c.lineWidth = 1;
    for (let b = 5; b <= 35; b += 5) { const x = X(Spec.boardToX(b)); c.beginPath(); c.moveTo(x, my); c.lineTo(x, my + mh); c.stroke(); }
    // The arrows, and the pocket the bowler is aiming at.
    c.fillStyle = "rgba(20,20,20,0.7)";
    for (let b = 5; b <= 35; b += 5) { const x = X(Spec.boardToX(b)), y = Z(Spec.ARROWS_Z); c.beginPath(); c.moveTo(x, y - 9); c.lineTo(x - 4, y + 5); c.lineTo(x + 4, y + 5); c.fill(); }
    const pocketX = X(Spec.boardToX(s.hand === "left" ? 40 - 17.5 : 17.5));
    c.fillStyle = TEAL; c.beginPath(); c.moveTo(pocketX, my + 2); c.lineTo(pocketX - 7, my - 10); c.lineTo(pocketX + 7, my - 10); c.fill();
    c.fillStyle = "#fff"; c.fillRect(X(0) - 4, my - 4, 8, 8);
    function trace(path, faint) {
      if (!path || path.length < 2) return;
      c.lineWidth = faint ? 3 : 5; c.lineJoin = "round";
      for (let i = 1; i < path.length; i++) {
        const a = path[i - 1], b = path[i];
        if (b.z < Spec.HEAD_PIN_Z) break;
        c.strokeStyle = faint ? "rgba(255,255,255,0.35)" : b.slip > 2.5 ? "#7fe0ff" : b.slip > 0.3 ? "#ff9d1f" : "#59ff73";
        c.beginPath(); c.moveTo(X(a.x), Z(a.z)); c.lineTo(X(b.x), Z(b.z)); c.stroke();
      }
    }
    trace(s.prevPath, true);
    trace(s.path, false);
    c.textAlign = "center"; c.fillStyle = DIM; c.font = "400 18px " + FONT;
    c.fillText("skid · hook · roll", mx + mw / 2, my + mh + 20);
    c.fillStyle = "#7fe0ff"; c.fillRect(mx + 4, my + mh + 34, 44, 5);
    c.fillStyle = "#ff9d1f"; c.fillRect(mx + 53, my + mh + 34, 44, 5);
    c.fillStyle = "#59ff73"; c.fillRect(mx + 102, my + mh + 34, 44, 5);
    stats.texture.needsUpdate = true;
  };

  // ---- menu ---------------------------------------------------------------

  const menu = surface(1280, 896);
  menu.tab = 0;
  let pagesShown = [], targets = [], hot = -1;

  function wrap(c, text, x, y, maxWidth, lineHeight) {
    for (const para of text.split("\n")) {
      let line = "";
      for (const word of para.split(" ")) {
        if (line && c.measureText(line + " " + word).width > maxWidth) { c.fillText(line, x, y); y += lineHeight; line = word; }
        else line = line ? line + " " + word : word;
      }
      c.fillText(line, x, y); y += lineHeight;
    }
    return y;
  }

  function chip(c, t, index, text, x, y, w, h, selected) {
    c.fillStyle = selected ? GOLD : index === hot ? "#34406f" : CARD;
    c.beginPath(); c.roundRect(x, y, w, h, 12); c.fill();
    if (index === hot && !selected) { c.strokeStyle = TEAL; c.lineWidth = 3; c.stroke(); }
    c.fillStyle = selected ? "#161200" : INK; c.textAlign = "center"; c.textBaseline = "middle";
    const wide = c.measureText(text).width, room = w - 16;
    c.save(); c.translate(x + w / 2, y + h / 2 + 1);
    if (wide > room) c.scale(room / wide, 1);            // squeeze a long name rather than spill it
    c.fillText(text, 0, 0);
    c.restore();
    t.x = x; t.y = y; t.w = w; t.h = h;
  }

  menu.draw = function (pages, tab) {
    if (pages) pagesShown = pages;
    if (tab !== undefined) menu.tab = tab;
    const c = menu.ctx, w = menu.w, h = menu.h, page = pagesShown[menu.tab];
    targets = [];
    c.clearRect(0, 0, w, h);
    c.fillStyle = "rgba(9,11,24,0.96)"; c.beginPath(); c.roundRect(0, 0, w, h, 28); c.fill();
    c.strokeStyle = "#2c3563"; c.lineWidth = 4; c.stroke();

    c.font = "700 34px " + FONT;
    const tw = (w - 60) / pagesShown.length;
    pagesShown.forEach(function (p, i) {
      const t = { act: function () { menu.tab = i; } };
      targets.push(t);
      chip(c, t, targets.length - 1, p.title, 30 + i * tw + 6, 26, tw - 12, 64, i === menu.tab);
    });

    let y = 126;
    for (const row of page.rows) {
      if (row.text) {
        c.fillStyle = INK; c.font = "400 29px " + FONT; c.textAlign = "left"; c.textBaseline = "top";
        y = wrap(c, row.text, 40, y, w - 80, 40) + 14;
      } else if (row.table) {
        const all = row.head ? [row.head].concat(row.table) : row.table, cols = all[0].length;
        const first = 470, colW = (w - 80 - first) / Math.max(1, cols - 1);
        c.textBaseline = "middle";
        all.forEach(function (cells, i) {
          const head = row.head && i === 0;
          if (!head && i % 2 === (row.head ? 1 : 0)) { c.fillStyle = "#121733"; c.fillRect(30, y - 4, w - 60, row.compact ? 33 : 42); }
          cells.forEach(function (cell, j) {
            c.fillStyle = head ? GOLD : j === 0 ? DIM : INK; c.font = (head || j > 0 ? "700 " : "400 ") + "28px " + FONT;
            c.textAlign = j === 0 ? "left" : "center";
            fit(c, String(cell), j === 0 ? 44 : 40 + first + (j - 0.5) * colW, y + 17, j === 0 ? first - 20 : colW - 12);
          });
          y += row.compact ? 33 : 42;
        });
        y += 14;
      } else if (row.button) {
        c.font = "700 32px " + FONT;
        const t = { act: row.click, blurb: row.blurb };
        targets.push(t);
        chip(c, t, targets.length - 1, row.button, 40, y, 420, 62, false);
        y += 80;
      } else {
        c.fillStyle = DIM; c.font = "700 26px " + FONT; c.textAlign = "left"; c.textBaseline = "middle";
        c.fillText(row.label.toUpperCase(), 40, y + 30);
        const x0 = 250, gap = 10, cw = (w - x0 - 40 - gap * (row.options.length - 1)) / row.options.length;
        c.font = (cw < 150 ? "700 22px " : "700 25px ") + FONT;
        row.options.forEach(function (o, i) {
          const t = { act: function () { row.pick(o.id); }, blurb: o.blurb };
          targets.push(t);
          chip(c, t, targets.length - 1, o.short || o.name, x0 + i * (cw + gap), y, cw, 60, String(o.id) === String(row.value));
        });
        y += 74;
      }
    }
    // Explain whatever is under the pointer, else the page's own note.
    const explain = hot >= 0 && targets[hot] && targets[hot].blurb ? targets[hot].blurb : page.note || "";
    if (explain) {
      c.fillStyle = "#11152b"; c.beginPath(); c.roundRect(30, h - 170, w - 60, 140, 14); c.fill();
      c.fillStyle = TEAL; c.font = "400 28px " + FONT; c.textAlign = "left"; c.textBaseline = "top";
      wrap(c, explain, 52, h - 152, w - 104, 38);
    }
    menu.texture.needsUpdate = true;
  };

  menu.point = function (u, v) {
    let found = -1;
    if (u !== null) {
      const x = u * menu.w, y = (1 - v) * menu.h;
      for (let i = 0; i < targets.length; i++) {
        const t = targets[i];
        if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) { found = i; break; }
      }
    }
    if (found === hot) return false;
    hot = found;
    menu.draw();
    return true;
  };

  menu.press = function () {
    if (hot < 0 || !targets[hot]) return false;
    targets[hot].act();
    return true;
  };

  return { score: score, stats: stats, menu: menu };
}
