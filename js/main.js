import { venue, venues } from "./view/venue.js";
/*
 * main.js — the controller: headset and hands in, a game of bowling out.
 *
 * This is the only file that knows about WebXR, the DOM and the passing of
 * real time. It reads the player's hands, hands a release to the simulation
 * (sim.js), poses the alley's meshes (alley.js) from the result, runs the
 * pinsetter between balls and keeps score (scoring.js).
 *
 * A turn moves through four phases:
 *   ready    the player may pick up the ball (hold a trigger) and throw it
 *   rolling  the simulation owns the ball and pins until they settle
 *   machine  the pinsetter sweeps and re-spots; pins are posed by its timeline
 *   over     ten frames bowled; the menu starts a new game
 */
import * as THREE from "three";
import { buildAlley } from "./view/alley.js";
import { createPanels } from "./view/panels.js";
import { createAudio } from "./view/audio.js";
import { createReplayScreen } from "./view/replay.js";
import { buildHand } from "./view/hand.js";
import { createStudy } from "./view/study-view.js";
import { desktopControls } from "./view/desktop.js";

// The pure modules are classic scripts loaded before this one; their namespaces are globals.
const Spec = LaneSpec;
const STORE = "bowling-vr/settings";

// ---- settings (survive a reload; storage failures are absorbed here) -------

// mode: "game" (ten frames) | "practice" (same shot again: a full rack every ball) | "spares" (a drill's leave every ball)
// players: bowlers on the lane (1-4); hands[seat]: "right" | "left"; balls[seat]: each bowler's ball, with
// `ball` always the one the bowler up is holding (ballSeat says whose it is); drill: a Coach.DRILLS id.
// approach: "stand" (deliver from where you are) | "walk" (the alley walks you to the line as you swing: approach.js);
// tempo: that walk's pace as Approach has learned it (null: not yet).
const DEFAULTS = { ball: Object.assign({}, Balls.DEFAULT), pattern: "house", transition: 1, showOil: false, showTrace: true, armView: "natural", mode: "game", fouls: true, sound: true,
  players: 1, hands: ["right", "right", "right", "right"], balls: [], ballSeat: 0, drill: "10", approach: "stand", tempo: null };
const settingSave = Autosave.slot(STORE, JSON.parse);
const settings = Object.assign({}, DEFAULTS, settingSave.load({}));
function save() {
  if (!openSettings && !splitSettings) showSaveStatus(settingSave.write(settings));
}

const careerSave = Autosave.slot("bowling-vr/career", raw => Stats.normalizeCareer(JSON.parse(raw)));
const career = careerSave.load(Stats.newCareer());
function saveCareer() { showSaveStatus(careerSave.write(career)); }

// ---- world -----------------------------------------------------------------

const canvas = document.getElementById("view");
const renderer = new THREE.WebGLRenderer({ canvas: canvas, antialias: true });
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.xr.enabled = true;
renderer.xr.setFramebufferScaleFactor(1.2);

const alley = buildAlley(THREE);
const panels = createPanels(THREE);
const audio = createAudio();
const scene = alley.scene;
const coverMesh=scene.getObjectByName("ball");
const shoulderRight=new THREE.Vector3();
alley.scoreScreen.material.map = panels.score.texture;
alley.statsScreen.material.map = panels.stats.texture;

// The player's play space rides on a rig that slides about the approach.
const STAND_Z = 1.3, WALK_Z = 2.2;      // m behind the foul line a turn starts: a step from it, or two strides and a slide
const rig = new THREE.Group();
rig.position.set(0.1, 0, settings.approach === "walk" ? WALK_Z : STAND_Z);
scene.add(rig);
const camera = new THREE.PerspectiveCamera(62, 1, 0.05, 60);
camera.position.set(0, 1.62, 0);
camera.rotation.x = -0.16;
rig.add(camera);

const MENU_W = 1.5, MENU_H = 1.05;
const menuMesh = new THREE.Mesh(new THREE.PlaneGeometry(MENU_W, MENU_H), new THREE.MeshBasicMaterial({ map: panels.menu.texture, transparent: true, toneMapped: false }));
menuMesh.visible = false; menuMesh.renderOrder = 10;
scene.add(menuMesh);

function makeHand(side) {
  const glove = buildHand(THREE, side), g = glove.mesh;
  const laser = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3(0, 0, 1)]),   // along +Z: the axis lookAt() aims
    new THREE.LineBasicMaterial({ color: 0x27d6c4, toneMapped: false }));
  laser.visible = false;
  scene.add(g); scene.add(laser);
  g.visible = false;
  // tracked: a pose this frame. seen: when it last had one (s). motion: what the pose said about
  // its own velocities, for Release.track. hold: the active release control.
  // arm: where the hand is from the rig (world axes), and swing its velocity there (m/s; speed its size):
  // the arm's own motion, whatever the rig is doing.
  return { mesh: g, glove: glove, laser: laser, tracked: false, hasVelocity: false, seen: -Infinity, pos: [0, 0, 0], quat: [0, 0, 0, 1], rayFrom: [0, 0, 0], rayDir: [0, 0, -1],
    motion: { linearVelocity: null, angularVelocity: null, emulated: false },
    trigger: 0, squeeze: 0, hold: 0, stickX: 0, stickY: 0, stickClick: false, menuButton: false, oilButton: false,
    wasTrigger: false, wasHold: false, wasStick: false, wasMenu: false, wasOil: false, gamepad: null, arm: [0, 0, 0], swing: [0, 0, 0], speed: 0 };
}
const hands = { left: makeHand("left"), right: makeHand("right") };
// The ball in the hand: `pending` while a release waits for tracking to see it; `thrower` felt the last ball go.
const hold = { pending: null, since: 0, buzzAt: 0, thrower: null, ballAtPins: false };

// Round the head, black, and normally not drawn: see runBlink.
const shade = new THREE.Mesh(new THREE.SphereGeometry(0.25, 12, 8), new THREE.MeshBasicMaterial({ color: 0x000000, side: THREE.BackSide, transparent: true, opacity: 0, depthTest: false, toneMapped: false }));
shade.visible = false; shade.renderOrder = 100;
scene.add(shade);

// The rod through the held ball shows the axis it will spin about.
const axisRod = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 2 * Spec.BALL_RADIUS + 0.12, 8), new THREE.MeshBasicMaterial({ color: 0xffd23d, toneMapped: false }));
axisRod.visible = false;
scene.add(axisRod);
const ROD_AXIS = new THREE.Vector3(0, 1, 0);       // a cylinder's length
// How the ball is turned in each hand (in grip space): its grip under the palm, its finger holes
// toward the fingers. Set by applyBall, since each ball is drilled for its own axis.
const inHand = { right: new THREE.Quaternion(), left: new THREE.Quaternion() };
function heldBallQuat(side,q,out,angle=0) {
  return out.fromArray(Release.attitude(q,side,inHand[side].toArray(),angle));
}
function fitBallToHands(grip) {
  for (const side of ["right", "left"]) {
    inHand[side].fromArray(Balls.gripFrame(grip,side));
  }
}

// ---- game state ------------------------------------------------------------

const sim = BowlingSim.create({ pattern: settings.pattern, transition: settings.transition, seed: (Math.random() * 4294967296) >>> 0 });   // a new night, new racks
const clip = BowlingReplay.create(BowlingSim.DT);
let splitClip = false;
sim.onStep = clip.capture;
const replay = createReplayScreen(THREE, alley, clip);
const replayButton = document.getElementById("replay");
function canReplay() {
  return (phase === "ready" || phase === "over") && !holder && !blink && clip.duration > 0;
}
function playReplay(above = false) {
  if (replay.active || !canReplay()) return;
  toggleMenu(false);
  facePins();
  alley.swapReplayBall();
  replay.open(camera, renderer.xr.isPresenting, above, clip, splitClip);
  document.body.classList.add("replaying");
}
// Preview a repeatable pocket hit without touching the player's last shot,
// oil pattern, match or career. Simulate on first request only.
let sampleStrike;
const watchStrike = document.getElementById("watch-strike");
watchStrike.addEventListener("click", function () {
  if (phase !== "ready" || replay.active || menuOpen || holder || blink || renderer.xr.isPresenting) return;
  if (!sampleStrike) {
    const demo = BowlingSim.create({ seed: 15, transition: 0 });
    sampleStrike = BowlingReplay.create(BowlingSim.DT);
    demo.onStep = sampleStrike.capture;
    demo.rack(undefined, true);
    const r = Spec.BALL_RADIUS;
    demo.launch({ x: 0.125, y: r, z: Spec.HEAD_PIN_Z + 1.6,
      vx: -0.25, vy: 0, vz: -7.2, wx: -7.2/r, wy: 0, wz: 0.25/r });
    for (let i = 0; i < 50 && demo.phase !== "settled"; i++) demo.step(0.1);
  }
  facePins();
  replay.open(camera, false, false, sampleStrike);
  document.body.classList.add("replaying");
});
// The lesson replays a successful rack in a separate world. Live practice
// never selects a seed or imports poses from this recording.
let sampleSplit, splitSettings;
function watchSplit() {
  if (replay.active || holder || blink || (phase !== "ready" && phase !== "over")) return;
  if (!sampleSplit) {
    const demo = BowlingSim.create({ seed: 1, pattern: "house", transition: 0 });
    demo.setBall(Balls.build(Balls.DEFAULT));
    demo.rack(Coach.drill("7-10", 0));
    sampleSplit = BowlingReplay.create(BowlingSim.DT);
    demo.onStep = sampleSplit.capture;
    demo.launch(Coach.demoRelease(Coach.KICKBACK, "right"));
    for (let i = 0; i < 160 && demo.phase !== "settled"; i++) demo.step(0.1);
  }
  toggleMenu(false);
  facePins();
  replay.open(camera, renderer.xr.isPresenting, true, sampleSplit, true);
  document.body.classList.add("replaying");
}

function practiseSplit() {
  if (openSettings || replay.active || (phase !== "ready" && phase !== "over")) return;
  if (!splitSettings) splitSettings = structuredClone(settings);
  byId("league-open").hidden = true;
  Object.assign(settings, { mode:"spares", drill:"7-10", pattern:"house", transition:0,
    players:1, ballSeat:0, ball:{ ...Balls.DEFAULT } });
  sim.oilLane("house");
  sim.setTransition(0);
  newGame();
  refreshOil();
  savedStrikeBench = Object.fromEntries(fields.map(id => [id, benchValue(id)]));
  setBench(Coach.KICKBACK);
  toggleMenu(false);
}

function finishSplit() {
  if (!splitSettings) return;
  Object.assign(settings, splitSettings);
  splitSettings = null;
  byId("league-open").hidden = false;
  sim.oilLane(settings.pattern);
  sim.setTransition(settings.transition);
  newGame();
  refreshOil();
  toggleMenu(false);
}

function stopReplay() {
  if (replay.active && !replay.sample) alley.swapReplayBall();
  replay.close();
  document.body.classList.remove("replaying");
}
function restoreDeck() { posePins(); poseBall(); }
let ballSpec = Balls.build(settings.ball);
let match = Match.create(settings.players);
const SEATS = [{ name: "Bowler 1", color: "#ffd23d" }, { name: "Bowler 2", color: "#27d6c4" }, { name: "Bowler 3", color: "#ff3d7f" }, { name: "Bowler 4", color: "#a99bff" }];
let session = [];                       // Stats records of every ball this sitting
let practiceFrom = 0;                   // session index where the current practice began
let seatView = [];                      // per seat: what the monitor shows about their last ball
let shownSeat = 0;                      // whose ball the monitor and the pindicator are showing
let rackBefore = new Array(10).fill(true);   // pins standing when the coming ball is thrown
let drillBall = 0;                      // balls thrown in the current spare drill
let flash = null;                       // celebration for the next scoreboard draw
let phase = "ready";
let banner = "";
let holder = null;                      // "left" | "right" while a hand holds the ball
let lastSupport = -10;                  // when the other hand was last on the ball
let lastVRDelivery=null,queuedShot=null;
let shotFoul = false;
let machine = null;                     // pinsetter timeline, see startMachine()
let menuOpen = false;
let timingAfterMenu = false;
let standingBoard = 20;
const tracker = Release.createTracker();
const approach = Approach.create(settings.tempo);
let walkedFrom = null;                  // the rig's position when the walk-up under way (or just finished) began
let blink = null;                       // { t, move }: the view dipping to black while move() shifts the player
const keys = {};                        // keyboard keys currently down, by KeyboardEvent.key
const ballVelocity = [0,0,0];
const tmp = [0, 0, 0], quat = new THREE.Quaternion(), vec = new THREE.Vector3(), vec2 = new THREE.Vector3();   // scratch

