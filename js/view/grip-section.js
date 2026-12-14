// Cut the real drilled mesh through the thumb, or both finger shafts.
// In either plane the bevels, walls and blind floors form one contour.
function sectionBasis(T,sign,drilling,pair){
  if(pair){
    const a=Math.hypot(drilling.fingers,drilling.between);
    const up=new T.Vector3(Math.cos(a),drilling.fingers*Math.sin(a)/a,0).normalize();
    const out=new T.Vector3(0,0,1);
    return {up,out,front:new T.Vector3().crossVectors(out,up)};
  }
  const c=Math.cos(drilling.thumb),s=Math.sin(drilling.thumb);
  const out=new T.Vector3(c,-s,0),along=new T.Vector3(-s,-c,0);
  // Look perpendicular to the thumb's flexion plane as it clears.
  const bank=33*Math.PI/180;
  const up=along.clone().multiplyScalar(Math.cos(bank));
  up.z=-sign*Math.sin(bank);
  const front=new T.Vector3().crossVectors(out,up).multiplyScalar(-sign);
  return {out,up,front};
}

function sliceBall(T,mesh,{out,up,front}){
  const position=mesh.attributes.position,index=mesh.index.array;
  const point=i=>new T.Vector3().fromBufferAttribute(position,i);
  const edges=new Map(),points=new Map();
  // Vertices along the texture seam have two indices. Join intersections
  // in the plane to a precision well below the mesh's 0.01 mm grid.
  function intersection(i,j){
    const a=point(i),b=point(j);
    const u=a.dot(front),v=b.dot(front);
    if((u<0)===(v<0))return;
    a.lerp(b,u/(u-v));
    const p=new T.Vector2(a.dot(out),a.dot(up));
    const key=Math.round(p.x*1e8)+","+Math.round(p.y*1e8);
    if(!points.has(key)){points.set(key,p);edges.set(key,[]);}
    return key;
  }
  for(let i=0;i<index.length;i+=3){
    const a=index[i],b=index[i+1],c=index[i+2];
    const [x,y]=[intersection(a,b),intersection(b,c),intersection(c,a)].filter(Boolean);
    if(x!==y){edges.get(x).push(y);edges.get(y).push(x);}
  }
  const chain=[],start=points.keys().next().value;
  let current=start,previous;
  while(current&&chain.length<points.size){
    const pair=edges.get(current);
    if(pair.length!==2)break;
    chain.push(points.get(current));
    const next=pair[0]===previous?pair[1]:pair[0];
    previous=current;current=next;
    if(current===start)break;
  }
  if(!start||current!==start||chain.length!==points.size)
    throw Error("Unexpected topology in the drilled ball section");
  return chain;
}

// Fixed numerals are part of the cut surface. Flip the glyphs, but
// keep depth increasing into the ball when viewed on the left hand.
function labels(T,sign){
  const canvas=document.createElement("canvas");
  canvas.width=1536;canvas.height=128;
  const g=canvas.getContext("2d");
  g.fillStyle="white";g.textAlign="center";g.textBaseline="middle";
  for(let mm=0;mm<=60;mm+=10){
    g.save();
    g.translate((mm||4.3)*canvas.width/70,canvas.height/2);
    g.scale(sign,1);
    g.font=mm?"600 58px sans-serif":"500 44px sans-serif";
    g.fillText(mm||"mm",0,0);
    g.restore();
  }
  return new T.CanvasTexture(canvas);
}

function fingerLabels(T,sign){
  const canvas=document.createElement("canvas");
  canvas.width=1536;canvas.height=1024;
  const g=canvas.getContext("2d");
  g.translate(768,0);
  g.fillStyle="white";g.textAlign="center";g.textBaseline="middle";
  for(const side of [-1,1]){
    g.font="600 50px sans-serif";
    for(let mm=10;mm<=40;mm+=10)g.fillText(mm,side*510,mm*16);
    g.font="500 42px sans-serif";g.fillText("mm",side*510,46.4*16);
    g.font="600 54px sans-serif";
    g.fillText(side===sign?"MIDDLE":"RING",side*190,54*16);
  }
  return new T.CanvasTexture(canvas);
}

