// One welded, articulated glove. All poses have the same topology. The wrist
// and grip use WebXR metres, +X out of a right hand, -Y towards the fingers.
// Source and binding are in tools/rolling-models.py and tools/hand-rig.py.
import { cloth,cuffEnd,rest,steps,movingTail,trackedArm } from "./arm.js";
import { binary } from "./assets.js";
const [skin,map]=await Promise.all([binary("glove.bin"),binary("hand-rig.bin")]);
let joints,leather,nearby;

// Approximate the light lost to the ball at the vertices, shared by
// both head-mounted views. No depth capture or shadow texture needed.
function gloveLight(T,material) {
  nearby=new T.Vector4();
  material.onBeforeCompile=shader=>{
    shader.uniforms.nearby={value:nearby};
    shader.vertexShader="uniform vec4 nearby; varying vec3 textile;\n"+
      shader.vertexShader.replace("#include <project_vertex>",`
        #include <project_vertex>
        vec3 p=cameraPosition+transpose(mat3(viewMatrix))*mvPosition.xyz;
        vec3 n=inverseTransformDirection(transformedNormal,viewMatrix);
        vec3 offset=nearby.xyz-p;
        float d=max(.001,length(offset));
        float solid=nearby.w/d;
        float shade=saturate(dot(offset,n)/d*.72+.28)*solid*solid;
        float gap=1.-smoothstep(.001,.021,d-nearby.w);
        float edge=1.-saturate(dot(normalize(transformedNormal),normalize(-mvPosition.xyz)));
        textile=vec3(shade,gap*step(.01,nearby.w),edge*edge*edge);
      `);
    shader.fragmentShader="varying vec3 textile;\n"+
      shader.fragmentShader.replace("#include <opaque_fragment>",`
        outgoingLight*=vec3(.97,.89,.81);
        outgoingLight+=vec3(.0065,.0055,.0047)+.019*textile.z;
        outgoingLight*=1.-.59*saturate(textile.x)-.26*textile.y;
        #include <opaque_fragment>
      `);
  };
}

function panels(T){
  const c=document.createElement("canvas");
  c.width=c.height=1024;
  const g=c.getContext("2d");
  const box=(x,y,w,h,color,r=0)=>{
    g.fillStyle=color;g.beginPath();g.roundRect(x,y,w,h,r);g.fill();
  };
  const stitch=(d,width,color,dash=[])=>{
    g.strokeStyle=color;g.lineWidth=width;g.setLineDash(dash);g.stroke(new Path2D(d));g.setLineDash([]);
  };
  box(0,0,1024,1024,"#242c36");
  const back="M54 23 L470 23 L456 398 Q386 400 365 424 Q242 511 130 411 Q81 375 54 23Z";
  g.fillStyle="#485467";g.fill(new Path2D(back));
  stitch(back,12,"#121924");stitch(back,4,"#5c697a");stitch(back,2,"#c3bfad",[7,5]);
  const trim="M90 297 Q169 380 236 338 T428 250";
  stitch(trim,24,"#131a22");stitch(trim,12,"#b97440");stitch(trim,3,"#e8a96d");
  stitch("M87 327 Q169 409 238 366 T444 274",3,"#98a0a3",[6,5]);
  for(let i=0;i<4;i++){
    const x=[131,211,299,383][i];
    const y=[518,532,505,453][i];
    box(x-34,y-75,68,300,"#141e28",28);
    box(x-31,y-71,62,293,"#384353",28);
    for(let j=0;j<4;j++){
      box(x-28,y+j*12,56,7,"#202832",4);
      box(x-26,y+j*12,52,2,"#636974",1);
    }
    for(let a=0;a<3;a++)for(let b=0;b<5;b++){
      box(x-18+a*15,y-49+b*13,7,8,"#798187",4);
      box(x-18+a*15,y-49+b*13,7,6,"#0c1116",4);
    }
    stitch("M"+(x-25)+" "+(y+50)+"v120",2,"#a7a49a",[6,4]);
  }
  // Debossed ventilation and stitched wrist band. Right half is wrapped.
  for(let j=0;j<7;j++)for(let i=0;i<10;i++){
    const x=151+i*20+(j%2)*10,y=167+j*17;
    box(x,y,8,9,"#858994",4);box(x,y,8,7,"#191e26",4);
  }
  box(512,0,512,1024,"#202631");
  for(let i=0;i<512;i+=4)box(512+i,0,1,1024,"#373b46");
  box(512,114,512,388,"#151b21");
  box(512,137,512,339,"#343943");
  for(const y of [158,451])stitch("M512 "+y+"h512",4,"#a4a295",[6,4]);
  box(512,238,512,128,"#975330");
  box(512,254,512,96,"#c1793d");
  box(715,163,106,270,"#151821",12);box(718,172,100,250,"#d6c5a7",13);
  box(721,181,94,233,"#21262e",13);
  cloth(g);
  g.translate(768,294);g.scale(.63,-2.08);
  g.fillStyle="#dfc9a0";
  g.textAlign="center";g.textBaseline="middle";g.font="bold italic 67px Georgia,serif";
  g.fillText("SL",0,0);
  const pixels=g.getImageData(0,0,1024,1024);
  let seed=1325;
  for(let i=0;i<pixels.data.length;i+=4) {
    seed=(seed*1664525+1013904223)>>>0;
    const delta=((seed>>>24)/255-.5)*21;
    for(let k=0;k<3;k++)pixels.data[i+k]+=delta;
  }
  g.putImageData(pixels,0,0);
  const map=new T.CanvasTexture(c);map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  return new T.MeshStandardMaterial({map,roughness:.78,vertexColors:true});
}