let ballLookKey = null;                 // the choice the ball in the alley was last painted for
function paintCover(ball) {
  const key = JSON.stringify(ball.choice);
  if (key===ballLookKey) return false;
  ballLookKey=key;
  const grit=Balls.SURFACES.find(s=>s.id===ball.choice.surface).grit;
  alley.setBallLook(ball.look,{grit,axis:ball.spinAxis,grip:ball.grip});
  return true;
}
function applyBall() {
  cancelQueuedShot();
  ballSpec = Balls.build(settings.ball);
  sim.setBall(ballSpec);
  // Painting the ball is a 1024x512 per-pixel pass and a texture upload (~0.1 s on a desktop):
  // only when the ball actually changes, never on every turn of the pinsetter.
  if (paintCover(ballSpec)) {
    fitBallToHands(ballSpec.grip);
    desktop.ball(ballSpec.look,alley.cover);
  }
  drawStats();
}

function patternName() { return Oil.PATTERNS.find(function (p) { return p.id === settings.pattern; }).name; }

function handOf(seat) { return settings.hands[seat] === "left" ? "left" : "right"; }

// The bowler up holds their own ball: park the last bowler's choice and pick up this one's.
function useSeat(seat) {
  if (seat !== settings.ballSeat) {
    settings.balls[settings.ballSeat] = settings.ball;
    settings.ball = Object.assign({}, settings.balls[seat] || settings.ball);
    settings.ballSeat = seat;
    save();
  }
  applyBall();
}

function drawScore() {
  const next = Match.next(match), view = seatView[shownSeat] || {};
  const who = settings.players > 1 && !next.over ? SEATS[next.seat].name + " up  ·  " : "";
  const where = settings.mode === "practice" ? "Practice: same shot, full rack" : settings.mode === "spares" ? "Spare practice: " + Coach.DRILLS.find(function (d) { return d.id === settings.drill; }).name
    : next.over ? "Final" : who + "Frame " + next.frame + "  ·  Ball " + next.ball;
  const s = { status: (openSettings ? leagueLabel : patternName()) + "  ·  " + where, banner: banner, call: view.call || (session.length ? "" : "Pins set"), deck: view.after || sim.standing(), flash: flash };
  flash = null;
  if (settings.mode === "game") {
    s.lines = match.games.map(function (g, seat) {
      return { name: settings.players > 1 || openSettings || portrait ? SEATS[seat].name : "", portrait: seat === 0 && settings.players === 1 ? portrait : null, color: SEATS[seat].color, frames: Scoring.frames(g), total: Scoring.total(g), up: !next.over && seat === next.seat, current: Scoring.next(g).frame };
    });
  } else {
    const recs = session.slice(practiceFrom), c = Stats.count(recs);
    const results = recs.map(function (d) { return settings.mode === "spares" ? { text: d.spare ? "✓" : String(d.left), good: d.spare } : { text: d.strike ? "X" : String(d.pins), good: d.strike }; });
    const spread = Stats.spread(recs, 10), sd = function (k) { return spread[k] ? "±" + spread[k].sd.toFixed(1) : "—"; };
    s.practice = { results: results, rows: settings.mode === "spares"
      ? [["Made", c.spareChances ? c.spares + " / " + c.spareChances : "—"], ["Single pins", c.singleChances ? c.singles + " / " + c.singleChances : "—"], ["Balls", String(c.balls)]]
      : [["Strikes", c.firstBalls ? c.strikes + " / " + c.firstBalls : "—"], ["Pocket", c.firstBalls ? c.pocket + " / " + c.firstBalls : "—"], ["Arrows", sd("arrows")], ["Breakpoint", sd("breakpoint")], ["Entry", sd("entry")]] };
  }
  panels.score.draw(s);
}

function drawStats() {
  const seat = phase === "ready" || phase === "over" ? Match.next(match).seat : shownSeat, v = seatView[seat] || {}, hand = handOf(seat);
  const up = sim.standing(), count = up.filter(Boolean).length;
  const tip = splitSettings && phase === "ready"
    ? "7-10 hook: release at 22½, cross 13. Clip the inside of the " + (hand === "left" ? "7." : "10.")
    : phase === "ready" && count > 0 && count < 10 ? Coach.spareTip(up, hand, settings.ball.cover) : null;
  panels.stats.draw({ retry:phase==="ready"&&hold.retry, releaseMode, fitted:Number.isFinite(grip[hand]), bowler: SEATS[seat].name, color: SEATS[seat].color, hand: hand, ballName: ballSpec.name, standingBoard: Calls.ownBoard(standingBoard, hand),
    lift:v.lift, reading: v.reading || null, prev: v.prev || null, path: v.path || null, prevPath: v.prevPath || null, lane: sim.lane,
    call: v.call || "", callColor: v.callColor, pocket: v.pocket !== false, leave: v.leave || "", coach: v.coach || null, tip: tip });
  showBowler();
}

const PROFILE = "starlite/league-v1";
const byId = id => document.getElementById(id);
const desktop=desktopControls(THREE,{panels,alley,camera,canvas,venue,
  canInspect:()=>!study.active&&!renderer.xr.isPresenting&&!menuOpen&&!replay.active});
let profile = League.create(), openSettings = null, warning = "", leagueLabel = "";
// A local, optional player picture. Only the cropped thumbnail stays on this device.
const portraitKey = "starlite/portrait";
let portrait = null;
function showPortrait(src) {
  if (!src?.startsWith("data:image/jpeg;base64,")) { portrait = null; return; }
  const img = new Image();
  img.onload = () => { portrait = img; drawScore(); };
  img.src = src;
}
try { showPortrait(localStorage.getItem(portraitKey)); } catch {}
byId("portrait").onchange = async e => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    const bitmap = await createImageBitmap(file);
    const size = Math.min(bitmap.width, bitmap.height);
    const crop = document.createElement("canvas");
    crop.width = crop.height = 256;
    crop.getContext("2d").drawImage(bitmap,(bitmap.width-size)/2,(bitmap.height-size)/2,size,size,0,0,256,256);
    bitmap.close();
    const jpg = crop.toDataURL("image/jpeg",0.88);
    localStorage.setItem(portraitKey,jpg);
    showPortrait(jpg);
  } catch { byId("league-info").textContent = "Could not save the picture on this device."; }
};
byId("clear-portrait").onclick = () => {
  localStorage.removeItem(portraitKey);
  portrait = null; drawScore();
};

const oilSize = sim.lane.units.length;
const leagueSave = Autosave.slot(PROFILE, raw => League.decode(raw, oilSize));
profile = leagueSave.load(profile);
// Controller fit belongs to the headset, independent of league and drill snapshots.
const gripSave = Autosave.slot("starlite/grip", JSON.parse);
const savedFit = gripSave.load({});
const grip = savedFit && typeof savedFit==="object" && !Array.isArray(savedFit) ? savedFit : {};
const mounts={left:Release.mount(grip,"left"),right:Release.mount(grip,"right")};
const modes = [
  {id:"trigger", name:"Index trigger", blurb:"Lift only your index finger by your ankle. Keep squeezing the handle comfortably."},
  {id:"swing", name:"Swing", blurb:"Keep the trigger down through a low forward swing. The ball rolls off automatically. Lift your finger after the roll."},
  {id:"thumb", name:"Thumb lift", blurb:"Hold B (right) or Y (left) to pick up. Lift your thumb just before your ankle. Keep a secure grip and follow through. The fingers finish automatically."},
  {id:"roll", name:"Roll off", blurb:"Hold side grip plus B (right) or Y (left). Lift your thumb first, then ease off the side button. The gap changes spin. Keep hold of the handle."},
  {id:"classic", name:"Classic", blurb:"Either trigger or side grip holds the ball. Release both buttons to roll."},
  {id:"fingers", name:"No thumb", blurb:"Use the index trigger. The thumb starts outside the ball and only the fingers add lift. Keep holding the handle."}
];
// A link can start a one-session trial. Fitting either wrist in that
// session must still save the player's regular choice of release.
if (!modes.some(m => m.id === grip.mode)) grip.mode = "trigger";
const startOptions=new URLSearchParams(location.search||document.documentElement.dataset.preview);
const releaseTrial=startOptions.get("release");
let releaseMode=releaseTrial==="thumb"?"thumb":releaseTrial==="two"?"fingers":grip.mode;
const twoTrial=()=>releaseTrial==="two"&&releaseMode==="fingers";
const vrLabel=()=>twoTrial()?"Enter VR · Two hands":releaseMode==="thumb"?"Enter VR · Thumb lift":"Enter VR";
const twoTips="Hold the throwing trigger first. Cup the ball with the other trigger held. Sweep the guide hand away, then ease off the throwing trigger. Keep both controllers secure.";
function showGrip() {
  byId("release-mode").value = releaseMode;
  byId("release-tip").textContent = twoTrial()?twoTips:modes.find(m => m.id === releaseMode).blurb;
}
function setMode(mode) {
  hold.retry=null;
  grip.mode = releaseMode = mode;
  if(!enterButton.disabled)enterButton.textContent=vrLabel();
  showGrip();
  showSaveStatus(gripSave.write(grip));
  drawStats();
}
function resetGrip() {
  delete grip.right; delete grip.left;
  delete grip.rightFit; delete grip.leftFit;
  mounts.left=mounts.right=null;
  showSaveStatus(gripSave.write(grip));
  drawStats();
}
let armView=new URLSearchParams(location.search).get("arm")||settings.armView;
if(armView!=="anatomy")armView="natural";
byId("arm-view").value=armView;
function setArmView(id){
  armView=settings.armView=byId("arm-view").value=id;
  save();
}
byId("arm-view").onchange=e=>setArmView(e.target.value);
byId("release-mode").onchange = e => setMode(e.target.value);
byId("reset-grip").onclick = resetGrip;
showGrip();
const saves = [leagueSave, careerSave, settingSave, gripSave];
let savedAt = "";
function saveNotice() {
  const issues = saves.map(s => s.status);
  if (issues.includes("conflict")) return "Newer save in another tab. Reload before continuing.";
  if (issues.includes("storage")) return "Storage unavailable. Retrying saves. Export league before closing.";
  if (issues.includes("damaged")) return "Unreadable save. Restore a backup before continuing.";
  if (issues.includes("recovered")) return "Recovered the previous local save.";
  return "";
}
function showSaveStatus(saved) {
  const message = saveNotice(), label = byId("save-state");
  if (saved) savedAt = new Date().toLocaleTimeString([], {hour:"2-digit", minute:"2-digit"});
  label.dataset.warning = String(!!message);
  label.textContent = message || (savedAt ? "Saved on this device · " + savedAt : "");
}
function flushSaves() {
  if (!saves.some(s => s.dirty)) return;
  for (const s of saves) s.flush();
  showSaveStatus(!saves.some(s => s.dirty));
  if (menuOpen) panels.menu.draw(pages());
}
setInterval(flushSaves, 15000);
window.addEventListener("pagehide", flushSaves);
document.addEventListener("visibilitychange", () => { if (document.hidden) flushSaves(); });
showSaveStatus(false);

function updateProfile() {
  SEATS[0].name = profile.name;
  byId("player").value = profile.name;
  byId("league-info").textContent = warning || League.ranks[profile.level] + " · Season " + profile.season + " · $" + profile.cash;
  byId("league-open").textContent = profile.pending ? "Resume league" : "League night";
}
function storeProfile() {
  warning = "";
  const ok = leagueSave.write(profile);
  showSaveStatus(ok);
  updateProfile();
  return ok;
}
updateProfile();
byId("player").onchange = e => {
  profile.name = e.target.value.trim() || "Bowler 1";
  storeProfile(); drawScore(); drawStats();
  if (menuOpen) panels.menu.draw(pages());
};
byId("backup").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(profile)], {type:"application/json"}));
  a.download = "starlite-league.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 30000);
};
byId("restore").onchange = async e => {
  const file = e.target.files[0];
  e.target.value = "";
  if (!file) return;
  try {
    if (file.size > 2000000) throw Error();
    const restored = League.decode(await file.text(), oilSize);
    if (confirm("Replace this league with " + restored.name + ", season " + restored.season + "?")) {
      if (leagueSave.write(restored)) location.reload();
      else {
        // A failed import must not take over the active game on a later retry.
        leagueSave.write(profile);
        showSaveStatus(false);
        byId("league-info").textContent = "Restore failed. Current league kept.";
      }
    }
  } catch { byId("league-info").textContent = "Could not read this league backup."; }
};
byId("close-menu").onclick = () => toggleMenu(false);
byId("league-open").onclick = () => { panels.menu.tab = 5; toggleMenu(true); };
venues.forEach((v,i) => byId("venue").add(new Option(v.name + (i ? " · concept" : ""), i, false, v === venue)));
byId("venue").onchange = e => {
  if ((phase !== "ready" || match.games.some(g => g.rolls.length)) && !confirm("Change centers? Resume from the last saved delivery.")) {
    e.target.value = venues.indexOf(venue); return;
  }
  const trial=twoTrial()||(releaseMode==="thumb"&&releaseTrial==="thumb");
  location.search = "?center=" + e.target.value + (trial?"&release="+releaseTrial:"");
};