function cutFace(T,shell,sign,drilling,radius,pair){
  const basis=sectionBasis(T,sign,drilling,pair),{out,up,front}=basis;
  const points=sliceBall(T,shell.geometry,basis);
  const face=new T.Mesh(new T.ShapeGeometry(new T.Shape(points)),new T.ShaderMaterial({
    transparent:true,side:T.DoubleSide,depthWrite:pair,
    defines:pair?{FINGER_PAIR:1}:{},
    uniforms:{
      radius:{value:radius*1000},
      ink:{value:pair?fingerLabels(T,sign):labels(T,sign)},
      depth:{value:-1},ringDepth:{value:-1},hand:{value:sign},
      spacing:{value:Balls.fingerOffset(radius)*1000},
      bore:{value:radius*1000*Math.sin(pair?drilling.fingerHole:drilling.thumbHole)}
    },
    vertexShader:`
      varying vec2 section;
      void main(){
        section=position.xy*1000.;
        gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);
      }
    `,
    fragmentShader:`
      varying vec2 section;
      uniform float radius,bore,depth,ringDepth,hand,spacing;
      uniform sampler2D ink;
      void main(){
        // Short cuts every 5 mm from the pole. The lip of the bevel is
        // slightly below that pole. The pad readout uses radial distance.
        #ifdef FINGER_PAIR
          // Map the radial readout to its height along each parallel bore.
          float x=radius-length(vec2(spacing,max(0.,section.y)));
          float lateral=abs(section.x)-spacing;
          float y=abs(lateral)-bore;
          float outside=step(0.,lateral);
          float middle=step(0.,section.x*hand);
          float value=mix(ringDepth,depth,middle);
          float extent=44.;
          vec3 accent=mix(vec3(1.,.41,.085),vec3(.06,1.,.7),middle);
          float number=texture2D(ink,vec2(.5+section.x/96.,1.-x/64.)).a;
        #else
          float x=radius-section.x,y=abs(section.y)-bore;
          float outside=step(section.y,0.);
          float value=depth;
          float extent=62.;
          vec3 accent=vec3(1.,.58,.15);
          float number=texture2D(ink,vec2(x/70.,(10.4+section.y+bore)/5.83)).a;
        #endif
        float soft=max(.075,fwidth(x));
        float tick=abs(mod(x+2.5,5.)-2.5);
        float tall=1.-step(2.5,abs(mod(x+5.,10.)-5.));
        float h=2.+tall*2.;
        float ruler=(1.-smoothstep(.07,.07+soft,tick))*
          smoothstep(1.,1.+soft,y)*(1.-smoothstep(h+1.,h+1.+soft,y))*
          step(2.,x)*step(x,extent)*outside;
        float mark=1.-smoothstep(.18,.32+soft,abs(x-value));
        mark*=smoothstep(.1,.45,y)*(1.-smoothstep(4.95,5.25,y))*
          outside*smoothstep(-.4,.4,value);
        float dotTip=length(vec2(x-value,y-.62));
        mark=max(mark,(1.-smoothstep(.48,.8+soft,dotTip))*outside*step(.01,value));
        #ifdef FINGER_PAIR
          float lane=step(0.,lateral)*step(.02,value);
          float cursor=abs(x-value)-.72*clamp(1.-abs(y-2.)/2.,0.,1.);
          mark=max(mark,lane*(1.-smoothstep(.15,.45+soft,cursor))*
            smoothstep(0.,.4,y)*(1.-smoothstep(4.8,5.,y)));
        #endif
        float wall=1.-smoothstep(.02,.8,abs(y));
        float edge=1.-smoothstep(.15,1.1,abs(radius-length(section)));
        float side=1.-smoothstep(extent+5.,extent+7.,x);
        float edgeDepth=radius-length(section);
        float grain=fract(sin(dot(section,vec2(23.415,71.576)))*4251.3);
        float seam=1.-smoothstep(.12,.4,abs(edgeDepth-4.));
        vec3 base=mix(vec3(.006,.035,.059),vec3(.035,.211,.27),
          .12+.78*exp(-.055*abs(y))*side+.23*exp(-.06*edgeDepth)+.024*grain);
        base*=1.-.28*seam;
        float fade=1.-smoothstep(.35,1.15,soft);
        float glow=clamp(.40*edge+.35*wall*side+(.81*ruler+.94*number)*fade,0.,1.);
        vec3 surface=mix(base,vec3(.62,.92,.98),glow);
        #ifdef FINGER_PAIR
          surface=mix(surface,accent,number*fade*step(48.,x));
          gl_FragColor=vec4(mix(surface,accent,mark),1.);
        #else
          gl_FragColor=vec4(mix(surface,accent,mark),.85+.14*max(mark,glow));
        #endif
      }
    `
  }));
  face.renderOrder=2;
  face.name=pair?"Finger bore section":"Thumb bore section";
  const direction=pair?1:-sign;
  face.quaternion.setFromRotationMatrix(new T.Matrix4().makeBasis(out,up,front.clone().multiplyScalar(direction)));
  const basisRotation=new T.Quaternion().setFromRotationMatrix(
    new T.Matrix4().makeBasis(out.clone().multiplyScalar(direction),up,front));
  shell.add(face);
  return {face,basisRotation,pair,...basis};
}