function fitGlove(T,attached=false) {
  const [n,m]=new Uint16Array(skin,0,2);
  const index=Array.from(new Uint16Array(skin,4,m*3));
  const read=i=>Array.from(new Int16Array(skin,4+6*m+6*n*i,n*3),x=>x*.00001);
  const open=read(4),uv=[],colors=[];
  for(let i=0;i<n;i++){
    const [x,y,z]=open.slice(i*3,i*3+3);
    uv.push(Math.max(.004,Math.min(.49,.25-z*3.96)),1-(.075-y)*4.5);
    const pad=.45+.55*Math.min(1,Math.max(0,.5+(x-Math.min(0,y+.06)*.25)*66));
    colors.push(pad,pad,pad);
  }
  function finish(g){
    g.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
    g.setAttribute("color",new T.Float32BufferAttribute(colors,3));
    return g;
  }
  if(attached){
    // The lab can show two hands. Each needs its own mutable skin.
    joints??=HandMotion.bind(map);
    if(n!==joints.n)throw Error("Hand topology differs from the release rig");
    const g=new T.BufferGeometry();
    g.setIndex(index);
    g.setAttribute("position",new T.Float32BufferAttribute(open,3).setUsage(T.DynamicDrawUsage));
    g.computeVertexNormals();
    g.attributes.normal.setUsage(T.DynamicDrawUsage);
    g.userData.glove=true;
    g.userData.relaxed=new Float32Array(open);
    g.userData.cupped=new Float32Array(read(5));
    return finish(g);
  }
  // Live VR keeps its baked grip poses and tracked sleeve.
  const poses=Array.from({length:6},(_,i)=>i===4?open:read(i));
  const rings=[[.039,.018,.030],[.043,.027,.037],[.046,.029,.038],
    [.048,.030,.039],[.05,.03,.039],[.051,.029,.038],
    [.083,.029,.037],[.084,.03,.038],[.087,.03,.038],
    [cuffEnd,.028,.035],...rest];
  const wrists=poses.map((p,i)=>FingerLift.wristFrame(i===5?0:i));
  rings.forEach(([y,rx,rz],j)=>{
    for(let i=0;i<=steps;i++){
      const a=(i/steps-.5)*2*Math.PI;
      const x=.008+rx*Math.cos(a),z=.002-rz*Math.sin(a);
      const k=uv.length/2;
      if(j && i) index.push(k-steps-2,k-steps-1,k,k-steps-2,k,k-1);
      const clothY=y<=cuffEnd?(y-.035)/.122:.463+(y-cuffEnd)*.761;
      uv.push(.501+i/steps*.498,1-clothY);
      const light=1-.23*T.MathUtils.smoothstep(y,.524,.77);
      colors.push(light,light,light);
      poses.forEach((p,j)=>{
        const {q,delta}=wrists[j];
        p.push(...Balls.rotate(q,[x,y,z]).map((v,k)=>v+delta[k]));
      });
    }
  });
  const shapes=poses.map(verts=>{
    const g=new T.BufferGeometry();
    g.setAttribute("position",new T.Float32BufferAttribute(verts,3));
    g.setIndex(index);g.computeVertexNormals();
    return g;
  });
  const g=shapes[0];
  for(const attr of ["position","normal"])g.morphAttributes[attr]=shapes.slice(1).map(s=>s.attributes[attr]);
  g.userData.arm={first:movingTail(T,g),wrists};
  return finish(g);
}