// League conditions are temporary. Preserve the free-play bag and multiplayer setup.
function startEvent(drill = false) {
  if (!openSettings) openSettings = structuredClone(settings);
  leagueLabel = drill ? "Clinic" : League.event(profile);
  Object.assign(settings, { mode: drill ? "spares" : "game", drill: profile.drill, players: 1, ballSeat: 0,
    ball: League.build(profile, Balls.DEFAULT), pattern: League.patterns[profile.level], transition: 4, fouls: true });
  sim.oilLane(settings.pattern); sim.setTransition(4);
  newGame();
  const pending = profile.pending;
  if (pending && !drill) {
    for (const r of pending.rolls) Match.roll(match, r.pins, r.foul, r.split);
    rackBefore = pending.pins.slice();
    sim.rack(rackBefore, true);
    sim.lane.units.set(pending.oil);
  }
  refreshOil(); drawScore(); drawStats(); toggleMenu(false);
}
function leaveEvent() {
  Object.assign(settings, openSettings);
  openSettings = null;
  sim.oilLane(settings.pattern); sim.setTransition(settings.transition);
  refreshOil(); newGame(); toggleMenu(false);
}
function leaguePage() {
  const p = profile;
  const inGame = openSettings && settings.mode === "game" && phase !== "over";
  const items = League.shop.map(([name, price, cover], id) => ({
    id, name: name + (p.bag.includes(id) ? "" : " $" + price),
    blurb: Balls.COVERS.find(c => c.id === cover).blurb + (p.bag.includes(id) ? " Select to equip." : " Select to buy and equip for $" + price + ".")
  }));
  const actions = [
    {name: inGame ? "Continue game" : (p.pending ? "Resume game" : "Bowl " + League.event(p)), id: "play"},
    {name: p.drill + "-pin clinic", id: "clinic", blurb: "Practise the corner pin with the coach on the left monitor. Your league game stays saved."}
  ];
  if (openSettings) actions.push({name:"Free play", id:"leave"});
  return { title:"League", note: saveNotice() || warning || "Top two by total pins reach the final. Ties favor you. Win to move up. Select a ball to buy or equip it. House ball is free.",
    rows: [
      { text: League.ranks[p.level] + "   /   Season " + p.season + "   •   " + venue.name + "   •   " + p.wins + " titles   •   $" + p.cash },
      { head:["Standings", "W1", "W2", "W3", "Total"], table: League.standings(p).map(r => [r.name, ...[0,1,2].map(i => r.scores[i] ?? "–"), r.total]) },
      { text: p.last || "Bowl three weeks to qualify. Earn at least $40 per game." },
      { label:"Pro shop", options:items, value:p.ball, pick(i) {
        if (!League.equip(p,i)) { warning = "Earn $" + (League.shop[i][1]-p.cash) + " more to buy this ball."; return; }
        if (openSettings) { settings.ball = League.build(p, Balls.DEFAULT); applyBall(); }
        storeProfile();
      }},
      { label:"Next up", options:actions, pick(id) {
        if (id === "leave") leaveEvent();
        else if (inGame && id === "play") toggleMenu(false);
        else startEvent(id === "clinic");
      }}
    ] };
}

// A separate free-play checkpoint keeps a trip to practice or league from
// replacing the last ten-frame game. Only settled deliveries update it.
function resumeFreePlay() {
  const saved = career.freePlay;
  if (!saved || openSettings || splitSettings || replay.active ||
      (phase !== "ready" && phase !== "over")) return;
  Object.assign(settings, structuredClone(saved.setup));
  sim.oilLane(settings.pattern);
  sim.setTransition(settings.transition);
  newGame();
  match = structuredClone(saved.match);
  rackBefore = saved.pins.slice();
  sim.rack(rackBefore, true);
  sim.lane.units.set(saved.oil);
  shownSeat = Match.next(match).seat;
  useSeat(shownSeat);
  save();
  refreshOil(); drawScore(); drawStats(); toggleMenu(false);
}

function newGame() {
  stopReplay(); clip.reset(); alley.rememberBall(false);
  restoreStrikeBench();
  match = Match.create(settings.players);
  practiceFrom = session.length; drillBall = 0; seatView = []; shownSeat = 0;
  rackBefore = settings.mode === "spares" ? Coach.drill(settings.drill, 0) : new Array(10).fill(true);
  sim.rack(settings.mode === "spares" ? rackBefore : undefined);
  phase = "ready"; machine = null; banner = ""; holder = null; hold.retry=null;
  hold.pending = null;                       // a ball on its way out of the hand belongs to the old game
  alley.setSweep(0, 0);
  alley.showTrace(null);
  useSeat(0);
  drawScore();
}

// ---- menu ------------------------------------------------------------------