// Lock the rim to the same screen point while the pad slides. Once
// outside, ease the rotation to a stop and follow the hand. This keeps
// the camera from spinning with a free ball or snapping at thumb exit.
export function gripSection(T,shell){
  const cuts=new Map(),axis=shell.material.uniforms.cut.value;
  const spin=new T.Quaternion(),local=new T.Quaternion(),eye=new T.Quaternion();
  const target=new T.Vector3(),localAxis=new T.Vector3(),orbit=new T.Euler(0,0,0,"YXZ");
  let active;
  function show(view,angle,sign,gaps){
    if(active)active.face.visible=false;
    active=null;
    axis.set(0,0,0);
    const pair=angle==="bridge";
    shell.material.depthWrite=pair;
    if(!pair&&angle!=="bore")return;
    const id=pair?2*sign:sign;
    if(!cuts.has(id))cuts.set(id,cutFace(T,shell,sign,Balls.DRILLING,view.ball.radius,pair));
    active=cuts.get(id);
    active.face.visible=true;
    const u=active.face.material.uniforms;
    u.depth.value=pair?-gaps[1]:view.thumb==null?-1:-gaps[0];
    u.ringDepth.value=-gaps[2];
    shell.material.uniforms.radial.value.copy(pair?active.up:active.out);
    shell.material.uniforms.floorDepth.value=pair?.0584:.0397;
    axis.copy(active.front);
  }
  function locate(view,s,camera,align,base,tip,{yaw,pitch,zoom,fill}){
    const pair=active.pair,exit=pair?0:view.thumb??-.029,dt=s.t-exit;
    const follow=T.MathUtils.smoothstep(dt,.003,.045);
    const widen=T.MathUtils.smoothstep(dt,0,.092);
    const frame=dt<=0?s:view.sample(exit+.011*Math.tanh(dt/.011));
    spin.fromArray(frame.q).multiply(align).multiply(active.basisRotation);
    const sign=view.hand==="left"?-1:1;
    target.set(pair?0:-sign*.002,-.007,0).applyQuaternion(spin);
    target.add(shell.position).addScaledVector(
      localAxis.copy(pair?active.up:active.out).applyQuaternion(shell.quaternion),view.ball.radius);
    target.lerp(base.lerp(tip,pair?.5:.57),!pair&&view.thumb==null?1:follow);
    // Stay on the open side when orbiting the section, even on a
    // long drag. Zoom changes the field of view for macro inspection.
    const limit=a=>1.32*Math.tanh(a/1.32);
    local.setFromEuler(orbit.set(-limit(pitch),limit(yaw),0));
    eye.copy(spin).multiply(local);
    const height=(pair?.137:.102)+.112*widen;
    camera.position.set(0,0,2.45*height).applyQuaternion(eye).add(target);
    camera.quaternion.copy(eye);
    camera.fov=2*Math.atan(.5/(2.45*zoom*fill))*180/Math.PI;
    camera.updateProjectionMatrix();
  }
  return {show,locate};
}
