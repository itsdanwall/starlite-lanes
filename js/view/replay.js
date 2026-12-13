import { deckCamera } from "./deck-camera.js";
import { Vector4, Vector2 } from "three";
const dimensions=new Vector2(),viewport=new Vector4();

// Preserve the calibrated camera and letterbox very wide/tall windows.
export function drawDeck(renderer,alley,view){
  renderer.getViewport(viewport);
  const {x,y}=renderer.getSize(dimensions);
  const w=Math.min(x,y*view.aspect),h=w/view.aspect;
  try{
    renderer.setViewport((x-w)*.5,(y-h)*.5,w,h);
    alley.renderDeck(renderer,null,view);
  }finally{renderer.setViewport(viewport);}
}

// The replay camera sees the same layer as the deck monitor. Only the
// offscreen pass uses the recorded poses. Restore before drawing either eye.
export function createReplayScreen(THREE, alley, clip) {
  const target = new THREE.WebGLRenderTarget(960, 540);
  target.texture.colorSpace = THREE.SRGBColorSpace;
  const front = deckCamera(THREE);
  // Clip the masking unit and parked pinsetter above the deck.
  const top = new THREE.PerspectiveCamera(46, 16 / 9, 1.28, 4);
  top.position.set(0, 2, -18.60);
  top.rotation.x = -Math.PI / 2;
  top.layers.set(1);

  // The split lesson needs both side boards and the rear cushion in shot.
  const pit = top.clone();
  pit.position.z = LaneSpec.PIN_SPOTS[9].z - 0.16;
  const screen = new THREE.Group(), q = new THREE.Quaternion(), next = new THREE.Quaternion();
  const label = document.createElement("canvas");
  label.width = 1024; label.height = 80;
  const caption = new THREE.CanvasTexture(label);
  caption.colorSpace = THREE.SRGBColorSpace;
  function panel(w, h, map, y) {
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, h), new THREE.MeshBasicMaterial({ map, toneMapped: false }));
    mesh.position.y = y;
    screen.add(mesh);
  }
  panel(1.6, 0.9, target.texture, 0);
  panel(1.6, 0.125, caption, 0.5125);
  screen.visible = false;
  alley.scene.add(screen);
  let recording = clip, split = false;
  let elapsed = 0, overhead = false, vr = false, paused = false;
  const progress=document.getElementById("replay-progress");
  const pause=document.getElementById("replay-pause");
  function pauseAt(value) {
    paused=value;
    pause.textContent=value?"Play":"Pause";
  }
  pause.addEventListener("click",()=> {
    if(paused && elapsed>=recording.duration)elapsed=0;
    pauseAt(!paused);
  });
  progress.addEventListener("input",()=>{
    pauseAt(true);
    elapsed=recording.duration*progress.valueAsNumber/1000;
  });
  function setView(above) {
    overhead = above;
    document.getElementById("replay-title").textContent=(split && recording!==clip?"7–10 split":"Replay")
      +"   /   "+(above?"Overhead":"Pin deck")+"   /   ¼×";
    const c = label.getContext("2d");
    c.fillStyle = "#090b18"; c.fillRect(0, 0, 1024, 80);
    c.font = "bold 30px Arial"; c.fillStyle = "#27d6c4";
    c.fillText((split && recording !== clip ? "7-10 EXAMPLE" : "REPLAY") + "   ¼×    /    " + (above ? "OVERHEAD" : "PIN DECK"), 24, 51);
    c.fillStyle = "#fff3d6"; c.textAlign = "right";
    c.fillText(vr ? "B / Y   View       A / X   Exit" : "V   View       R   Exit", 1000, 51);
    c.textAlign = "left";
    caption.needsUpdate = true;
  }
  function open(camera, xr, above, source = clip, isSevenTen = false) {
    split = isSevenTen;
    recording = source;
    elapsed = 0; vr = xr;
    pauseAt(false);
    setView(above);
    camera.getWorldPosition(screen.position);
    screen.position.z -= 1.55;
    screen.position.y -= vr ? 0.1 : 0.25;
    screen.rotation.x = vr ? 0 : camera.rotation.x;
    screen.scale.setScalar(vr ? 1.12 : Math.min(1.54, camera.aspect * 1.1));
    screen.visible = true;
  }
  function draw(dt, renderer, restore) {
    if(!paused)elapsed += dt * 0.25;
    if(!vr)progress.value=1000*elapsed/Math.max(.001,recording.duration);
    recording.pose(elapsed, alley, q, next);
    try {
      alley.poseDeck();
      const view=overhead?(split?pit:top):front;
      if(vr) {
        alley.renderDeck(renderer,target,view);
      }else{
        drawDeck(renderer,alley,view);
      }
    } finally {
      restore();
      alley.poseDeck();
    }
    return paused || elapsed < recording.duration;
  }
  return { open, draw, switchView() { setView(!overhead); }, close() { screen.visible = false; recording = clip; },
    get sample() { return recording !== clip; }, get active() { return screen.visible; }, get overhead() { return overhead; } };
}
