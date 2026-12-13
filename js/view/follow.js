import { deckCamera } from "./deck-camera.js";
import { drawDeck } from "./replay.js";

// A continuous clock shared by all three lenses. The timeline is linear
// in viewing time, so it is easy to seek within a 30 ms release as well
// as within the two or three seconds spent on the lane.
function timeline(roll){
  const cuts=[];
  let elapsed=0,at=-.067;
  function until(end,rate){
    if(end<=at)return;
    cuts.push({at,rate,clock:elapsed});
    elapsed+=(end-at)/rate;
    at=end;
  }
  until(.05,1/16);
  until(Math.min(roll.deck,.29),.45);
  until(roll.deck,1);
  until(Math.min(roll.end,roll.impact+.55),.25);
  until(roll.end,1);
  function clock(t){
    const cut=cuts.findLast(c=>c.at<=t)||cuts[0];
    return Math.min(elapsed,Math.max(0,cut.clock+(t-cut.at)/cut.rate));
  }
  function time(u){
    const cut=cuts.findLast(c=>c.clock<=u)||cuts[0];
    return {t:u>=elapsed?roll.end:cut.at+(u-cut.clock)*cut.rate,rate:cut.rate};
  }
  return {clock,time,length:elapsed};
}

export function followShot(T,{renderer,scene,alley,audio,handFrame,finish}){
  const ui=id=>document.getElementById("film-"+id);
  const root=document.getElementById("studio"),panel=document.getElementById("film");
  const tracking=new T.PerspectiveCamera(35,1,.025,55),deck=deckCamera(T);
  const q=new T.Quaternion(),next=new T.Quaternion();
  let study,lens,roll,track,playing,changed,elapsed,stages;
  const alive=()=>!panel.hidden;
  const current=()=>track.time(elapsed).t;
  function play(on){
    if(on&&elapsed>=track.length)elapsed=0;
    playing=on;
    if(!on)audio.rolling(0);
    ui("play").textContent=on?"Pause":elapsed>=track.length?"Replay":"Play";
    ui("play").setAttribute("aria-pressed",String(on));
    changed=true;
  }
  function seek(t){
    if(!alive())return;
    elapsed=track.clock(t);
    play(false);
  }
  function open(view,glass){
    study=view;lens=glass;
    audio.unlock();
    roll=study.roll();
    track=timeline(roll);
    root.classList.add("following");panel.hidden=false;
    elapsed=0;play(true);
    stages={lift:study.thumb==null?-.018:study.thumb*.56,
      lane:Math.min(roll.deck*.62,Math.max(.3,(roll.landing||0)+.05)),
      pins:roll.impact+.056,result:roll.end};
    ui("title").textContent=(study.tracked?"VR delivery":"Practice")+" · "+roll.pattern;
    ui("close").focus({preventScroll:true});
  }
  function close(){
    if(!alive())return;
    play(false);panel.hidden=true;
    root.classList.remove("following");
    study=roll=track=lens=null;
    finish();
  }
  function display(t,rate,s){
    const shot=roll.shot;
    const done=t>=roll.end;
    let label,detail,stage;
    if(done){
      const n=shot.pinsDown;
      const left=roll.standing.flatMap((up,i)=>up?[i+1]:[]);
      label=shot.gutter?"Gutter ball":n===10?"Strike":!left.length?"Spare":n+" of "+roll.count+" down";
      const entry=shot.entry;
      const pocket=entry?"Board "+entry.board.toFixed(1)+"  ·  "+Math.abs(entry.angle).toFixed(1)+"° entry":"";
      detail=left.length?"Left standing   "+left.join(" – "):pocket||"All pins cleared";
      stage="result";
    }else if(t>=roll.deck){
      label=t<roll.impact?"At the deck":shot.firstPin<0?"Past the pins":"Pinfall";
      detail=t>=roll.impact&&shot.firstPin>=0?"First contact   "+(shot.firstPin+1)+" pin":
        (shot.gutter?"In the gutter":Math.round(study.rpm)+" rpm at release");
      stage="pins";
    }else if(t>=.05){
      const board=LaneSpec.xToBoard(s.p[0]),y=s.p[1];
      const down=LaneSpec.zToFeet(s.p[2]);
      const edge=board<.5||board>39.5;
      label=down.toFixed(1)+" ft";
      detail=(edge?"Outside the lane":y>study.ball.radius+.003?"In flight":"Board "+board.toFixed(1))+
        "  ·  "+(s.speed/.44704).toFixed(1)+" mph  ·  "+Math.round(s.rate*30/Math.PI)+" rpm";
      stage="lane";
    }else{
      label=t<-.05?"Downswing":study.thumb!=null&&t<study.thumb?"Thumb in":t<0?"Finger lift":"Free flight";
      detail=(t>0?"+":"")+Math.round(t*1000)+" ms  ·  "+Math.round(s.rpm)+" rpm";
      stage="lift";
    }
    for(const btn of ui("cues").children){
      if(btn.dataset.stage===stage)btn.setAttribute("aria-current","step");
      else btn.removeAttribute("aria-current");
    }
    ui("phase").textContent=label;
    ui("detail").textContent=detail;
    ui("time").textContent=t<.05?Math.round(t*1000)+" ms":t.toFixed(2)+" s";
    ui("scrub").value=elapsed*10000/track.length;
    ui("scrub").setAttribute("aria-valuetext",ui("time").textContent+", "+label);
    ui("rate").textContent=rate===.25?"¼×":rate===1/16?"1/16×":rate+"×";
  }
  function render(previous){
    const {t,rate}=track.time(elapsed);
    const s=t<.05?study.sample(t):roll.at(t);
    if(playing){
      // A seek is silent. A slow lens spreads the actual strikes in time.
      for(const e of roll.events){
        if(e.t>previous && e.t<=t)audio.impact(e.kind,e.speed,e.p);
      }
      const inGutter=Math.abs(s.p[0])>LaneSpec.HALF_WIDTH;
      const rolling=t>=0&&s.p[1]<study.ball.radius+.012&&t<roll.impact;
      audio.rolling(rolling?s.speed:0,s.p,inGutter?"gutter":"lane",s.slip,s.rate);
    }
    display(t,rate,s);
    roll.clip.pose(t-roll.deck,alley,q,next);
    if(t>=roll.deck){
      alley.poseDeck();
      drawDeck(renderer,alley,deck);
    }else if(t<.05){
      handFrame(t,s);
    }else{
      alley.setBall(s.p,q.fromArray(s.q));alley.poseDeck();
      const [x,y,z]=s.p,side=study.hand==="right"?1:-1;
      const aspect=innerWidth/innerHeight;
      const a=Math.max(0,Math.min(1,(t-.05)/.85));
      const u=a*a*(3-2*a);
      const height=.226-.087*u;
      const behind=.721+.18*u,lateral=side*(-.114+.156*u);
      tracking.aspect=aspect;
      tracking.fov=2*Math.atan(Math.max(.325,.208/aspect))*180/Math.PI;
      tracking.updateProjectionMatrix();
      tracking.position.set(x+lateral,Math.max(.16,y+height),z+behind);
      const off=side*.063*Math.min(aspect/1.77,1)*(1.-u);
      tracking.lookAt(x-off,y+.030,z-.056);
      const focus=Math.hypot(lateral,height,behind)-.052;
      alley.drawFloor(renderer,tracking,()=>lens.draw(scene,tracking,focus,.0032),true);
    }
    changed=false;
  }
  function draw(dt){
    const prev=current();
    if(playing){
      elapsed=Math.min(track.length,elapsed+dt);
      if(elapsed>=track.length)play(false);
      changed=true;
    }
    if(changed)render(prev);
  }
  function key(e){
    if(e.key==="Escape")close();
    else if(e.key===" "){
      e.preventDefault();
      if(!e.repeat)play(!playing);
    }else if(!e.target.matches("input")&&(e.key==="ArrowLeft"||e.key==="ArrowRight")){
      e.preventDefault();
      const sign=e.key==="ArrowRight"?1:-1;
      seek(current()+sign*(e.shiftKey?.05:current()<.05?.001:.01));
    }
  }
  ui("close").onclick=close;
  ui("play").onclick=()=>play(!playing);
  ui("scrub").oninput=e=>{
    elapsed=track.length*e.target.valueAsNumber/10000;
    play(false);
  };
  for(const btn of ui("cues").children)btn.onclick=()=>seek(stages[btn.dataset.stage]);
  return {open,close,draw,key,seek,resize(){changed=true;},
    get active(){return alive();},get time(){return alive()?current():null;},get roll(){return roll;}};
}
