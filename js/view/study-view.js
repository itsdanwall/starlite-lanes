import { jointInspector } from "./joint-inspector.js";
import { followShot } from "./follow.js";
import { studyArm } from "./sleeve.js";
import { thumbLens,padLens } from "./thumb.js";
import { closeLens } from "./lens.js";
import { gloveReflection } from "./glove-reflection.js";
// A desktop inspection of one delivery, independent of scoring and saves.
// We reuse the player's real hand meshes, lighting, ball and lane. Only the
// preview camera and the control surface are specific to this view.
export function createStudy(T,{scene,renderer,alley,hands,audio,paintCover,restorePins,queueShot,setup,restore}){
  const ui=id=>document.getElementById("study-"+id);
  const root=document.getElementById("studio"), orbit=ui("orbit");
  const presets=ReleaseStudy.presets,[start,end]=ReleaseStudy.range;
  const camera=new T.PerspectiveCamera(35,1,.013,60);
  camera.layers.enable(3);
  const light=new T.DirectionalLight(0xfff3dd,1.9);
  light.layers.set(3);
  light.castShadow=true;
  light.shadow.camera.layers.enable(3);
  Object.assign(light.shadow.camera,{near:.25,far:3.1,left:-.5,right:.5,bottom:-.5,top:.5});
  light.shadow.camera.updateProjectionMatrix();
  light.shadow.mapSize.set(768,768);
  light.shadow.bias=-.00021;light.shadow.normalBias=.00062;
  light.shadow.radius=3.5;
  const shade=new T.Mesh(new T.PlaneGeometry(1.35,1.38),
    new T.ShadowMaterial({color:0x161018,opacity:.25,depthWrite:false}));
  shade.layers.set(3);shade.rotation.x=-Math.PI/2;shade.receiveShadow=true;shade.renderOrder=4;
  scene.add(light,light.target,shade);
  const q=new T.Quaternion();
  let lens;
  const cover={value:new T.Vector4()};
  let arms,glove,detail,pads;
  const params=[
    ["lead","Thumb lead",10,50,1," ms"],
    ["speed","Ball speed",12,21,.5," mph"],
    ["weight","Ball weight",10,16,1," lb"],
    ["handAngle","Hand around ball",-65,88,1,"°"],
    ["snap","Wrist uncup",0,20,.5," rad/s"],
    ["turn","Wrist turn",-6,8,.5," rad/s"],
    ["cup","Fingers below equator",0,55,1,"°"],
    ["loft","Release height",3,15,1," cm"],
    ["gap","Finger gap",-10,10,1," ms"],
    ["share","Middle finger share",20,80,1,"%"],
    ["drag","Thumb resistance",0,70,1,"%"],
    ["peak","Peak finger pull",-33,-17,1," ms"],
    ["board","Release board",1,39,.25,""],
    ["aim","Launch angle",-7,7,.05,"°"]
  ];
  const balanced={gap:0,share:50,drag:35,peak:-25};
  let source,view,config,lastStyle="smooth",active=false,playing=false,now=0,loop=0;
  let fill=1,zoom=1,yaw=1.75,pitch=.03,drag,dirty=true,focus;
  const inspector=jointInspector(T,renderer,ui,()=>{dirty=true;});
  const clamp=(v,lo,hi)=>Math.min(hi,Math.max(lo,v));
  const signed=t=>(t>0?"+":t<0?"−":"")+Math.abs(t);
  const ms=t=>Math.round(t*1000);
  const toPct=t=>100*(t-start)/(end-start)+"%";
  const lastOption=new Option("My last VR release","tracked");
  ui("style").add(lastOption);
  for(const [name,p] of Object.entries(presets))ui("style").add(new Option(p.name,name));
  for(const [id,label,min,max,step,unit] of params){
    const row=document.createElement("label"),input=document.createElement("input");
    const output=document.createElement("output");
    input.type="range";input.id="study-"+id;input.min=min;input.max=max;input.step=step;
    input.setAttribute("aria-label",label);
    output.id=input.id+"-out";output.htmlFor=input.id;
    row.append(label,output,input);
    ui(id==="board"||id==="aim"?"aiming":id in balanced?"pads":"sliders").append(row);
    input.oninput=()=>{
      config[id]=Number(input.value);
      rebuild();
    };
    input.onchange=()=>{
      if(id==="lead")seek((view.thumb??-.02)+.002);
      if(id==="gap")seek(-Math.abs(config.gap)/1000);
      if(id==="peak")seek(config.peak/1000);
    };
  }
  ui("rack").onchange=()=>{
    config.rack=ui("rack").value?ui("rack").value.split("-").map(Number):null;
    rebuild();
  };
  function choose(name){
    ui("style").value=name;
    if(name!=="tracked"){
      lastStyle=name;
      config={...config,...balanced,useThumb:false,...presets[name]};
    }
    rebuild();
    seek(view.thumb==null?-.02:view.thumb*.59);
  }
  ui("style").onchange=e=>choose(e.target.value);
  for(const btn of ui("side").children){
    btn.onclick=()=>{config.hand=btn.dataset.side;rebuild();};
  }
  for(const mode of ["fixed","same"])ui(mode).onclick=()=>{
    config.sameSwing=mode==="same";
    rebuild();seek(view.thumb??-.025);
  };
  ui("insert").onchange=e=>{
    config.useThumb=e.target.checked;
    rebuild();seek(view.thumb??view.supportTime);
  };
  ui("guide").onclick=()=>{
    seek(view.supportTime);
    if(root.classList.contains("adjusting"))adjust(false);
  };
  let cues;
  const gapLabel=gap=>gap===0?"Together":(gap>0?"Middle":"Ring")+" first · "+Math.abs(gap)+" ms";
  ui("first").onclick=()=>{
    seek(-Math.abs(config.gap)/1000);
    if(root.classList.contains("adjusting"))adjust(false);
  };
  ui("even").onclick=()=>{
    if(view.reference)config.lead=view.reference.lead;
    Object.assign(config,balanced);rebuild();seek(-.025);
  };
  function pressureCue(){return view.thumb??-.025;}
  ui("compare-speed").onclick=()=>{
    seek(pressureCue());
    if(root.classList.contains("adjusting"))adjust(false);
  };
  ui("contact").ontoggle=()=>{
    if(!active||!ui("contact").open)return;
    if(now<=-.05||now>=0)seek(-.025);
    if(!root.classList.contains("adjusting"))ui("contact").scrollIntoView({block:"nearest"});
    dirty=true;
  };
  ui("instant").oninput=e=>seek(Number(e.target.value)/1000);
  function contactGraph(){
    const lift=view.lift;
    const gap=ms(lift.pads?.gap||0);
    const limit=FingerLift.gapLimit(view.interval);
    if(!view.tracked)config.gap=gap;
    ui("gap").min=-limit;ui("gap").max=limit;
    ui("drag").parentElement.hidden=lift.noThumb;
    ui("load-info").hidden=!view.approach;
    ui("first").textContent=gap?"First finger out":"Fingers out";
    ui("pad-note").textContent=(view.tracked?
      "The controller supplies motion and button timing. The two finger loads start with equal shares.":
      "Move Peak finger pull to shift when the last finger pulls hardest while keeping the same impulse. Gap up to "+limit+" ms.")+
      " Drag the graph to inspect a moment.";
    const at=pressureCue();
    const cue=view.thumb==null?"−25 ms":"Thumb out";
    ui("compare-label").textContent=cue;
    ui("compare-rate").textContent=Math.round(view.sample(at).rpm);
    ui("exit-rate").textContent=Math.round(view.rpm);
    ui("compare-speed").title="Jump to "+cue+" · "+signed(ms(at))+" ms";
    ui("pressure-mark").setAttribute("transform","translate("+(3+214*(1+at/lift.duration))+" 0)");
    const traces=[[],[],[]];
    let peak=1;
    for(let i=0;i<=100;i++){
      const t=i*lift.duration/100;
      const {middle,ring,drag}=view.forces(t-lift.duration);
      const values=[middle,ring,drag];
      for(let j=0;j<3;j++)traces[j].push(values[j]);
      peak=Math.max(peak,...values);
    }
    peak=5*Math.ceil(peak/5);
    ui("scale").textContent="0–"+peak+" N";
    ["middle","ring","thumb"].forEach((name,j)=>{
      const d=traces[j].map((v,i)=>(i===0?"M":"L")+(3+i*2.14).toFixed(2)+" "+
        (72-64*v/peak).toFixed(2)).join(" ");
      ui("load-"+name).setAttribute("d",d);
    });
  }
  function describeLaunch(){
    const ref=view.reference;
    const on=!!ref;
    ui("model").hidden=view.tracked;
    ui("line-now").hidden=ui("difference").hidden=!on;
    ui("fixed").setAttribute("aria-pressed",String(!on));
    ui("same").setAttribute("aria-pressed",String(on));
    ui("mode-note").textContent="Keep the launch line, height and speed fixed as you change the grip.";
    ui("even").textContent=on?"Reset grip":"Reset";
    if(!ref)return;
    const lead=view.thumb==null?"":" and "+ref.lead+" ms of thumb lead";
    ui("mode-note").textContent="Same ball motion at −50 ms. Compare your grip with the usual even pull"+lead+".";
    const {line,release:r}=view;
    const rows=[
      ["Speed",config.speed,line.mph," mph",2],
      ["Angle",config.aim,line.angle,"°",2],
      ["Board",config.board,line.board,"",2],
      ["Height",config.loft+ref.raised,line.height," cm",1],
      ["Spin",ref.release.lift.rate*30/Math.PI,view.rpm," rpm",0]
    ];
    ui("results").replaceChildren(...rows.map(([name,a,b,unit,places])=>{
      const tr=document.createElement("tr"),th=document.createElement("th");
      th.scope="row";th.textContent=name;tr.append(th);
      for(const n of [a,b]){
        const cell=document.createElement("td");
        cell.textContent=n.toFixed(places)+unit;tr.append(cell);
      }
      return tr;
    }));
    ui("raised").hidden=!ref.raised;
    ui("raised").textContent=ref.raised?
      "At "+config.loft+" cm the ball would hit the boards in your hand. Both swings start "+ref.raised+" cm higher.":"";
    const direction=r.vy>=0?"rising":"falling";
    ui("line-now").textContent="Now "+line.mph.toFixed(2)+" mph at "+line.angle.toFixed(2)+"°, "+
      direction+" at "+Math.abs(r.vy).toFixed(2)+" m/s.";
  }
  function rebuild(){
    const tracked=ui("style").value==="tracked";
    view=ReleaseStudy.create(config,tracked?source.tracked:null);
    detail=thumbLens(view);pads=padLens(view);
    for(const id of ["side","sliders","pads","pad-buttons","line"])ui(id).hidden=tracked;
    paintCover(view.ball);
    const side=view.hand==="left"?"left":"right";
    ui("convention").textContent="Boards count from the "+side+". Positive angles aim to the "+side+".";
    for(const button of ui("side").children){
      button.setAttribute("aria-pressed",String(button.dataset.side===view.hand));
    }
    contactGraph();
    describeLaunch();
    profile=null;
    for(const [id,,,,,unit] of params){
      if(tracked)break;
      if(id==="speed"||id==="aim"||id==="board"||id==="loft"){
        const name=view.reference?
          {speed:"Usual speed",aim:"Usual angle",board:"Usual board",loft:"Usual height"}[id]:
          params.find(p=>p[0]===id)[1];
        ui(id).parentElement.firstChild.textContent=name;
        ui(id).setAttribute("aria-label",name);
      }
      ui(id).value=config[id];
      const label=id==="gap"?gapLabel(config.gap):id==="peak"?signed(config.peak)+unit:config[id]+unit;
      ui(id+"-out").value=label;
      ui(id).setAttribute("aria-valuetext",label);
    }
    ui("drag").title="Thumb drag as a share of the combined finger pull at the default peak timing.";
    ui("peak").title="Time of maximum pull on the last finger. Earlier and later peaks preserve each finger’s total impulse.";
    ui("support").hidden=!view.lift.twoHanded;
    ui("insert").parentElement.hidden=tracked;
    ui("insert").checked=view.thumb!=null;
    if(view.lift.twoHanded)ui("guide").textContent="Guide hand lifts · "+signed(ms(view.supportTime))+" ms";
    ui("lead").parentElement.hidden=view.thumb==null;
    const thumb=view.thumb==null?null:ms(view.thumb);
    ui("cup").title="Starting angle below the equator of the spin axis, 50 ms before finger exit.";
    const angle=view.release.padExit;
    const finish=tracked?"":" Fingers finish "+Math.round(Math.abs(angle*180/Math.PI))+"° "+
      (angle<0?"below":"above")+" the spin equator.";
    ui("prediction").textContent=thumb==null?
      (view.lift.twoHanded?"The guide hand pulls away before finger exit.":"Only the fingertips drive this one-handed release."):
      "Thumb clears "+Math.abs(thumb)+" ms before the fingers, accounting for ball speed.";
    ui("prediction").textContent+=finish;
    if(!tracked&&config.gap)ui("prediction").textContent+=" "+gapLabel(config.gap)+".";
    const match=matchesGame();
    ui("use").hidden=tracked||!source.ready;
    ui("use").textContent=match?"Use for next throw":"Match game";
    ui("use").title=match?"Load this release on the live lane without throwing":
      "Use the current player’s "+source.hand+" hand and "+source.ball.choice.weight+" lb ball";
    ui("origin").textContent=tracked?
      (view.pathPoints?"The ball follows your last 100 ms of tracking.":
        "Tracking was incomplete. The downswing follows an estimated arc.")+
        " Your launch, ball, pins and oil are preserved. Finger motion and forces are estimated.":
      match?"Practice only. To bowl on the live rack, load this release and press Throw on the lane.":
      "Match the current player’s "+source.hand+" hand and "+source.ball.choice.weight+" lb ball to use this delivery in a game.";
    ui("rpm").textContent=Math.round(view.rpm);
    const touch=view.landing!=null&&view.landing<=end?view.landing:null;
    cues={load:-view.lift.duration,thumb:view.thumb,exit:0,lane:touch};
    const stages=ui("stages");
    stages.replaceChildren();
    const stops=[view.thumb??cues.load,0,touch??end].map(toPct);
    stages.style.background="linear-gradient(90deg,#485557 "+stops[0]+",#f1be75 "+stops[0]+
      " "+stops[1]+",#79cebb "+stops[1]+" "+stops[2]+",#526774 "+stops[2]+")";
    if(view.supportTime!=null){
      const marker=document.createElement("i");
      marker.style.left=toPct(view.supportTime);
      marker.style.background="#9bd5ff";
      stages.append(marker);
    }
    if(view.lift.pads?.gap){
      const marker=document.createElement("i");
      marker.style.left=toPct(-Math.abs(view.lift.pads.gap));
      marker.style.background="#ffba75";
      stages.append(marker);
    }
    for(const btn of ui("cues").children){
      const time=cues[btn.dataset.cue];
      btn.hidden=time==null||time<start||time>end;
      if(btn.hidden)continue;
      const marker=document.createElement("i");
      marker.style.left=toPct(time);stages.append(marker);
      const label=btn.firstChild.textContent;
      const badge=document.createElement("span");badge.textContent=signed(ms(time))+" ms";
      btn.replaceChildren(label,badge);
      btn.onclick=()=>seek(time);
    }
    dirty=true;
  }
  function describe(s){
    const t=s.t,at=key=>cues[key]!=null&&t>=cues[key]-1e-7;
    let title,text;
    if(at("lane")){
      title="On the lane";text="Friction starts changing the spin.";
    }else if(at("exit")){
      title=t>.005?"Free flight":"Fingers out";text="The hand no longer drives the ball.";
    }else if(view.lift.pads?.gap&&t>=-Math.abs(view.lift.pads.gap)-1e-8){
      const middle=view.lift.pads.gap>0;
      title=middle?"Middle out":"Ring out";
      text=(middle?"Ring":"Middle")+" finger finishes the roll.";
    }else if(at("thumb")||view.lift.noThumb&&at("load")){
      title="Finger lift";text=at("thumb")?"Thumb clear. The two fingers finish the roll.":"The fingertips turn the ball.";
    }else if(at("load")){
      title="Thumb in";text="Thumb drag opposes the finger pull.";
    }else{
      title="Downswing";text=view.lift.twoHanded?"The other hand supports the ball.":"The hand carries the ball into the lift.";
    }
    if(view.supportTime!=null&&Math.abs(t-view.supportTime)<.0015){
      title="Guide hand lifts";text="The bowling hand finishes the delivery.";
    }
    ui("time").textContent=signed(ms(t))+" ms";
    ui("phase").textContent=title;
    ui("explain").textContent=text;
    if(ui("contact").open){
      const u=clamp(1+t/view.lift.duration,0,1);
      ui("instant").value=t*1000;
      ui("instant").setAttribute("aria-valuetext",signed(Math.round(clamp(t,-view.lift.duration,0)*10000)/10)+" ms");
      ui("load-clock").setAttribute("transform","translate("+(3+214*u)+" 0)");
      ui("middle").textContent=Math.round(s.middle);
      ui("ring").textContent=Math.round(s.ring);
      ui("thumb").textContent=Math.round(s.drag);
      if(view.approach){
        ui("up").textContent=Math.round(view.approach.force(t)[1]);
        ui("carry").textContent=Math.round(view.approach.support(t)[1]);
      }
    }
    if(root.classList.contains("wide")){
      const rise=height(s.p);
      ui("height").textContent=(Math.abs(rise)<.0005?0:rise*100).toFixed(1);
      if(root.classList.contains("chart")){
        if(!profile)profile=heightGraph();
        ui("phase-dot").setAttribute("cx",106+980*t);
        ui("phase-dot").setAttribute("cy",60-profile*rise);
      }
    }
    ui("spin").textContent=Math.round(s.rpm);
    ui("torque").textContent=s.torque.toFixed(1);
    ui("scrub").value=t*1000;
    ui("scrub").setAttribute("aria-valuetext",signed(ms(t))+" milliseconds, "+title);
    for(const btn of ui("cues").children){
      const e=cues[btn.dataset.cue];
      const on=e!=null&&Math.abs(t-e)<.002;
      if(on)btn.setAttribute("aria-current","step");else btn.removeAttribute("aria-current");
    }
  }
  let frameWidth=1,profile;
  function height(p){
    return DeckContacts.laneHeight(LaneSpec,...p)-view.ball.radius;
  }
  function heightGraph(){
    const curve=at=>Array.from({length:151},(_,i)=>height(at(.002*i+start)));
    const y=curve(t=>view.sample(t).p);
    const usual=view.reference?curve(view.reference.position):[];
    const scale=51/Math.max(.1,...y,...usual);
    function plot(id,values){
      ui(id).setAttribute("d",values.length?"M"+values.map((v,i)=>
        (8+1.96*i).toFixed(2)+","+(60-scale*v).toFixed(2)).join(" L"):"");
    }
    plot("profile",y);plot("usual",usual);
    ui("compare-key").style.display=view.reference?"":"none";
    ui("trajectory").setAttribute("aria-label",view.reference?
      "Ball height. Dashed gold shows the usual grip, green shows this grip.":
      "Ball height from the downswing to the first roll");
    return scale;
  }
  function resize(){
    if(!active)return;
    if(film.active){film.resize();return;}
    const r=orbit.getBoundingClientRect(),w=window.innerWidth,h=window.innerHeight;
    frameWidth=r.width/h;
    const band=Math.min(r.width/(r.width<625?1.85:2.25),r.height+52);
    orbit.style.setProperty("--band",band+"px");
    const below=(r.height-band)/2>169;
    root.classList.toggle("chart",below||r.width>=830&&r.height>=346);
    root.classList.toggle("top-chart",!below);
    fill=Math.max(.1,Math.min(r.width/1.22,r.height)/h);
    camera.setViewOffset(w,h,w*.5-r.left-r.width*.5,h*.5-r.top-r.height*.5,w,h);
    dirty=true;
  }
  function aim(){
    root.classList.toggle("wide",ui("viewpoint").value==="wide");
    [yaw,pitch,zoom]=({side:[1.74,.16,.96],arm:[1.97,.09,1.04],wide:[Math.PI*.5,.12,1],lip:[0,0,1],bore:[0,0,1],bridge:[0,0,1],pads:[0,0,1],thumb:[1.93,.29,1.17],
      under:[.73,-.48,1.05],back:[.08,.27,.99],top:[Math.PI,1.22,.96]})[ui("viewpoint").value];
    dirty=true;
  }
  function render(t=now,s=view.sample(t)){
    if(!film.active)describe(s);
    hands.left.mesh.visible=hands.right.mesh.visible=false;
    arms.left.visible(false);arms.right.visible(false);
    const handFrame=arms[view.hand].pose(view,s);
    if(s.guide)arms[s.guide.hand].pose(view,s,true);
    alley.setBall(s.p,q.fromArray(s.q));alley.poseDeck();
    const x=s.p[0],y=s.p[1],z=s.p[2],side=view.hand==="left"?-1:1;
    cover.value.set(x,y,z,view.ball.radius);
    light.target.position.set(x,y,z);
    light.position.set(x+.53*side,y+1.38,z+.54);
    shade.position.set(x,.004,z);
    const follow=clamp(t/.11,0,1);
    const wide=!film.active&&root.classList.contains("wide");
    const width=Math.max(1.34,.148*view.speed+.43);
    // Leave room above the ball for the last bend of the fingers.
    const peel=T.MathUtils.smoothstep(t,-.044,.033)*(1-T.MathUtils.smoothstep(t,.043,.149));
    const armView=!film.active&&ui("viewpoint").value==="arm";
    const distance=armView?1.19/zoom:wide?width*1.02/zoom:(.57+.15*follow+.074*peel)/(film.active?.89:zoom);
    if(film.active){
      camera.clearViewOffset();
      camera.aspect=innerWidth/innerHeight;
      fill=Math.min(.98,camera.aspect/1.22);
    }
    // Locked to the foul line through the finger gap. Pan downlane
    // after 20 ms so the bounce stays visible at the end of the clip.
    const r=view.release,slide=clamp((t-.020)/.040,0,1);
    const pan=-.030+.020*slide*slide+Math.max(0,t-.060);
    const targetX=wide?r.x+r.vx*pan:x;
    const targetY=armView?y+.177:wide?r.y+.055:y+.012-.006*follow+.062*peel;
    const targetZ=wide?r.z+r.vz*pan:z+.032+.029*follow;
    const viewYaw=film.active?1.81:yaw;
    const el=Math.max(film.active?.19:pitch,Math.asin(clamp((.026-targetY)/distance,-.95,.95)));
    const horizontal=distance*Math.cos(el);
    camera.position.set(targetX+side*horizontal*Math.sin(viewYaw),targetY+distance*Math.sin(el),targetZ+horizontal*Math.cos(viewYaw));
    camera.fov=2*Math.atan(wide?.5/(1.02*frameWidth):.315/fill)*180/Math.PI;
    camera.updateProjectionMatrix();
    let focusAt=distance-.048;
    const angle=ui("viewpoint").value;
    if(!film.active&&inspector.draw(view,s,camera,{angle,yaw,pitch,zoom,fill,handFrame,
      geometry:arms[view.hand].mesh.geometry,guide:s.guide?arms[s.guide.hand]:null})){
      dirty=false;return;
    }
    if(!film.active&&(angle==="lip"||angle==="pads")){
      const shot=(angle==="pads"?pads:detail)(s.p,t,yaw,pitch,zoom);
      camera.position.fromArray(shot.position);
      camera.lookAt(...shot.target);
      focusAt=shot.focus;
    }else camera.lookAt(targetX,targetY,targetZ);
    const shadows=renderer.shadowMap.enabled;
    try{
      renderer.shadowMap.enabled=false;
      const reflection=glove.sample(renderer,s.p);
      renderer.shadowMap.enabled=true;
      alley.withGlove(reflection,side,()=>
        alley.drawFloor(renderer,camera,()=>lens.draw(scene,camera,focusAt)));
    }finally{renderer.shadowMap.enabled=shadows;}
    dirty=false;
  }
  function playbackWindow(){
    return ui("loop").getAttribute("aria-pressed")==="true"?
      [Math.max(start,(view.thumb??-.024)-.046),.074]:[start,end];
  }
  ui("loop").onclick=()=>{
    const on=ui("loop").getAttribute("aria-pressed")!=="true";
    ui("loop").setAttribute("aria-pressed",String(on));
    if(playing)play(true);
  };
  function play(go){
    playing=go;
    const [first,last]=playbackWindow();
    if(go&&(now>=last||now<first))now=first;
    ui("play").textContent=go?"Pause":"Play";
    ui("play").setAttribute("aria-pressed",String(go));
    loop=0;
  }
  function seek(t){
    play(false);
    now=clamp(t,start,end);dirty=true;
  }
  const film=followShot(T,{renderer,scene,alley,audio,handFrame:render,finish(){
    restorePins();resize();dirty=true;
    ui("follow").focus({preventScroll:true});
  }});
  ui("actions").onpointerdown=e=>e.stopPropagation();
  function matchesGame(){
    return view.hand===source.hand&&JSON.stringify(view.ball.choice)===JSON.stringify(source.ball.choice);
  }
  ui("use").onclick=()=>{
    if(view.tracked||!source.ready)return;
    if(!matchesGame()){
      config.ball=source.ball.choice;
      config.pattern=source.pattern;
      config.hand=source.hand;
      config.weight=source.ball.choice.weight;
      rebuild();
      return;
    }
    const style=ui("style").value;
    close();
    queueShot(view,config,style);
  };
  ui("follow").onclick=()=>{play(false);film.open(view,lens);};
  function draw(dt){
    if(film.active){film.draw(dt);return;}
    if(playing){
      const [first,last]=playbackWindow();
      if(now>=last){
        if((loop+=dt)>.7){now=first;loop=0;}
      }else now=Math.min(last,now+dt*Number(ui("rate").value));
      dirty=true;
    }
    if(dirty)render();
  }
  function adjust(on){
    root.classList.toggle("adjusting",on);
    ui("adjust").setAttribute("aria-expanded",String(on));
    if(on)ui("style").focus();
  }
  function open(example=null){
    if(active)return;
    source=setup();
    if(!source)return;
    arms||={left:studyArm(T,scene,"left",cover),right:studyArm(T,scene,"right",cover)};
    lens||=closeLens(T,renderer);
    glove||=gloveReflection(T,arms);
    active=true;focus=document.activeElement;
    root.hidden=false;document.body.classList.add("studying");
    ui("rack").value="";
    config={hand:source.hand,weight:source.ball.choice.weight,ball:source.ball.choice,loft:7,pattern:source.pattern};
    lastOption.hidden=lastOption.disabled=!source.tracked;
    if(source.queued){
      config={...source.queued.config};
      ui("rack").value=config.rack?.join("-")||"";
      ui("style").value=source.queued.style;
      rebuild();seek(view.thumb==null?-.02:view.thumb*.59);
    }else if(example instanceof URLSearchParams&&["same","fixed"].includes(example.get("model"))){
      // Open a walkthrough example on its own 15 lb hybrid and house
      // pattern. Leave the player's hand, equipment and oil untouched.
      const read=(name,fallback,lo,hi)=>{
        const value=example.get(name);
        return value&&/^-?\d+$/.test(value)?clamp(Number(value),lo,hi):fallback;
      };
      const sameSwing=example.get("model")==="same";
      config={...config,...balanced,...presets.smooth,hand:"right",ball:Balls.DEFAULT,
        weight:15,pattern:"house",sameSwing,lead:read("lead",29,10,50),gap:read("gap",0,-10,10)};
      ui("style").value=lastStyle="smooth";
      ui("viewpoint").value=sameSwing?"wide":"under";
      rebuild();seek(view.thumb*.59);
    }else choose(source.tracked?"tracked":lastStyle);
    if(example instanceof URLSearchParams&&Array.from(ui("viewpoint").options,o=>o.value).includes(example.get("camera")))
      ui("viewpoint").value=example.get("camera");
    if(example instanceof URLSearchParams&&example.has("loop"))
      ui("loop").setAttribute("aria-pressed",String(example.get("loop")==="release"));
    inspector.open(example);
    resize();aim();ui("close").focus({preventScroll:true});
    if(!matchMedia("(prefers-reduced-motion: reduce)").matches){
      now=-.065;play(true);
    }
  }
  function close(){
    if(!active)return;
    film.close();play(false);active=false;drag=null;adjust(false);
    lens.release();glove.release();inspector.close();
    arms.left.visible(false);arms.right.visible(false);
    hands.left.mesh.visible=hands.right.mesh.visible=false;
    root.hidden=true;document.body.classList.remove("studying");
    restore();focus?.focus?.({preventScroll:true});
  }
  function magnify(by){zoom=clamp(zoom*by,.55,1.75);dirty=true;}
  ui("zoom-in").onclick=()=>magnify(1.16);
  ui("zoom-out").onclick=()=>magnify(1/1.16);
  ui("viewpoint").onchange=()=>{aim();inspector.show();};
  ui("play").onclick=()=>play(!playing);
  ui("scrub").oninput=e=>seek(Number(e.target.value)/1000);
  ui("close").onclick=close;
  ui("adjust").onclick=()=>adjust(true);ui("done").onclick=()=>adjust(false);
  orbit.onwheel=e=>{e.preventDefault();magnify(Math.exp(-e.deltaY*.0011));};
  orbit.onpointerdown=e=>{
    if(root.classList.contains("adjusting")){adjust(false);return;}
    if(!e.isPrimary||e.button!==0)return;
    drag={x:e.clientX,y:e.clientY,yaw,pitch,id:e.pointerId};
    orbit.setPointerCapture(e.pointerId);
  };
  orbit.onpointermove=e=>{
    if(drag?.id!==e.pointerId)return;
    yaw=drag.yaw-(e.clientX-drag.x)*.009;
    pitch=clamp(drag.pitch+(e.clientY-drag.y)*.008,-1.37,1.51);
    dirty=true;
  };
  orbit.onlostpointercapture=()=>{drag=null;};
  window.addEventListener("resize",resize);
  window.addEventListener("keydown",e=>{
    if(!active||e.altKey||e.metaKey||e.ctrlKey)return;
    if(film.active){film.key(e);return;}
    if(e.key==="Escape"){
      if(root.classList.contains("adjusting"))adjust(false);else close();
    }else if(e.key===" "&&!e.target.matches("select")){
      e.preventDefault();if(!e.repeat)play(!playing);
    }else if(!e.target.matches("input,select")&&["ArrowRight","ArrowLeft"].includes(e.key)){
      e.preventDefault();seek(now+(e.key==="ArrowRight"?1:-1)*(e.shiftKey?.01:.001));
    }
  });
  return {open,close,draw,seek,resize,film,get active(){return active;},get time(){return now;},get view(){return view;}};
}
