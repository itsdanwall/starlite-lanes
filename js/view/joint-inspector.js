import { createAnatomy } from "./anatomy.js";

// Keep the live lane and its resources out of the anatomy scene. Download
// the skeleton only if someone opens a desktop inspection layer.
export function jointInspector(T,renderer,ui,refresh){
  const layer=ui("layer"),camera=ui("viewpoint"),outline=ui("outline");
  const panel=ui("joints"),key=ui("key"),pointer=ui("pointer"),loader=ui("loader");
  const jointButtons=Array.from(panel.querySelectorAll("button"));
  const thumb=[
    ["Base spread","Angle between the metacarpals of the thumb and index finger"],
    ["Knuckle","Bend at the metacarpophalangeal joint"],
    ["Tip joint","Bend at the interphalangeal joint"],
    ["Thumb pad","Nearest part of the thumb pad relative to the ball surface"]
  ];
  const pads=[
    ["Middle","Nearest part of the middle fingertip relative to the ball surface"],
    ["Ring","Nearest part of the ring fingertip relative to the ball surface"]
  ];
  const arm=[
    ["Wrist bend","Magnitude of the modeled wrist flexion or extension"],
    ["Forearm turn","Rotation from the thumb-up position"],
    ["Elbow bend","Estimated elbow flexion"]
  ];
  const keys={
    anatomy:'<span>Bone</span><span>Muscle</span><span>Tendon</span>',
    tendons:'<span>Flexor<i> · bends the tip</i></span><span>Extensor<i> · straightens it</i></span>',
    bones:'<span>Bone</span>'
  };
  // Short native option labels leave room for the playback area on phones.
  const full=new Map(),compact={tendons:"Tendons",glove:"Glove",bones:"Bones",thumb:"Thumb",lip:"Thumb tip",bore:"Thumb cut",bridge:"Finger cut",
    pads:"Fingertips",top:"Top",back:"Behind",arm:"Arm",side:"Side",wide:"Wide",under:"Fingers"};
  for(const option of [...layer.options,...camera.options])full.set(option,option.text);
  const narrow=matchMedia("(max-width:780px), (min-width:876px) and (max-width:1010px)");
  function labels(){
    for(const [option,name] of full){
      option.setAttribute("aria-label",name);
      option.text=narrow.matches&&compact[option.value]||name;
    }
  }
  labels();narrow.addEventListener("change",labels);

  let model,loading=false,active=false,selected=-1;
  function highlight(k){
    selected=k;
    jointButtons.forEach((btn,i)=>btn.setAttribute("aria-pressed",String(k===i)));
    pointer.setAttribute("hidden","");refresh();
  }
  for(const control of [outline,panel])control.onpointerdown=e=>e.stopPropagation();
  jointButtons.forEach((btn,i)=>btn.onclick=()=>highlight(i===selected?-1:i));
  outline.onclick=()=>{
    outline.setAttribute("aria-pressed",String(outline.getAttribute("aria-pressed")!=="true"));
    refresh();
  };
  function show(){
    const mode=layer.value,inspect=mode!=="glove",whole=camera.value==="arm";
    for(const [cut,lens] of [["bore","lip"],["bridge","pads"]]){
      camera.querySelector('[value="'+cut+'"]').hidden=!inspect;
      if(!inspect&&camera.value===cut)camera.value=lens;
    }
    const showJoints=inspect&&camera.value!=="wide",tips=camera.value==="pads"||camera.value==="bridge";
    outline.hidden=!inspect;
    key.hidden=!inspect||camera.value==="wide";
    key.dataset.layer=mode;
    key.innerHTML=keys[mode]||"";
    if(showJoints){
      ui("joint-title").textContent=whole?"Arm angles":tips?"Finger pads":"Thumb";
      const rows=whole?arm:tips?pads:thumb;
      jointButtons.forEach((btn,k)=>{
        btn.hidden=k>=rows.length;
        if(btn.hidden)return;
        btn.firstElementChild.textContent=rows[k][0];
        btn.title=rows[k][1];
      });
    }
    panel.hidden=!showJoints;
    loader.hidden=true;
    const close=showJoints&&!tips&&!whole&&(mode==="tendons"||camera.value==="lip");
    highlight(camera.value==="bore"?3:close?1:-1);
    if(inspect&&!model){
      loader.hidden=false;loader.textContent="Loading anatomy…";
      if(!loading){
        loading=true;
        createAnatomy(T,renderer).then(value=>{
          model=value;loader.hidden=true;
          if(active)refresh();
        }).catch(err=>{
          console.error(err);
          if(layer.value!=="glove"){
            layer.value="glove";show();
            loader.hidden=false;loader.textContent="Anatomy unavailable. Reopen the layer to retry.";
          }
        }).finally(()=>{loading=false;});
      }
    }
  }
  layer.onchange=show;
  const world=new T.Vector3(),orientation=new T.Quaternion();
  function locate(p,view,s,eye){
    world.fromArray(p).multiplyScalar(.001);
    if(view.hand==="left")world.x*=-1;
    world.applyQuaternion(orientation.fromArray(s.handQ));
    world.x+=s.handP[0];world.y+=s.handP[1];world.z+=s.handP[2];
    world.project(eye);
    const rect=ui("orbit").getBoundingClientRect();
    const x=(world.x+1)*.5*innerWidth-rect.left,y=(1-world.y)*.5*innerHeight-rect.top;
    if(x<0||y<0||x>rect.width||y>rect.height||Math.abs(world.z)>1){
      pointer.setAttribute("hidden","");return;
    }
    const button=jointButtons[selected].getBoundingClientRect();
    const right=button.left-rect.left-6,top=button.top-rect.top+button.height*.5;
    pointer.removeAttribute("hidden");
    pointer.firstElementChild.setAttribute("d",`M${right} ${top}h-16L${x} ${y}`);
    for(const c of pointer.querySelectorAll("circle")){
      c.setAttribute("cx",x);c.setAttribute("cy",y);
    }
  }
  function draw(view,s,eye,params){
    if(!model||layer.value==="glove")return false;
    const geometry=outline.getAttribute("aria-pressed")==="true"?params.geometry:null;
    const state=model.draw(view,s,eye,{...params,layer:layer.value,geometry});
    if(!panel.hidden){
      const {axes,hand,flex,bend,pronation,elbow}=state;
      const {dot,unit,mix}=ArmAnatomy.math;
      const angle=(a,b)=>Math.acos(Math.max(-1,Math.min(1,dot(unit(axes[a].x),unit(axes[b].x)))));
      const whole=params.angle==="arm",tips=params.angle==="pads"||params.angle==="bridge";
      const degrees=a=>Math.round(a*180/Math.PI)+"°";
      const gap=d=>{
        if(Math.abs(d)<.05)return "At rim";
        if(d>=99.95)return "Clear";
        return Math.abs(d).toFixed(1)+" mm "+(d>0?"out":"in");
      };
      const values=whole?[Math.abs(flex),Math.abs(Math.PI/2+pronation),bend].map(degrees):
        tips?hand.padGap.slice(1).map(gap):
        [degrees(angle(1,5)),degrees(angle(1,2)),degrees(angle(2,3)),view.thumb==null?"Open":gap(hand.padGap[0])];
      values.forEach((value,i)=>jointButtons[i].lastElementChild.textContent=value);
      if(selected>=0){
        const p=whole?[hand.q[0],mix(hand.q[0],elbow,.42),elbow][selected]:
          hand.q[tips?14+5*selected:selected+1];
        locate(p,view,s,eye);
      }
    }
    return true;
  }
  function open(example){
    active=true;
    if(example instanceof URLSearchParams){
      const requested=example.get("layer");
      if(["anatomy","tendons","bones","glove"].includes(requested))layer.value=requested;
      else if(example.has("model"))layer.value="glove";
    }
    show();
  }
  function close(){
    active=false;model?.release();pointer.setAttribute("hidden","");
  }
  return {open,draw,show,close};
}