function pages() {
  const b = settings.ball;
  function choice(label, list, key, short) {
    return {
      label: label, value: b[key],
      options: list.map(function (o) { return { id: o.id, name: o.name, short: short ? short(o) : o.name, blurb: o.name + (o.blurb ? ": " + o.blurb : "") }; }),
      pick: function (id) { b[key] = id; applyBall(); save(); },
    };
  }
  const first = function (o) { return o.name.replace("Reactive ", "").replace(" symmetric", "").replace(" asymmetric", " asym").replace(/ \(.*/, "").replace(" grit", ""); };
  const built = Balls.build(b);
  const tabs = [
    { title: "Ball",
      note: (settings.players > 1 ? SEATS[settings.ballSeat].name + "'s ball: " : "") + built.name + ".  RG " + built.rg.toFixed(2) + " in, differential " + built.diff.toFixed(3) + " in. Point at an option to read what it does.",
      rows: [
        choice("Weight", Balls.WEIGHTS, "weight", function (o) { return String(o.id); }),
        choice("Cover", Balls.COVERS, "cover", first),
        choice("Surface", Balls.SURFACES, "surface", first),
        choice("Core", Balls.CORES, "core", first),
        choice("Layout", Balls.LAYOUTS, "layout", first),
        choice("Balance", Balls.SIDE_WEIGHTS, "sideWeight", function (o) { return o.id === 0 ? "None" : (o.id > 0 ? "+" : "") + o.id + " oz"; }),
      ] },
    { title: "Lane",
      note: "The lane machine runs when you pick a pattern or strip the lane. With transition on, every ball you throw moves the oil: the track dries out and the back end gets carrydown.",
      rows: [
        { label: "Oil", value: settings.pattern,
          options: Oil.PATTERNS.map(function (p) { return { id: p.id, name: p.name, blurb: p.name + ": " + p.blurb }; }),
          pick: function (id) { settings.pattern = id; sim.oilLane(id); refreshOil(); drawScore(); drawStats(); save(); } },
        { label: "Transition", value: settings.transition,
          options: [{ id: 0, name: "Off", blurb: "The oil never changes." }, { id: 1, name: "One bowler", blurb: "The lane changes as fast as you alone would change it." },
            { id: 4, name: "League night", blurb: "As if four bowlers shared your lane: adjust every few frames." }],
          pick: function (id) { settings.transition = id; sim.setTransition(id); save(); } },
        { label: "Show oil", value: settings.showOil,
          options: [{ id: false, name: "Hidden", blurb: "As in life: you read the oil from what the ball does." }, { id: true, name: "Tinted", blurb: "Tint the lane blue where the oil is, right now." }],
          pick: function (id) { settings.showOil = id; refreshOil(); save(); } },
        { label: "Ball path", value: settings.showTrace,
          options: [{ id: false, name: "Hidden" }, { id: true, name: "Traced", blurb: "Draw each shot on the lane: blue while skidding, orange while hooking, green once rolling." }],
          pick: function (id) { settings.showTrace = id; if (!id) alley.showTrace(null); save(); } },
        { label: "Throwing arm", value: armView,
          options: [{id:"natural",name:"Natural",blurb:"See your bowling glove and forearm."},
            {id:"anatomy",name:"Anatomy",blurb:"Watch the bones, muscles and tendons move as you bowl. Finger and elbow positions are estimated."}],
          pick:setArmView },
        { button: "Strip and re-oil the lane", click: function () { sim.oilLane(settings.pattern); refreshOil(); drawStats(); } },
      ] },
    { title: "Game",
      note: "Two to four bowlers share the lane and its oil, a frame each in turn; pass the headset round, or bowl every line yourself. Each bowler keeps their own ball and hand.",
      rows: [
        { label: "Mode", value: settings.mode,
          options: [{ id: "game", name: "Ten frames", blurb: "A scored game." }, { id: "practice", name: "Same shot", blurb: "A full rack every ball and no score: groove a line and watch how consistent you are." },
            { id: "spares", name: "Spares", blurb: "The leave you pick on the Practice tab, re-racked every ball." }],
          pick: function (id) { settings.mode = id; save(); newGame(); } },
        { label: "Bowlers", value: settings.players,
          options: [1, 2, 3, 4].map(function (n) { return { id: n, name: String(n), blurb: n === 1 ? "Just you." : n + " bowlers take turns, a frame each. Starts a new game." }; }),
          pick: function (id) { settings.players = id; save(); newGame(); } },
        { label: "Hand", value: null,
          options: SEATS.slice(0, settings.players).map(function (seat, i) {
            const h = handOf(i);
            return { id: i, name: (settings.players > 1 ? (i + 1) + ": " : "") + (h === "left" ? "Left-handed" : "Right-handed"),
              blurb: seat.name + " bowls " + h + "-handed (in VR it follows the hand that throws; press to switch). Boards count from your own side, so the pocket is 17½ either way." };
          }),
          pick: function (i) { settings.hands[i] = handOf(i) === "left" ? "right" : "left"; save(); drawStats(); } },
        { label: "Foul line", value: settings.fouls, options: [{ id: true, name: "On", blurb: "A foul is called when you lean well past the foul line as you let go." }, { id: false, name: "Off" }], pick: function (id) { settings.fouls = id; save(); } },
        { label: "Approach", value: settings.approach,
          options: [{ id: "stand", name: "Stand", blurb: "Bowl from where you stand, a step behind the foul line." },
            { id: "walk", name: "Walk up", blurb: "Start back on the approach. Hold the ball still until your hand ticks, then swing: the alley walks you to the line in time with it, and learns your tempo. The thumbstick moves where you start." }],
          pick: function (id) { settings.approach = id; save(); startFrom(id === "walk" ? WALK_Z : STAND_Z); } },
        { label: "Sound", value: settings.sound, options: [{ id: true, name: "On" }, { id: false, name: "Off" }], pick: function (id) { settings.sound = id; audio.setEnabled(id); save(); } },
        { button: "New game", click: function () { newGame(); toggleMenu(false); } },
        ...(career.freePlay ? [{button:"Resume free play", click:resumeFreePlay}] : []),
      ] },
    (function () {
      const spread = Stats.spread(session.slice(practiceFrom), 10), cell = function (k, unit) { return spread[k] ? spread[k].mean.toFixed(1) + unit : "—"; };
      const sd = function (k) { return spread[k] ? "±" + spread[k].sd.toFixed(1) : "—"; };
      const drills = Coach.DRILLS.map(function (d) { return { id: d.id, name: d.name, blurb: d.name + ": " + d.sets.map(function (p) { return p.join("-"); }).join(", then ") + ". Coach shows the line before every ball." }; });
      return { title: "Practice",
        note: settings.drill === "7-10" ? "Kickback drill sets the standard 15 lb hybrid and fresh house oil with wear off. Try the inside edge of your near corner pin. In VR your swing controls the release." : "Spares: the pins you pick are set every ball, and the monitor shows a straight line to them. Same shot: a full rack every ball; the table shows how much your last ten shots varied.",
        rows: [
          ...[0, 7, 14].map(start => ({
            label: start ? "" : "Leave", value: settings.drill, options: drills.slice(start, start + 7),
            pick(id) { settings.drill = id; save(); if (settings.mode === "spares") newGame(); }
          })),
          { button: "Practise spares", click: function () { settings.mode = "spares"; save(); newGame(); toggleMenu(false); } },
          { button: "Same shot again", click: function () { settings.mode = "practice"; save(); newGame(); toggleMenu(false); } },
          ...(settings.drill === "7-10" ? [
            { button:"7-10 kickback drill", click: practiseSplit },
            { button:"Watch 7-10", click: watchSplit }
          ] : [{ compact: true, head: ["Last " + spread.shots + " full-rack balls", "average", "spread"],
            table: [["Laydown board", cell("laydown", ""), sd("laydown")], ["Board at the arrows", cell("arrows", ""), sd("arrows")], ["Breakpoint board", cell("breakpoint", ""), sd("breakpoint")],
              ["Entry board (pocket 17½)", cell("entry", ""), sd("entry")], ["Speed", cell("mph", " mph"), sd("mph")]] }]),
        ] };
    })(),
    (function () {
      const mine = Stats.summary(Stats.count(session)), all = Stats.summary(career.counters), games = Stats.careerSummary(career);
      return { title: "Stats",
        note: "This sitting, and every ball you have bowled on this headset. Pocket: within a board and a half of 17½. Carry: strikes per pocket hit.",
        rows: [{ head: ["", "Today", "All time"], table: mine.map(function (r, i) { return [r[0], r[1], all[i][1]]; })
          .concat(games.map(function (r) { return [r[0] === "Games" ? "Games bowled" : r[0], "", r[1]]; })) }] };
    })(),
    leaguePage(),
    { title: "Replay",
      rows: [...(canReplay() ? [
        { button: "Pin deck", click: function () { playReplay(false); } },
        { button: "Overhead", click: function () { playReplay(true); } },
        { text: "Watch the last delivery at quarter speed. B / Y switches views. A / X exits." },
      ] : [{ text: "Finish a delivery and wait for the pins to reset to watch the last shot." }]),
        { button: "Watch 7-10", click: watchSplit }] },
    { title: "Help",
      rows: [
        {label:"Release", value:releaseMode, options:modes, pick:setMode},
        {text:modes.find(m => m.id === releaseMode).blurb + "\n" +
          (releaseMode === "thumb" ? "1   Wear the strap. Keep the handle secure. No trigger or squeeze timing needed.\n" :
          releaseMode === "roll" ? "1   Wear the strap. A light tick marks thumb lift. Opening both at once cancels.\n" :
          "1   Wear the strap. Hold the handle securely. Take the ball with the index trigger.\n") +
          "2   Relax your arm by your thigh. Hold still and tap B or Y on the free hand. Feel the pulse. The gold rod should run across the lane.\n" +
          "3   For two hands, grip with the throwing hand first. Cup with the other trigger held. Sweep the guide hand away before release.\n" +
          "Wrist fit    Left " + (Number.isFinite(grip.left) ? "set" : "default") + "    ·    Right " + (Number.isFinite(grip.right) ? "set" : "default")},
        {button:"Reset both wrists", click:resetGrip}
      ], note:"Thumbstick moves you. Click to face the pins. A / X closes the menu. B / Y changes the replay camera. Outside Roll off it also shows oil when empty-handed." },
  ];
  if (openSettings) {
    for (const i of [0,1,3]) tabs[i].rows = [{text:"League equipment and practice are on the League tab. Choose Free play there to customize the lane and ball."}, {button:"Back to league",click:()=>{panels.menu.tab=5;}}];
    tabs[2].rows = [tabs[2].rows[2], tabs[2].rows[4], tabs[2].rows[5]];
  }
  if (splitSettings) {
    const lesson = { title:"7-10", rows:[
      {text:"Aim from board 22½ through 13 at the arrows, counting from your throwing side. Clip the inside of the corner pin. It needs to rebound across the pit."},
      {button:"Keep bowling", click:()=>toggleMenu(false)},
      {button:"Watch 7-10", click:watchSplit},
      {button:"Finish drill", click:finishSplit}
    ], note:"Each rack varies. The sample shows a successful delivery. Finish drill restores your free-play equipment and lane settings." };
    return [lesson, tabs[6], tabs[4], tabs[7]];
  }
  if (saveNotice()) tabs[2].note = saveNotice();
  return tabs;
}

function toggleMenu(open) {
  desktop.close();
  if (replay.active) { stopReplay(); return; }
  menuOpen = open === undefined ? !menuOpen : open;
  if (menuOpen && (phase === "rolling" || phase === "machine")) menuOpen = false;
  menuMesh.visible = menuOpen;
  document.body.classList.toggle("menu-open", menuOpen);
  if (!menuOpen && timingAfterMenu) {
    timingAfterMenu = false;
    desktop.setup();
  }
  if (menuOpen && splitSettings) panels.menu.tab = 0;
  else if (menuOpen && openSettings) panels.menu.tab = 5;
  if (menuOpen) {cancelQueuedShot();facePins();}
  if (!menuOpen) { hands.left.laser.visible = hands.right.laser.visible = false; return; }
  holder = null; hold.pending = null;
  camera.getWorldPosition(vec);
  menuMesh.position.set(vec.x, Math.max(1.0, vec.y - 0.12), vec.z - 1.45);
  panels.menu.point(null);
  panels.menu.draw(pages());
}

function refreshOil() { alley.showOil(settings.showOil ? sim.lane : null); }

// Where a ray meets the menu, as panel coordinates; null if it misses.
function menuHit(from, dir) {
  if (dir[2] >= -1e-4) return null;
  const t = (menuMesh.position.z - from[2]) / dir[2];
  if (t < 0) return null;
  const u = (from[0] + dir[0] * t - menuMesh.position.x) / MENU_W + 0.5, v = (from[1] + dir[1] * t - menuMesh.position.y) / MENU_H + 0.5;
  return u < 0 || u > 1 || v < 0 || v > 1 ? null : { u: u, v: v, t: t };
}

function pressMenu() {
  if (!panels.menu.press()) return;
  if (menuOpen) panels.menu.draw(pages());
}

// ---- input -----------------------------------------------------------------

// Poses come in the play space; the rig (moved by the thumbstick, turned by a recentre) puts
// the play space on the approach, so everything read here is carried through its transform.
function readHands(frame, t) {
  // A controller that is not reported this frame (asleep, put down for hand tracking, no session
  // at all) has nothing pressed or deflected: its last values must not keep the stick sliding the
  // player. Only the hand holding the ball keeps its grip, so that losing it is a ball put back
  // after LOST seconds (updateHold), not a release.
  for (const side in hands) {
    const h = hands[side];
    // A missing pose or a stalled frame breaks the position difference.
    // The first recovered pose establishes a baseline for the next frame.
    h.hasVelocity = h.tracked && t - h.seen <= MAX_FRAME_DT;
    h.tracked = false;
    h.stickX = h.stickY = 0;
    h.stickClick = h.menuButton = h.oilButton = false;
    if (side !== holder) h.trigger = h.squeeze = h.hold = 0;
  }
  const session = renderer.xr.getSession();
  if (!session || !frame) return;
  const ref = renderer.xr.getReferenceSpace();
  rig.updateMatrixWorld();
  for (const source of session.inputSources) {
    const h = hands[source.handedness];
    if (!h || !source.gripSpace || !source.gamepad) continue;
    // Buttons are read with or without a pose: a controller out of the cameras' view still says
    // whether its trigger is held.
    const gp = source.gamepad;
    h.gamepad = gp;
    h.trigger = gp.buttons[0] ? gp.buttons[0].value : 0;
    h.squeeze = gp.buttons[1] ? gp.buttons[1].value : 0;
    h.stickX = gp.axes.length > 3 ? gp.axes[2] : 0; h.stickY = gp.axes.length > 3 ? gp.axes[3] : 0;
    h.stickClick = !!(gp.buttons[3] && gp.buttons[3].pressed);
    h.menuButton = !!(gp.buttons[4] && gp.buttons[4].pressed);
    h.oilButton = !!(gp.buttons[5] && gp.buttons[5].pressed);
    h.hold = releaseMode === "thumb" ? Number(h.oilButton) : releaseMode === "roll" ? h.squeeze :
      releaseMode === "classic" ? Math.max(h.trigger, h.squeeze) : h.trigger;
    const pose = frame.getPose(source.gripSpace, ref);
    if (!pose) continue;
    const p = pose.transform.position, o = pose.transform.orientation;
    h.tracked = true; h.seen = t;
    vec.set(p.x, p.y, p.z).applyMatrix4(rig.matrixWorld);
    h.pos[0] = vec.x; h.pos[1] = vec.y; h.pos[2] = vec.z;
    quat.set(o.x, o.y, o.z, o.w).premultiply(rig.quaternion);
    h.quat[0] = quat.x; h.quat[1] = quat.y; h.quat[2] = quat.z; h.quat[3] = quat.w;
    if (mounts[source.handedness]) Release.adjustGrip(h.quat, mounts[source.handedness], h.quat);
    h.motion.emulated = !!pose.emulatedPosition;
    h.motion.linearVelocity = pose.linearVelocity ? toWorld(pose.linearVelocity, h.motion.linearVelocity) : null;
    h.motion.angularVelocity = pose.angularVelocity ? toWorld(pose.angularVelocity, h.motion.angularVelocity) : null;
    const ray = source.targetRaySpace && frame.getPose(source.targetRaySpace, ref);
    if (ray) {
      const rp = ray.transform.position, ro = ray.transform.orientation;
      vec.set(rp.x, rp.y, rp.z).applyMatrix4(rig.matrixWorld);
      h.rayFrom[0] = vec.x; h.rayFrom[1] = vec.y; h.rayFrom[2] = vec.z;
      vec.set(0, 0, -1).applyQuaternion(quat.set(ro.x, ro.y, ro.z, ro.w).premultiply(rig.quaternion));
      h.rayDir[0] = vec.x; h.rayDir[1] = vec.y; h.rayDir[2] = vec.z;
    }
  }
}

// A play-space direction (DOMPointReadOnly) turned into the world, into out (or a new array).
function toWorld(d, out) {
  vec2.set(d.x, d.y, d.z).applyQuaternion(rig.quaternion);
  out = out || [0, 0, 0];
  out[0] = vec2.x; out[1] = vec2.y; out[2] = vec2.z;
  return out;
}

// One haptic pulse (strength 0..1, ms). The Quest Browser exposes GamepadHapticActuator.pulse on
// hapticActuators[0]; other browsers the Gamepad's vibrationActuator. Callers pulse on events and
// at most ~10 times a second, never every frame.
function buzz(h, strength, ms) {
  const gp = h.gamepad;
  if (!gp || strength <= 0) return;
  try {
    if (gp.hapticActuators && gp.hapticActuators[0]) gp.hapticActuators[0].pulse(Math.min(1, strength), ms);
    else if (gp.vibrationActuator) gp.vibrationActuator.playEffect("dual-rumble", { duration: ms, strongMagnitude: Math.min(1, strength), weakMagnitude: Math.min(1, strength) });
  } catch (e) { /* no haptics on this device */ }
}

// Thumbstick on the free hand slides the player across the boards and along the approach; the
// limits hold only against the stick (real steps may take you anywhere). Clicking it turns and
// moves the alley so you face the pins from where you stand: for a small room, or after drifting.
function movePlayer(dt) {
  let sx = 0, sy = 0;
  for (const side of ["left", "right"]) {
    const h = hands[side];
    if (side === holder) continue;                        // the hand with the ball is busy
    if (Math.abs(h.stickX) > 0.2) sx += h.stickX;
    if (Math.abs(h.stickY) > 0.2) sy += h.stickY;
    if (h.stickClick && !h.wasStick && !holder) recentre();   // never under a swing: the lane must not turn with the ball in hand
  }
  sx += (keys.ArrowRight ? 1 : 0) - (keys.ArrowLeft ? 1 : 0);
  sy += (keys.ArrowDown ? 1 : 0) - (keys.ArrowUp ? 1 : 0);
  if (!sx && !sy) return;
  camera.getWorldPosition(vec);
  const dx = sx * 0.45 * dt, dz = sy * 0.6 * dt;
  const x = dx > 0 ? Math.min(vec.x + dx, Math.max(vec.x, 1.2)) : Math.max(vec.x + dx, Math.min(vec.x, -1.2));
  const z = dz > 0 ? Math.min(vec.z + dz, Math.max(vec.z, 4.4)) : Math.max(vec.z + dz, Math.min(vec.z, 0.15));
  rig.position.x += x - vec.x; rig.position.z += z - vec.z;
}

// ---- the walk-up (approach.js decides when and how fast; this moves the player and brings them back) ----

const WALK_STOP_Z = 0.35;      // m behind the foul line the head stops: over a sliding foot just short of it
const BLINK_OUT = 0.1, BLINK_IN = 0.2;    // s the view takes to go dark and to come back

// Put the player's head z metres behind the foul line, where they are across the boards.
function startFrom(z) {
  camera.getWorldPosition(vec);
  rig.position.z += z - vec.z;
  walkedFrom = null;
}

function walkUp(t, dt) {
  const h = holder ? hands[holder] : null, was = approach.phase, strides = approach.strides;
  camera.getWorldPosition(vec);
  // Standing, there is nowhere to walk to; Approach still follows the ball, so switching over needs no reset.
  const move = Approach.step(approach, t, dt, { held: !!holder, hand: h && h.tracked && h.hasVelocity ? h.swing : null, toLine: settings.approach === "walk" ? vec.z - WALK_STOP_Z : 0 });
  if (move > 0) {
    if (!walkedFrom) walkedFrom = rig.position.clone();
    rig.position.z -= move;
  }
  if (approach.phase === "set" && was !== "set" && settings.approach === "walk") buzz(h, 0.3, 25);      // set: the next move goes
  if (approach.phase === "walking" && approach.strides !== strides) audio.impact("step", Math.max(0.5, approach.speed), [vec.x, 0, vec.z - 0.2]);
  // Back to where the walk began, for the next ball or after putting this one down.
  if (walkedFrom && !holder && approach.phase === "idle" && phase === "ready" && !blink) {
    const home = walkedFrom;
    blink = { t: 0, move: function () { rig.position.copy(home); walkedFrom = null; } };
  }
}

// A jump of the whole world is only comfortable in the dark: the view dips to black around it.
function runBlink(dt) {
  if (!blink) return;
  const before = blink.t;
  blink.t += dt;
  if (before < BLINK_OUT && blink.t >= BLINK_OUT) blink.move();
  shade.material.opacity = blink.t < BLINK_OUT ? blink.t / BLINK_OUT : Math.max(0, 1 - (blink.t - BLINK_OUT) / BLINK_IN);
  shade.visible = blink.t < BLINK_OUT + BLINK_IN;
  if (!shade.visible) blink = null;
  camera.getWorldPosition(vec);
  shade.position.copy(vec);
}

// Turn the rig about the head so the head faces straight down the lane, without moving it.
function recentre() {
  if (!renderer.xr.isPresenting) return;
  camera.getWorldPosition(vec);
  vec2.set(0, 0, -1).applyQuaternion(camera.quaternion);      // facing in the play space
  rig.rotation.set(0, -Math.atan2(-vec2.x, -vec2.z), 0);
  rig.updateMatrixWorld();
  vec2.copy(camera.position).applyQuaternion(rig.quaternion);
  rig.position.set(vec.x - vec2.x, 0, vec.z - vec2.z);
  for (const side of ["left", "right"]) buzz(hands[side], 0.3, 30);
}

// ---- holding and letting go --------------------------------------------------

const LOST = 2;                // s without a pose before the ball is put back
// Squeeze (trigger or grip, 0..1) that takes the ball, and below which it has been let go. An opening
// hand is through Release.LET_GO a few hundredths of a second before it reads fully open, and in that time
// the ball would ride on up the far side of the arc.
const TAKE = 0.6;

function fitWrist(t) {
  const h = hands[holder];
  if (!h.tracked || h.motion.emulated || !h.hasVelocity || h.speed > 0.22 ||
      hold.pending || h.hold < TAKE || t - hold.since < 0.25) return;
  const fit = Release.fitMount(tracker,t,holder,mounts[holder]);
  if (!fit) return;
  grip[holder] = fit.yaw;
  mounts[holder] = grip[holder+"Fit"] = fit.rotation;
  Release.adjustGrip(h.quat,fit.delta,h.quat);
  Release.reset(tracker);
  hold.since = t;
  buzz(h, 0.8, 150);
  showSaveStatus(gripSave.write(grip));
  drawStats();
}

function retryGrip(message) {
  holder=null; hold.pending=null;
  hold.retry=message;
  drawStats();
}

function updateHold(t) {
  const thumbOnly=releaseMode==="thumb";
  const visible=renderer.xr.getSession()?.visibilityState==="visible";
  if (!holder) {
    for (const side of ["right", "left"]) {
      const h = hands[side];
      const take = thumbOnly ? !h.wasOil && visible && !h.motion.emulated :
        releaseMode === "roll" ? h.oilButton && !h.wasChord && !h.motion.emulated : !h.wasHold;
      if (h.tracked && h.hold > TAKE && take) {
        if(hold.retry){hold.retry=null;drawStats();}
        hold.finish=null;
        hold.stage = "thumb"; hold.thumbAt = null; hold.opening={angle:0,pose:0};
        hands.left.glove.resetGuide(); hands.right.glove.resetGuide();
        holder = side; lastSupport = -10; hold.pending = null; hold.since = t;
        Release.reset(tracker);
        buzz(h, 0.6, 60);
        audio.unlock();
        break;
      }
    }
    if (!holder) return;
  }
  const h = hands[holder], other = hands[holder === "left" ? "right" : "left"];
  // Through a tracking dropout the ball stays in the hand, where it was last seen.
  if (h.tracked) {
    // The swing is read from the arm alone; the walk adds momentum, while the stick only sets position.
    Release.track(tracker, t, h.arm, h.quat, holder, h.motion);
    Release.ballCenter(h.pos, h.quat, holder, tmp);
    if (other.tracked && (other.trigger > 0.5 || other.squeeze > 0.5) &&
        Math.hypot(other.pos[0] - tmp[0], other.pos[1] - tmp[1], other.pos[2] - tmp[2]) < 0.27) lastSupport = t;
  } else if (t - h.seen > LOST) { holder = null; return; }
  const rollingOff = releaseMode === "roll";
  if(thumbOnly && (hold.finish || !h.oilButton)){
    if(!visible||!h.tracked||h.motion.emulated||h.oilButton)
      return retryGrip(h.oilButton?"Keep your thumb up through the roll.":"Tracking lost. Try a shorter swing.");
    if(!hold.finish && (!h.wasOil||t-hold.since<.2))
      return retryGrip("Hold B or Y into the forward swing.");
    const first=!hold.finish;
    hold.finish=Release.thumbLift(tracker,t,hold.finish,ballSpec.radius);
    if(!hold.finish)return retryGrip("Lift your thumb as you swing forward.");
    if(first){
      hold.thumbAt=hold.finish.start;
      hold.stage="fingers";
      buzz(h,.32,14);
    }
  }
  if (rollingOff && !hold.pending) {
    const stage = Release.rollOff(hold.stage, h.oilButton, h.squeeze,
      h.tracked && !h.motion.emulated && visible);
    if (stage === "cancel") return retryGrip(!h.tracked||h.motion.emulated||!visible
      ? "Tracking lost. Try a shorter swing." : "Lift B or Y before easing the side grip.");
    if (stage === "fingers" && hold.stage === "thumb") {
      hold.thumbAt = Release.crossing(h.lastControlAt, t, 1, 0);
      buzz(h, 0.32, 17);
    }
    if (stage === "thumb") hold.thumbAt = null;
    hold.stage = stage;
  }
  if (h.tracked && !hold.pending) {
    const automatic=releaseMode==="swing";
    const approachLow=automatic && h.swing[2]<-1.45 && t-hold.since>.2 ?
      Math.min(1,Math.max(0,1-h.swing[1]/(h.swing[2]*.45))) : 0;
    const noThumb=releaseMode==="fingers" || !rollingOff&&!thumbOnly&&t-lastSupport<.25;
    // Squeeze easing alone cannot unseat the thumb in the staged mode.
    hold.opening=hold.finish ? FingerLift.thumbOpening(hold.finish,t) :
      (rollingOff||thumbOnly) && hold.stage==="thumb" && !noThumb
      ? {angle:0,pose:0}
      : FingerLift.opening(h.speed,automatic?1:h.hold,
        hold.thumbAt==null?null:t-hold.thumbAt,approachLow,noThumb);
    // Keep the per-frame pivot and walk offset with the existing samples.
    // This is in-memory data for inspecting the last accepted VR swing.
    const sample=tracker.samples.at(-1);
    sample.angle=hold.opening.angle;
    sample.rigX=rig.position.x;sample.rigZ=rig.position.z;
  }
  // The weight of the ball pulling through the swing: pulses ~10 a second, stronger the faster
  // the swing and the heavier the ball; nothing while the hand is still.
  if ((!(rollingOff||thumbOnly) || hold.stage === "thumb") && h.tracked && t >= hold.buzzAt && h.speed > 1) {
    buzz(h, 0.05 + 0.35 * Math.min(1, h.speed / 8) * ballSpec.mass / 7.26, 90);
    hold.buzzAt = t + 0.1;
  }

  if (!hold.pending) {
    if(thumbOnly){
      if(!hold.finish||t<hold.finish.end)return;
      if(!Release.ready(tracker,t,hold.finish.end))
        return retryGrip("Tracking lost. Try a shorter swing.");
    } else if (rollingOff) {
      if (hold.stage !== "launch") return;
      if (!Release.ready(tracker, t)) { holder = null; return; }
    } else if (releaseMode === "swing") {
      if (h.hold < Release.LET_GO) { holder = null; return; }
      if (!h.tracked || t - hold.since < 0.2 || !Release.ready(tracker, t) ||
          !Release.swingBottom(tracker)) return;
      camera.getWorldPosition(vec);
      if (h.pos[1] > vec.y - 0.35) return;
    } else if (h.hold >= Release.LET_GO) return;
    camera.getWorldPosition(vec);
    const opened = thumbOnly ? hold.finish.end : releaseMode === "swing" || !h.hasVelocity ? t :
      Release.crossing(h.lastControlAt, t, h.lastControl, h.hold);
    const thumbLead = rollingOff && hold.thumbAt != null ? Math.max(0,opened-hold.thumbAt) : null;
    hold.pending = { t:opened, thumbLead, twoHanded: t - lastSupport < 0.25, foul: settings.fouls && vec.z < -0.45,
      x: rig.position.x, z: rig.position.z, walkSpeed: approach.speed };
  }
  // A brief gap can recover. Never launch from an old backswing or from
  // the follow-through after a long dropout, even if tracking just returned.
  if (t - hold.pending.t > Release.WAIT) { holder = null; hold.pending = null; return; }
  if (!Release.ready(tracker, t, hold.pending.t)) return;
  const pending = hold.pending, released = holder;
  holder = null; hold.pending = null;
  // Too slow, swung backwards, or a quick squeeze and let go: put down, not delivered.
  const r = Release.compute(tracker, {
    hand:released, opened:pending.t, twoHanded:pending.twoHanded, thumbLead:pending.thumbLead,
    mass:ballSpec.mass, radius:ballSpec.radius, ball:ballSpec, inHand:inHand[released].toArray(),
    autoLead:hold.finish?.duration,angle:hold.opening.angle,
    noThumb:releaseMode==="fingers"||pending.twoHanded&&!rollingOff&&!thumbOnly
  });
  if (Math.hypot(r.vx, r.vz) < 1.2 || r.vz > 0 || pending.t - hold.since < 0.2) {
    if(thumbOnly)retryGrip("Keep swinging toward the pins as you lift.");
    return;
  }
  // The rig moved toward the line between the interpolated release and
  // this sample. Include its velocity only during the free part of the step.
  const freeTime = Math.max(0,t-r.sampledAt);
  r.x += pending.x; r.z += pending.z + (pending.t === t ? 0 : pending.walkSpeed * freeTime);
  r.vz -= pending.walkSpeed;
  r.angle=hold.opening.angle;
  lastVRDelivery={hand:released,ball:ballSpec,release:r,setup:sim.deliverySetup(),
    path:Release.heldPath(tracker,r,released,ballSpec.radius)};
  Approach.delivered(approach, pending.t);
  if (approach.tempo !== settings.tempo) { settings.tempo = approach.tempo; save(); }
  buzz(hands[released], 0.8, 40);
  hands[released].separated=r.sampledAt;
  hands[released].exitPivot=r.angle;
  const hand=hands[released];
  hand.exitRoll=hand.glove.roll.exit(r.handPose,r.angle,
    releaseMode==="fingers"&&!pending.twoHanded?0:Math.max(0,-hand.swing[2]),pending.twoHanded);
  hold.thrower = released;
  // The bowler up is whichever hand they just threw with: boards, pocket and coaching follow it.
  const seat = Match.next(match).seat;
  if (handOf(seat) !== released) { settings.hands[seat] = released; save(); }
  throwBall(r, pending.foul);
  return freeTime;
}

// A distant thump in the hand that threw, when its ball reaches the pins.
function feelPins() {
  const atPins = phase === "rolling" && sim.phase === "pinfall";
  if (atPins && !hold.ballAtPins && hold.thrower) buzz(hands[hold.thrower], 0.25, 70);
  hold.ballAtPins = atPins;
}

function throwBall(r, foul) {
  cancelQueuedShot();
  // Whatever brought the ball here (a hand, the bench, the console), it is no longer in a hand.
  holder = null; hold.pending = null; hold.retry=null;
  facePins();
  shotFoul = foul;
  stopReplay(); clip.reset(); alley.rememberBall(true);
  splitClip = Coach.isSevenTen(rackBefore);
  sim.launch(r);
  sim.shot.lift = r.lift || null;
  phase = "rolling";
  banner = foul ? "FOUL" : "";
  if (foul) audio.foul();
  alley.showTrace(null);
  drawScore();
}

// ---- after the ball: score, then the pinsetter ----------------------------------

function ramp(t, from, to) { return Math.max(0, Math.min(1, (t - from) / (to - from))); }

function settle() {
  const shot = sim.shot, seat = Match.next(match).seat, hand = handOf(seat);
  // The physical pins still drive the sweep. The score, coach and deck
  // display use the credited result, including respotted pins on a foul.
  const before = rackBefore, after = shotFoul ? before : sim.standing();
  const full = before.every(Boolean) && (settings.mode !== "game" || Scoring.canStrike(match.games[seat]));
  const reading = Calls.read(shot, hand), left = Calls.leave(after);
  const record = Stats.delivery({ seat: seat, mode: settings.mode, before: before, after: after, foul: shotFoul, reading: reading, fullRack: full });
  session.push(record);
  career.counters = Stats.add(career.counters, Stats.count([record]));

  // What the monitor says about this ball, kept per bowler so each sees their own when they are up.
  const was = seatView[seat] || {}, history = was.history || [];
  const call = shotFoul ? { name: "Foul" } : full ? Calls.hit(reading, left.count === 0) : { name: left.count === 0 ? (Calls.isSplit(before) ? "Split converted" : "Spare") : "Missed spare" };
  seatView[seat] = {
    lift:shot.lift, reading: reading, path: shot.path, pocket: full, prev: was.reading || null, prevPath: was.path || null, after: after,
    call: call.name, callColor: !shotFoul && (left.count === 0 || call.id === "pocket") ? "#27d6c4" : "#ffd23d",
    leave: shotFoul ? "" : left.count === 0 ? (full ? "All ten down" : "") : left.name + (record.split && !/split/i.test(left.name) ? " (split)" : ""),
    advice: Coach.advise({ reading: reading, fullRack: full, before: before, after: after, foul: shotFoul, history: history, cover: settings.ball.cover }),
    history: full && !shotFoul ? history.concat([reading]).slice(-20) : history,
  };
  seatView[seat].coach = seatView[seat].advice.say; seatView[seat].move = seatView[seat].advice.move;
  shownSeat = seat;

  let fullRackNext = true, spotted = null;
  if (settings.mode !== "game") {
    banner = shotFoul ? "FOUL" : full ? (left.count === 0 ? "STRIKE!" : shot.gutter && shot.pinsDown === 0 ? "GUTTER" : shot.pinsDown + " down") : left.count === 0 ? "SPARE" : "MISSED";
    if (settings.mode === "spares") spotted = Coach.drill(settings.drill, ++drillBall);
    flash = left.count === 0 && !shotFoul ? (full ? "strike" : "spare") : null;
  } else {
    const res = Match.roll(match, shot.pinsDown, shotFoul, record.split), after2 = Match.next(match);
    const mark = res.mark;
    banner = mark === "X" ? "STRIKE!" : mark === "/" ? "SPARE" : mark === "F" ? "FOUL" : mark === "-" ? (shot.gutter ? "GUTTER" : "MISS") : record.split ? left.name.replace(/ \(.*/, "").toUpperCase() : mark + " down";
    flash = mark === "X" ? "strike" : mark === "/" ? "spare" : record.split ? "split" : null;
    if (after2.over) {
      const winners = Match.leaders(match), score = Scoring.total(match.games[winners[0]]);
      banner = settings.players > 1 ? (winners.length > 1
        ? "TIE · " + winners.map(function (s) { return String(s + 1); }).join(" / ") + " · " + score
        : SEATS[winners[0]].name.toUpperCase() + " WINS · " + score) : "GAME OVER  ·  " + score;
      const date = new Date().toISOString().slice(0, 10);
      match.games.forEach(function (g) { Stats.addGame(career, { score: Scoring.total(g), pattern: settings.pattern, date: date }); });
    }
    fullRackNext = after2.fullRack || after2.over;
    if (openSettings) {
      if (!full && left.count && !shotFoul) {
        if (after[9]) profile.drill = "10";
        else if (after[6]) profile.drill = "7";
      }
      if (after2.over) {
        const score = Scoring.total(match.games[0]);
        const prize = League.finish(profile, score);
        banner = score + " pins · +$" + prize;
      } else {
        profile.pending = { rolls: match.games[0].rolls.slice(), pins: fullRackNext ? Array(10).fill(true) : after.slice(), oil: Array.from(sim.lane.units) };
      }
      storeProfile();
    } else {
      const {players, hands, balls, ballSeat, ball, pattern, transition, fouls} = settings;
      career.freePlay = after2.over ? null : {
        match: structuredClone(match),
        pins: fullRackNext ? Array(10).fill(true) : after.slice(),
        oil: Array.from(sim.lane.units),
        setup: structuredClone({mode:"game", players, hands, balls, ballSeat, ball, pattern, transition, fouls})
      };
    }
    if (mark === "X") audio.chime([523, 659, 784, 1047]); else if (mark === "/") audio.chime([523, 784]);
  }
  saveCareer();
  drawScore(); drawStats(); refreshOil();
  startMachine(fullRackNext, spotted);
  if (settings.mode === "game") useSeat(Match.next(match).seat);
}

// The pinsetter cycle. Physics is idle while it runs; pins are posed from this timeline.
//   keep:  sweep drops, standing pins are lifted, deadwood is swept, pins are set back down
//   rack:  sweep drops and clears the deck, ten new pins come down (or only the `spotted` ones: a spare drill)
function startMachine(fullRack, spotted) {
  if (fullRack) restoreStrikeBench();
  const standing = sim.standing();
  const old = sim.pins.map(function (p, i) {
    if (!p.enabled) return null;
    sim.pinBase(i, tmp);
    return { base: [tmp[0], tmp[1], tmp[2]], quat: [p.qx, p.qy, p.qz, p.qw], kept: !fullRack && standing[i], gone: false };
  });
  machine = { t: 0, fullRack: fullRack, spotted: spotted || null, old: old, racked: false, length: fullRack ? 3.1 : 3.6 };
  rackBefore = !fullRack ? standing : spotted || new Array(10).fill(true);
  if (!fullRack) {
    sim.clearDeadwood();
    // Survivors are re-spotted upright exactly where they stood.
    old.forEach(function (o, i) { if (o && o.kept) { sim.pinBase(i, tmp); o.base = [tmp[0], 0, tmp[2]]; const p = sim.pins[i]; o.quat = [p.qx, p.qy, p.qz, p.qw]; } });
  }
  phase = "machine";
  audio.machine(machine.length);
  audio.ballReturn(machine.length);
}

function runMachine(dt) {
  const m = machine;
  m.t += dt;
  const t = m.t;
  let drop, back, lift = 0, lower = 0;
  if (m.fullRack) {
    drop = ramp(t, 0, 0.5) - ramp(t, 2.7, 3.1); back = ramp(t, 0.5, 1.3) - ramp(t, 1.3, 2.0); lower = ramp(t, 2.0, 2.7);
    if (t >= 1.3 && !m.racked) { m.racked = true; sim.rack(m.spotted || undefined); }
  } else {
    drop = ramp(t, 0, 0.5) - ramp(t, 3.2, 3.6); lift = ramp(t, 0.5, 1.1) - ramp(t, 2.6, 3.2); back = ramp(t, 1.1, 1.9) - ramp(t, 1.9, 2.6);
  }
  const barZ = alley.setSweep(drop, back);
  for (let i = 0; i < 10; i++) {
    const o = m.old[i];
    if (m.fullRack && m.racked && t >= 2.0) {              // the new rack coming down
      if (m.spotted && !m.spotted[i]) { alley.setPin(i, null); continue; }
      const p = sim.pins[i];                                // set where the physics has it (a little off its spot)
      sim.pinBase(i, tmp); tmp[1] = 0.8 * (1 - lower);
      alley.setPin(i, tmp, quat.set(p.qx, p.qy, p.qz, p.qw));
      continue;
    }
    if (!o || o.gone) { alley.setPin(i, null); continue; }
    if (o.kept) {
      tmp[0] = o.base[0]; tmp[1] = lift * 0.5; tmp[2] = o.base[2];
    } else {
      if (drop >= 1 && o.base[2] > barZ - 0.06) o.base[2] = barZ - 0.06;      // pushed ahead of the bar
      if (o.base[2] < Spec.DECK_END_Z) o.base[1] -= 2.5 * dt;                  // over the edge, into the pit
      if (o.base[1] < -0.5 || (back > 0.98 && o.base[2] < Spec.DECK_END_Z + 0.1)) { o.gone = true; alley.setPin(i, null); continue; }
      tmp[0] = o.base[0]; tmp[1] = o.base[1]; tmp[2] = o.base[2];
    }
    alley.setPin(i, tmp, quat.set(o.quat[0], o.quat[1], o.quat[2], o.quat[3]));
  }
  if (t >= m.length) {
    machine = null;
    alley.setSweep(0, 0);
    phase = settings.mode === "game" && Match.next(match).over ? "over" : "ready";
    drawStats();
    if (phase === "over" && openSettings) toggleMenu(true);
  }
}

// ---- per-frame ---------------------------------------------------------------

function posePins() {
  for (let i = 0; i < 10; i++) {
    const p = sim.pins[i];
    if (!p.enabled) { alley.setPin(i, null); continue; }
    alley.setPin(i, sim.pinBase(i, tmp), quat.set(p.qx, p.qy, p.qz, p.qw));
  }
}

function poseBall(t) {
  axisRod.visible = false;
  if (sim.ball) {
    const b = sim.ball;
    quat.set(b.qx,b.qy,b.qz,b.qw);
    const h=hands[hold.thrower];
    const centre=sim.ballCenter(tmp);
    if(h&&t!==undefined&&h.separated!==undefined){
      h.glove.roll.free(h.exitRoll,Math.max(0,t-h.separated),quat);
      const other=hands[hold.thrower==="right"?"left":"right"];
      other.glove.guide(t,centre,false);
    }
    alley.setBall(centre,quat);
  } else if (holder) {
    const h = hands[holder];
    const angle=hold.opening.angle;
    Release.ballCenter(h.pos, h.quat, holder, tmp,angle);
    // Rest the hand and ball together if tracking goes below the floor.
    if (tmp[1]<ballSpec.radius) h.mesh.position.y+=ballSpec.radius-tmp[1];
    tmp[1]=Math.max(ballSpec.radius,tmp[1]);
    heldBallQuat(holder,h.quat,quat,angle);
    const supported=t-lastSupport<.25;
    if(t!==undefined&&h.tracked&&(releaseMode!=="fingers"||supported)){
      h.glove.roll.held(tmp,quat,hold.opening.pose,-h.swing[2],supported);
    }
    alley.setBall(tmp,quat);
    const guide=hands[holder==="right"?"left":"right"];
    if(t!==undefined&&h.tracked&&guide.tracked){
      // The controller can stay squeezed throughout the delivery. Estimate
      // time to the low point from the slope of the descending swing.
      // This cue only opens the visible guide, never releases the ball.
      const peel=supported&&t-hold.since>.18&&h.hasVelocity?
        FingerLift.guidePeel(-h.swing[2],h.swing[1],ballSpec.radius):0;
      guide.glove.guide(t,tmp,guide.trigger>.5||guide.squeeze>.5,peel);
    }else guide.glove.resetGuide();
    // The axis the ball would roll about if let go now, as the release will read the hand.
    axisRod.visible = h.speed<.4 && releaseMode!=="roll";
    axisRod.position.set(tmp[0], tmp[1], tmp[2]);
    Release.spinAxis(h.quat, holder, tmp);
    axisRod.quaternion.setFromUnitVectors(ROD_AXIS, vec.set(tmp[0], tmp[1], tmp[2]));
  } else {
    alley.setBall(null);
  }
}

function poseHands(dt) {
  for (const side of ["left", "right"]) {
    const h = hands[side];
    h.mesh.visible = h.tracked || side === holder;       // a hand holding the ball stays where it was last seen

    if (!h.tracked) { h.laser.visible = false; continue; }
    for (let k = 0; k < 3; k++) {
      const at = h.pos[k] - rig.position.getComponent(k);
      h.swing[k] = h.hasVelocity ? (at - h.arm[k]) / dt : 0;
      h.arm[k] = at;
    }
    h.speed = Math.hypot(h.swing[0], h.swing[1], h.swing[2]);
    h.mesh.position.set(h.pos[0], h.pos[1], h.pos[2]);
    h.mesh.quaternion.set(h.quat[0], h.quat[1], h.quat[2], h.quat[3]);
  }
}

function updateMenu() {
  let pointed = null;
  for (const side of ["right", "left"]) {
    const h = hands[side];
    h.laser.visible = false;
    if (!h.tracked) continue;
    const hit = menuHit(h.rayFrom, h.rayDir);
    if (!hit) continue;
    h.laser.visible = true;
    h.laser.position.set(h.rayFrom[0], h.rayFrom[1], h.rayFrom[2]);
    h.laser.scale.set(1, 1, 1);
    h.laser.lookAt(h.rayFrom[0] + h.rayDir[0], h.rayFrom[1] + h.rayDir[1], h.rayFrom[2] + h.rayDir[2]);
    h.laser.scale.z = hit.t;
    if (!pointed) {
      pointed = hit;
      panels.menu.point(hit.u, hit.v);
      if (h.trigger > 0.6 && !h.wasTrigger) { buzz(h, 0.5, 30); pressMenu(); if (!menuOpen) return; }
    }
  }
  if (!pointed && renderer.xr.isPresenting) panels.menu.point(null);
}

const MAX_FRAME_DT = 0.05;
let lastTime = 0;

let timing = null;
function frame(timeMs, xrFrame) {
  if (timing && xrFrame && xrFrame.session.visibilityState === "visible") {
    const stage = replay.active ? "replay" : phase === "rolling" && sim.phase === "pinfall"
      ? (rackBefore.includes(false) ? "spare" : "full") : menuOpen ? "menu" : phase;
    timing.frame(timeMs, stage, xrFrame.session.frameRate);
  }
  const t = timeMs / 1000, dt = Math.min(MAX_FRAME_DT, Math.max(0.001, t - lastTime));
  lastTime = t;
  if(study.active){
    if(!renderer.xr.isPresenting){study.draw(dt);return;}
    study.close();
  }

  if (!replay.active) walkUp(t, dt);
  runBlink(dt);
  readHands(xrFrame, t);
  poseHands(dt);
  for (const side of ["left", "right"]) {
    const h = hands[side];
    if (h.tracked && h.menuButton && !h.wasMenu) toggleMenu();
    if (h.tracked && h.oilButton && !h.wasOil && replay.active) replay.switchView();
    else if ((releaseMode === "roll"||releaseMode==="thumb") && (!holder || side === holder)) continue;
    else if (h.tracked && h.oilButton && !h.wasOil && holder) fitWrist(t);
    else if (h.tracked && h.oilButton && !h.wasOil) { settings.showOil = !settings.showOil; refreshOil(); save(); }
  }
  if (!replay.active) movePlayer(dt);
  feelPins();

  let freeTime;
  if (menuOpen) updateMenu();
  else if (!replay.active && phase === "ready") freeTime = updateHold(t);

  if (phase === "rolling") {
    sim.step(freeTime === undefined ? dt : Math.min(freeTime,dt));
    for (const e of sim.drainEvents()) {
      // The sim says "pit" for ball and pins alike; the ball's contacts are a radius from its centre.
      const ballPit = e.kind === "pit" && sim.ball && Math.hypot(e.x - sim.ball.px, e.y - sim.ball.py, e.z - sim.ball.pz) < Spec.BALL_RADIUS + 0.04;
      audio.impact(ballPit ? "ballpit" : e.kind, e.speed, [e.x, e.y, e.z]);
    }
    const b = sim.ball;
    if (b) {
      sim.ballCenter(tmp);
      const onFloor = tmp[1] < Spec.BALL_RADIUS + 0.02 || (tmp[1] < 0.08 && Math.abs(tmp[0]) > Spec.HALF_WIDTH);
      const surface = Math.abs(tmp[0]) > Spec.HALF_WIDTH ? "gutter" : tmp[2] < Spec.HEAD_PIN_Z + 0.07 ? "deck" : "lane";
      const v = sim.ballCenterVelocity(ballVelocity);
      const slip = Math.hypot(v[0] + b.wz * Spec.BALL_RADIUS, v[2] - b.wx * Spec.BALL_RADIUS);
      audio.rolling(onFloor ? Math.hypot(v[0], v[2]) : 0, tmp, surface, slip, Math.hypot(b.wx, b.wy, b.wz));
    } else audio.rolling(0);
    if (settings.showTrace) alley.showTrace(sim.shot.path);
    posePins();
    if (sim.phase === "settled") settle();
  } else if (phase === "machine") {
    audio.rolling(0);
    runMachine(dt);
  } else {
    audio.rolling(0);                  // a ball taken off the lane mid-roll (a new game) stops rumbling
    posePins();
  }
  for (const side of ["left","right"]) {
    const h=hands[side];
    if(side===holder)h.glove.pose(hold.opening.pose,0,hold.opening.angle);
    else if(h.separated!==undefined)h.glove.follow(t-h.separated,h.exitPivot);
    else h.glove.pose(4);
  }
  poseBall(t);

  // Which board the player's head is over, for the feedback screen. Redrawing it is a canvas pass
  // and a texture upload, so a head swaying on a board line must not redraw it every frame.
  camera.getWorldPosition(vec);
  const board = Spec.xToBoard(vec.x);
  if (Math.abs(board - standingBoard) > 0.75) { standingBoard = Math.round(board); if (phase !== "rolling") drawStats(); }
  camera.getWorldDirection(vec2);
  audio.listen([vec.x, vec.y, vec.z], [vec2.x, vec2.y, vec2.z]);

  for (const side of ["left", "right"]) {
    const h = hands[side];
    h.lastControlAt = h.tracked ? t : null; h.lastControl = h.hold;
    h.wasChord = h.squeeze > TAKE && h.oilButton;
    h.wasTrigger = h.trigger > 0.6; h.wasHold = h.hold > 0.6; h.wasStick = h.stickClick; h.wasMenu = h.menuButton; h.wasOil = h.oilButton;
  }
  alley.update(dt, renderer, replay.active);
  if(hands.left.mesh.visible||hands.right.mesh.visible){
    shoulderRight.setFromMatrixColumn(camera.matrixWorld,0);
    const inspect=armView==="anatomy"&&(holder||handOf(Match.next(match).seat));
    hands.left.glove.dress(vec,vec2,coverMesh,shoulderRight,inspect==="left");
    hands.right.glove.dress(vec,vec2,coverMesh,shoulderRight,inspect==="right");
  }
  if (replay.active && !replay.draw(dt, renderer, restoreDeck)) stopReplay();
  watchStrike.hidden = phase !== "ready" || menuOpen;
  desktop.state(phase);
  byId("watch-release").hidden=!(phase==="ready"||phase==="over")||menuOpen;
  const disabled = !canReplay() || menuOpen;
  if (replayButton.disabled !== disabled) replayButton.disabled = disabled;
  if (renderer.xr.isPresenting) {
    alley.shadeGrip(hands.left.mesh,hands.right.mesh);
    renderer.render(scene,camera);
  }
  else if (!replay.active) alley.drawFloor(renderer,camera,()=>renderer.render(scene,camera));
}

// ---- flat-screen controls ------------------------------------------------------

const bench = document.getElementById("bench");
const fields = ["mph", "rpm", "rot", "tilt", "board", "angle"];
let savedStrikeBench = null;
function restoreStrikeBench() {
  if (!savedStrikeBench) return;
  const restore = savedStrikeBench;
  savedStrikeBench = null;
  setBench(restore);
}
function benchValue(id) { return Number(document.getElementById("i-" + id).value); }
function setBench(values) { for (const id in values) document.getElementById("i-" + id).value = values[id]; showBench(); }
function queueShot(view,config,style) {
  if(phase!=="ready"||view.tracked||view.hand!==handOf(Match.next(match).seat)||
    JSON.stringify(view.ball.choice)!==JSON.stringify(ballSpec.choice))return;
  if(document.body.classList.contains("panels-hidden"))togglePanels();
  queuedShot={release:view.release,config:{...config},style};
  bench.querySelector(".presets").hidden=true;
  byId("queued-shot").hidden=false;
  byId("queued-name").textContent="Next · "+config.name;
  const board=view.reference?view.line.board.toFixed(2):config.board;
  const angle=view.reference?view.line.angle.toFixed(2):config.aim;
  const mph=view.reference?view.line.mph.toFixed(2):config.speed;
  byId("queued-line").textContent="Board "+board+" · "+angle+"° · Current rack";
  byId("bench-line").textContent=mph+" mph · "+Math.round(view.rpm)+" rpm";
  byId("tune").disabled=true;
  byId("queued-shot").setAttribute("aria-live","polite");
  byId("throw").focus({preventScroll:true});
}
function cancelQueuedShot(){
  if(!queuedShot)return;
  queuedShot=null;
  bench.querySelector(".presets").hidden=false;
  byId("queued-shot").hidden=true;
  byId("tune").disabled=false;
  showBench();
}
byId("queued-cancel").onclick=cancelQueuedShot;
function showBench() {
  if(queuedShot){cancelQueuedShot();return;}
  for (const id of fields) document.getElementById("o-" + id).textContent = benchValue(id);
  byId("bench-line").textContent=benchValue("mph")+" mph · "+benchValue("rpm")+" rpm";
  for(const btn of bench.querySelectorAll("[data-preset]")){
    const preset=PRESETS[btn.dataset.preset];
    btn.setAttribute("aria-pressed",String(fields.every(id=>benchValue(id)===preset[id])));
  }
  showBowler();
  document.getElementById("bench-aim").textContent = "Lays down on " + benchValue("board") + ", crosses the arrows at " + Coach.arrowsFor(benchValue("board"), benchValue("angle")).toFixed(1);
}
bench.addEventListener("input", showBench);
// Four styles at the speeds and revs the hand model gives them, each aimed (by bisection through the sim)
// at the pocket on a fresh house shot, in the bowler's own boards.
const PRESETS = {
  stroker: { mph: 17, rpm: 250, rot: 40, tilt: 15, board: 22, angle: 1.6 }, cranker: { mph: 18.5, rpm: 390, rot: 55, tilt: 12, board: 30, angle: 2.8 },
  two: { mph: 17.5, rpm: 500, rot: 65, tilt: 6, board: 33, angle: 4 }, straight: { mph: 16, rpm: 150, rot: 10, tilt: 5, board: 18, angle: 0.3 },
};
for (const b of bench.querySelectorAll("[data-preset]")) b.addEventListener("click", function () { setBench(PRESETS[b.dataset.preset]); });
showBench();

function showBowler() {      // who the bench throws for; called whenever the bowler up may have changed
  const seat = Match.next(match).seat, who = document.getElementById("bench-who");
  who.textContent=SEATS[seat].name+" · "+(handOf(seat)==="right"?"Right":"Left");
  who.style.color=seat?SEATS[seat].color:"";
}

// The line the coach asked for: a straight line to the spare, or the last advice applied to the sliders.
function coachLine() {
  if (phase !== "ready" || menuOpen || replay.active) return;
  const seat = Match.next(match).seat, hand = handOf(seat), up = sim.standing(), count = up.filter(Boolean).length, v = seatView[seat];
  const round = function (x, step) { return Math.round(x / step) * step; };
  if (count > 0 && count < 10) {
    if (!savedStrikeBench) savedStrikeBench = Object.fromEntries(fields.map(function (id) { return [id, benchValue(id)]; }));
    setBench(splitSettings ? Coach.KICKBACK : Coach.spareDemo(up, hand));
  } else if (count === 10 && savedStrikeBench) {
    restoreStrikeBench();
  } else if (v && v.move && !v.moveTaken) {
    const line = Coach.applyMove({ laydown: benchValue("board"), launch: benchValue("angle") }, v.move);
    v.moveTaken = true;
    setBench({ board: round(line.laydown, 0.5), angle: round(line.launch, 0.1) });
  }
}

// A delivery described in bowler's numbers, for throwing without a headset. A left-hander's is the mirror image.
function benchThrow() {
  if (phase !== "ready" || menuOpen || replay.active) return;
  audio.unlock();
  if(queuedShot){throwBall(queuedShot.release,false);return;}
  const line = Object.fromEntries(fields.map(id => [id, benchValue(id)]));
  throwBall(Coach.demoRelease(line, handOf(Match.next(match).seat)), false);
}
document.getElementById("throw").addEventListener("click", benchThrow);
document.getElementById("coach-line").addEventListener("click", coachLine);
document.getElementById("open-menu").addEventListener("click", function () { toggleMenu(); });

replayButton.addEventListener("click", function () { playReplay(); });
document.getElementById("view-switch").addEventListener("click", replay.switchView);
document.getElementById("exit-replay").addEventListener("click", stopReplay);
window.addEventListener("keydown", function (e) {
  if(study.active||desktop.key(e))return;
  if (e.target.matches?.("input:not([type=range]), select")) return;
  if (e.key === "Enter" && e.target.closest?.("button, #overlay, #close-menu")) return;
  if (e.ctrlKey || e.metaKey || e.altKey) return;
  const key = e.key.toLowerCase();
  if (!renderer.xr.isPresenting && !e.repeat && !replay.active) {
    if(key==="l"){study.open();return;}
    if (key === "h") togglePanels();
    if (key === "f") facePins();
  }
  if (replay.active) {
    if (!e.repeat && (key === "r" || key === "escape")) stopReplay();
    else if (!e.repeat && key === "v") replay.switchView();
    return;
  }
  if (!e.repeat && key === "r" && !menuOpen) playReplay();
  keys[e.key] = true;
  if (e.key === "Enter") benchThrow();
  if (e.key === "m" || e.key === "M") toggleMenu();
  if (!openSettings && !splitSettings && (e.key === "n" || e.key === "N")) newGame();
  if ((e.key === "c" || e.key === "C") && !e.ctrlKey && !e.metaKey) coachLine();
});
window.addEventListener("keyup", function (e) { keys[e.key] = false; });

// Desktop spectators can look around without steering a delivery. The
// headset owns its orientation throughout an immersive session.
const panelToggle = document.getElementById("toggle-panels");
const faceButton = document.getElementById("face-pins");
let drag = null;
function togglePanels() {
  desktop.close();
  const hidden = document.body.classList.toggle("panels-hidden");
  panelToggle.textContent = hidden ? "Show controls" : "Hide";
  panelToggle.title=(hidden?"Show":"Hide")+" controls (H)";
}
function facePins() {
  if (renderer.xr.isPresenting) return;
  drag = null;
  faceButton.hidden = true;
  camera.rotation.set(-0.16, 0, 0, "YXZ");
}
panelToggle.addEventListener("click", togglePanels);
faceButton.addEventListener("click", facePins);
canvas.addEventListener("pointerdown", e => {
  if (renderer.xr.isPresenting || menuOpen || replay.active || e.button !== 0 || !e.isPrimary) return;
  drag = { id: e.pointerId, x: e.clientX, y: e.clientY, yaw: camera.rotation.y, pitch: camera.rotation.x };
  canvas.setPointerCapture(e.pointerId);
});
canvas.addEventListener("pointermove", e => {
  if (!drag || e.pointerId !== drag.id || renderer.xr.isPresenting) return;
  if (!drag.moved && Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<=4) return;
  drag.moved=true;
  const scale = 3.6 / canvas.clientWidth;
  const pitch = THREE.MathUtils.clamp(drag.pitch + (e.clientY - drag.y) * scale, -1.4, 1.3);
  camera.rotation.set(pitch, drag.yaw + (e.clientX - drag.x) * scale, 0, "YXZ");
  faceButton.hidden = false;
});
canvas.addEventListener("lostpointercapture", () => { drag = null; });

// Mouse on the in-world menu.
function mouseRay(e) {
  const r = canvas.getBoundingClientRect();
  vec.set((e.clientX - r.left) / r.width * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1, 0.5).unproject(camera);
  camera.getWorldPosition(vec2);
  vec.sub(vec2).normalize();
  return menuHit([vec2.x, vec2.y, vec2.z], [vec.x, vec.y, vec.z]);
}
canvas.addEventListener("pointermove", function (e) {
  if (!menuOpen || renderer.xr.isPresenting) return;
  const hit = mouseRay(e);
  panels.menu.point(hit ? hit.u : null, hit ? hit.v : null);
});
canvas.addEventListener("pointerdown", function (e) {
  if (!menuOpen || renderer.xr.isPresenting) return;
  const hit = mouseRay(e);
  panels.menu.point(hit ? hit.u : null, hit ? hit.v : null);
  pressMenu();
});

function resize() {
  if (renderer.xr.isPresenting) return;
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
}
window.addEventListener("resize", resize);

// ---- entering VR ------------------------------------------------------------------

const enterButton = document.getElementById("enter-vr"), vrNote = document.getElementById("vr-note");

const timingKey = "starlite/timing-v1";
let runs = [];
try {
  const stored = JSON.parse(localStorage.getItem(timingKey));
  if (Array.isArray(stored)) runs = stored.filter(r => r && r.counts && r.byPhase).slice(0,3);
} catch {}
function showTiming() {
  const r = runs[0];
  if (!r) return;
  const panel = byId("timing-results");
  panel.replaceChildren();
  function line(text) {
    const p = document.createElement("p");
    p.textContent = text;
    panel.append(p);
  }
  line((r.complete ? "Complete" : "Partial") + " · " + Math.floor(r.recordedSeconds) +
    " s after warmup · " + (r.hz || "unknown") + " Hz" + (r.rateChanged ? " (changed)" : ""));
  line(r.counts.full + " full rack · " + r.counts.spare + " spare · " + r.counts.replay + " replay");
  if (r.overall) line("Callback p95 " + r.overall.p95 + " ms · " + r.overall.gaps + " gaps over 20.8 ms");
  line("Display delivery unverified. Check device metrics separately.");
  byId("timing-download").hidden = false;
}
showTiming();
byId("timing-download").onclick = () => {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([JSON.stringify(runs,null,2)], {type:"application/json"}));
  a.download = "starlite-timing.json";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
};
function startTiming(session) {
  byId("measure").checked = false;
  const run = timing = QuestTiming.create();
  const layer = renderer.xr.getBaseLayer();
  const metadata = { started:new Date().toISOString(), browser:navigator.userAgent,
    build:document.querySelector('meta[name="build"]')?.content || "development",
    width:layer?.framebufferWidth ?? layer?.textureWidth, height:layer?.framebufferHeight ?? layer?.textureHeight };
  session.addEventListener("visibilitychange", () => {
    if (session.visibilityState !== "visible") run.pause();
  });
  session.addEventListener("end", () => {
    timing = null;
    runs = [{...metadata, ...run.report()}, ...runs.slice(0,2)];
    showTiming();
    byId("timing-panel").open = true;
    if (menuOpen) timingAfterMenu = true;
    else desktop.setup();
    try { localStorage.setItem(timingKey, JSON.stringify(runs)); }
    catch { byId("timing-results").append("Storage unavailable. Download before closing."); }
  });
}

function resetEnterButton() {
  enterButton.disabled = false;
  enterButton.classList.remove("pending");
  enterButton.textContent = vrLabel();
}

async function enterVR() {
  // A trigger can fire again before the browser finishes its permission prompt.
  if (enterButton.disabled || renderer.xr.isPresenting) return;
  enterButton.disabled = true;
  enterButton.classList.add("pending");
  enterButton.textContent = "Opening VR…";
  vrNote.textContent = "";
  let session = null, ended = false;
  try {
    study.close();
    cancelQueuedShot();
    desktop.close();
    facePins();
    stopReplay();
    audio.unlock();
    session = await navigator.xr.requestSession("immersive-vr", { optionalFeatures: ["local-floor", "bounded-floor"] });
    session.addEventListener("end", () => { ended = true; }, {once:true});
    renderer.xr.setReferenceSpaceType("local-floor");
    await renderer.xr.setSession(session);
    if (ended) throw new Error("VR closed during setup. Try again.");
    if (byId("measure").checked) startTiming(session);
    document.body.classList.add("in-vr");
    camera.position.set(0, 0, 0); camera.rotation.set(0, 0, 0, "XYZ");       // the headset poses the camera from here on
    session.addEventListener("end", function () {
      resetEnterButton();
      flushSaves();
      stopReplay();
      document.body.classList.remove("in-vr");
      camera.position.set(0, 1.62, 0); camera.rotation.set(-0.16, 0, 0);
      holder = null; hold.pending = null;            // the ball leaves the hand with the headset
      rig.rotation.set(0, 0, 0);
      resize();
    });
    // The system menu (Meta button) blurs or hides the session: the controllers stop reporting, so
    // a ball in the hand is put back rather than read as let go; sound comes back with the game.
    session.addEventListener("visibilitychange", function () {
      if (session.visibilityState !== "visible") { flushSaves(); holder = null; hold.pending = null; }
      else audio.unlock();
    });
  } catch (e) {
    // Release only a session this page acquired, before allowing another try.
    if (session && !ended) {
      try { await session.end(); } catch {}
    }
    resetEnterButton();
    const busy = !session && (e.name === "InvalidStateError" || /already.*immersive/i.test(e.message));
    vrNote.textContent = busy
      ? "VR is already in use. Exit the other VR experience, close extra bowling tabs, then press Enter VR once. If this continues, quit and reopen Quest Browser."
      : "Could not start VR. " + e.message;
    desktop.setup();
  }
}

if (navigator.xr && navigator.xr.isSessionSupported) {
  navigator.xr.isSessionSupported("immersive-vr").then(function (ok) {
    enterButton.disabled = !ok;
    enterButton.textContent = ok ? vrLabel() : "No VR headset found";
    if (!ok) vrNote.textContent = "Open the game in Quest Browser for VR. Use the throwing controls below on this device.";
  }).catch(function () { enterButton.textContent = "VR unavailable"; });
} else {
  enterButton.textContent = "WebXR not available";
  vrNote.textContent = "For VR, open the hosted game over HTTPS in Quest Browser. The controls below work without a headset.";
}
enterButton.addEventListener("click", enterVR);

const study=createStudy(THREE,{
  renderer,scene,alley,hands,audio,paintCover,restorePins:posePins,queueShot,
  setup(){
    if(renderer.xr.isPresenting||holder||menuOpen||replay.active||blink||
      (phase!=="ready"&&phase!=="over"))return null;
    desktop.close();
    axisRod.visible=false;
    alley.showTrace(null);alley.showOil(null);
    return {hand:handOf(Match.next(match).seat),ball:ballSpec,pattern:settings.pattern,
      ready:phase==="ready",queued:queuedShot,tracked:lastVRDelivery};
  },
  restore(){
    paintCover(ballSpec);
    refreshOil();
    if(settings.showTrace&&sim.shot)alley.showTrace(sim.shot.path);
    restoreDeck();
  }
});
byId("watch-release").addEventListener("click",study.open);

// ---- go ---------------------------------------------------------------------------

audio.setEnabled(settings.sound);
newGame();
refreshOil();
drawScore();
alley.setSweep(0, 0);
resize();
renderer.setAnimationLoop(frame);
document.body.classList.remove("loading");
if(startOptions.get("view")==="release")study.open(startOptions);
if (document.querySelector('meta[name="standalone"]')) {
  byId("offline").textContent = "Standalone · works offline";
} else if ("serviceWorker" in navigator && (location.protocol === "https:" || location.hostname === "localhost")) {
  navigator.serviceWorker.register("./sw.js").then(() => navigator.serviceWorker.ready).then(() => {
    byId("offline").textContent = "Ready for offline play";
  }).catch(() => { byId("offline").textContent = "Online play only"; });
}

// For the browser console and automated checks.
globalThis.bowling = { study, replay, playReplay, watchSplit, practiseSplit, finishSplit, sim: sim, settings: settings, throwBall: throwBall, toggleMenu: toggleMenu, newGame: newGame, get phase() { return phase; },
  get game() { return Match.game(match, Match.next(match).seat); }, get match() { return match; }, get session() { return session; }, get menuOpen() { return menuOpen; }, benchThrow: benchThrow, coachLine: coachLine, panels: panels, camera: camera, rig: rig, approach: approach };
