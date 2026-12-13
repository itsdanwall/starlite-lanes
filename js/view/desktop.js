// Keep the live lane clear. Settings and precise shot inputs open on
// demand, and the very same canvases feed both the room and the dialog.
export function desktopControls(T,{panels,alley,camera,canvas,venue,canInspect}){
  const el=id=>document.getElementById(id);
  const drawer=el("setup-sheet"),fine=el("fine"),dialog=el("monitor");
  el("house-name").textContent=venue.name;
  el("house-town").textContent=venue.city;
  document.title=venue.name+" · Bowling";
  function toggle(sheet,value){
    const btn=el(sheet===drawer?"setup-open":"tune");
    sheet.hidden=!value;
    btn.setAttribute("aria-expanded",String(!!value));
    if(value){
      toggle(sheet===drawer?fine:drawer,false);
      sheet.scrollTop=0;
    }
  }
  function close(){
    toggle(drawer,false);toggle(fine,false);
    if(dialog.open)dialog.close();
  }
  el("setup-open").onclick=()=>toggle(drawer,drawer.hidden);
  el("setup-close").onclick=()=>{toggle(drawer,false);el("setup-open").focus();};
  el("tune").onclick=()=>toggle(fine,fine.hidden);
  el("fine-close").onclick=()=>{toggle(fine,false);el("tune").focus();};
  document.addEventListener("pointerdown",e=>{
    if(!e.target.closest("#setup-sheet,#setup-open,#enter-vr"))toggle(drawer,false);
    if(!e.target.closest("#fine,#tune"))toggle(fine,false);
  },true);
  function inspect(score=false){
    if(!canInspect())return;
    toggle(drawer,false);toggle(fine,false);
    const pic=(score?panels.score:panels.stats).canvas;
    pic.setAttribute("aria-label",score?"Live scoreboard":"Live shot advice and oil map");
    el("monitor-content").replaceChildren(pic);
    el("card-tab").setAttribute("aria-pressed",String(!score));
    el("score-tab").setAttribute("aria-pressed",String(score));
    dialog.classList.toggle("wide",score);
    if(!dialog.open)dialog.showModal();
  }
  el("shot-card").onclick=el("card-tab").onclick=()=>inspect();
  el("score-tab").onclick=()=>inspect(true);
  el("shut-monitor").onclick=()=>dialog.close();
  dialog.addEventListener("click",e=>{
    const r=dialog.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom){
      if(e.target===dialog)dialog.close();
    }
  });
  // A tap enlarges only the monitor under the pointer. A drag still
  // controls free look regardless of where that gesture began.
  let down;
  const ray=new T.Raycaster(),point=new T.Vector2();
  canvas.addEventListener("pointerdown",e=>{
    if(e.isPrimary&&e.button===0)down={x:e.clientX,y:e.clientY,id:e.pointerId,inspect:canInspect()};
  });
  canvas.addEventListener("pointerup",e=>{
    if(!down?.inspect||e.pointerId!==down.id)return;
    const motion=Math.hypot(e.clientX-down.x,e.clientY-down.y);
    down=null;
    if(motion>4||!canInspect())return;
    const box=canvas.getBoundingClientRect();
    point.set(2*(e.clientX-box.left)/box.width-1,1-2*(e.clientY-box.top)/box.height);
    ray.setFromCamera(point,camera);
    const first=ray.intersectObjects([alley.statsScreen,alley.scoreScreen],false)[0];
    if(first)inspect(first.object===alley.scoreScreen);
  });
  function key(e){
    if(dialog.open){
      if(e.key==="i"||e.key==="I")dialog.close();
      return true;
    }
    if(e.key==="Escape"&&(!fine.hidden||!drawer.hidden)){
      close();return true;
    }
    if(!e.metaKey&&!e.ctrlKey&&!e.altKey&&!e.repeat&&!e.target.matches("input,select")&&e.key.toLowerCase()==="i"){
      inspect();return true;
    }
    return false;
  }
  function ball(look,surface){
    // Use the actual poured cover for this player's small swatch.
    const icon=el("ball-icon"),swatch=document.createElement("canvas");
    swatch.width=swatch.height=96;
    swatch.getContext("2d").drawImage(surface,0,0,surface.width*.47,surface.height,0,0,96,96);
    icon.style.setProperty("--resin","url("+swatch.toDataURL()+")");
    icon.style.setProperty("--swirl",look.swirl);
    icon.style.setProperty("--base",look.base);
  }
  let last="";
  function state(phase){
    if(phase===last)return;
    last=phase;
    const button=el("throw");
    button.disabled=phase!=="ready";
    const text={rolling:"Rolling",machine:"Resetting",over:"Game over"}[phase]||"Throw";
    button.firstChild.textContent=text+" ";
    button.querySelector("span").hidden=button.disabled;
  }
  return {key,ball,close,state,setup:()=>toggle(drawer,true)};
}