export function buildHand(T,side,attached=false) {
  if(!leather){leather=panels(T);gloveLight(T,leather);}
  const mesh=new T.Mesh(fitGlove(T,attached),leather);
  if(attached)mesh.frustumCulled=false;
  const rig=mesh.geometry.userData.arm;
  const sleeve=rig&&trackedArm(T,mesh,side,rig.first,rig.wrists);
  function dress(eye,look,cover,headRight){
    if(!mesh.visible||!sleeve)return;
    if(cover?.visible)nearby.set(cover.position.x,cover.position.y,cover.position.z,LaneSpec.BALL_RADIUS);
    else nearby.w=0;
    sleeve(eye,look,cover,headRight);
  }
  if(side==="left")mesh.scale.x=-1;
  function pose(value,cup=0) {
    for(let i=0;i<4;i++)mesh.morphTargetInfluences[i]=(1-cup)*Math.max(0,1-Math.abs(value-i-1));
    mesh.morphTargetInfluences[4]=cup;
  }
  function inspect(view,s,guide){
    const g=mesh.geometry,pos=g.attributes.position,out=pos.array;
    let frame=null;
    if(guide){
      const {relaxed,cupped}=g.userData,k=s.guide.cup;
      for(let i=0;i<out.length;i++)out[i]=relaxed[i]+k*(cupped[i]-relaxed[i]);
    }else frame=joints.pose(view,s,out);
    pos.needsUpdate=true;g.computeVertexNormals();
    return frame;
  }
  const outward=new T.Vector3(),normal=new T.Vector3(),align=new T.Quaternion();
  // Project a nearby support grip onto the solid cover. Only the displayed
  // glove changes. Keep raw controller poses for tracking and launch.
  function support(centre){
    normal.fromArray(centre).multiplyScalar(-1).add(mesh.position);
    const d=normal.length();
    if(d<1e-5||d>=.222)return;
    normal.multiplyScalar(1/d);
    const fit=1-T.MathUtils.smoothstep(d,.167,.222);
    const cup=1-T.MathUtils.smoothstep(d,FingerLift.holdDistance+.006,.179);
    outward.set(side==="left"?-1:1,0,0).applyQuaternion(mesh.quaternion);
    align.setFromUnitVectors(outward,normal).multiply(mesh.quaternion);
    mesh.quaternion.slerp(align,fit);
    const contact=Math.max(d,FingerLift.guideDistance(cup));
    mesh.position.addScaledVector(normal,contact-d);
    pose(4,cup);
  }
  if(!attached)pose(4);
  return { mesh,pose,inspect,support,dress,setHolding(on,thumbUp) { pose(on ? (thumbUp?2:0):4); } };
}
