import { fabric } from "./grip-light.js";
import { buildHand } from "./hand.js";
// The inspection lens can see past the usual VR wrist fade. Sweep an
// cloth sleeve around the same wrist and elbow used by the anatomy view.
// Parallel transport keeps the fabric stable through vertical.
let jersey;
function weave(T){
  const c=document.createElement("canvas");
  c.width=512;c.height=1536;
  const g=c.getContext("2d");
  g.fillStyle="#414957";g.fillRect(0,0,c.width,c.height);
  g.fillStyle="#2e3540";g.fillRect(118,0,154,c.height);
  const stitch=(x,y,w,h,color)=>{g.fillStyle=color;g.fillRect(x,y,w,h);};
  for(const u of [117,275]){
    stitch(u,0,6,c.height,"#1d2730");
    stitch(u+6,0,2,c.height,"#7b8182");
    for(let i=0;i<c.height;i+=10)stitch(u+2,i,1,6,"#a9a497");
  }
  // The cuff is attached to the forearm. It can hinge at the wrist as
  // the palm rotates over the top quadrant of the ball.
  stitch(0,0,512,91,"#151924");
  stitch(0,15,512,61,"#24252a");
  stitch(0,27,512,31,"#744325");
  stitch(0,30,512,23,"#ae6834");
  for(let x=0;x<512;x+=9)for(const y of [19,70])stitch(x,y,5,1,"#b2a387");
  for(const x of [80,326]){
    stitch(x,9,82,69,"#1c1c23");stitch(x+3,12,76,63,"#ddbf94");
    stitch(x+5,14,72,59,"#222832");
    g.save();g.translate(x+41,42);g.scale(1,-1);
    g.font="bold italic 32px Georgia,serif";g.fillStyle="#dec9a9";g.textAlign="center";
    g.fillText("SL",0,10);g.restore();
  }
  for(const [y,h,color] of [[96,9,"#202337"],[105,4,"#696a6f"],[122,14,"#a66739"],
    [144,3,"#cbbd9d"],[547,30,"#2b323a"],[581,10,"#bf824b"],[596,7,"#bf824b"]]){
    stitch(0,y,c.width,h,color);
  }
  const image=g.getImageData(0,0,c.width,c.height),d=image.data;
  let state=19851;
  for(let i=0;i<d.length;i+=4){
    state=(Math.imul(state,1664525)+1013904223)>>>0;
    const y=i>>11,x=(i>>2)&511;
    const rib=Math.cos(x*1.57+.8*Math.sin(y*.75))*(y<97?11:4);
    const grain=(state/4294967296-.5)*29+rib;
    for(let k=0;k<3;k++)d[i+k]+=grain;
  }
  g.putImageData(image,0,0);
  const map=new T.CanvasTexture(c);
  map.colorSpace=T.SRGBColorSpace;map.anisotropy=4;
  return new T.MeshStandardMaterial({map,vertexColors:true,roughness:.86});
}

export function studyArm(T,scene,side,ball){
  const s=side==="left"?-1:1;
  jersey||=weave(T);
  const glove=buildHand(T,side,true),mesh=glove.mesh;
  mesh.material=fabric(mesh.material,ball,true);
  const geo=new T.BufferGeometry();
  const samples=32;
  // Arc distance from the strap, radius across and radius front-back.
  const rings=[[0,.018,.030],[.003,.026,.036],[.007,.029,.039],
    [.009,.030,.040],[.012,.029,.039],[.022,.029,.039],[.034,.029,.039],
    [.039,.030,.040],[.043,.029,.039],[.046,.028,.037],[.048,.031,.039],[.053,.032,.041],
    [.058,.033,.04],[.068,.035,.042],[.083,.036,.043],[.099,.038,.044],
    [.12,.04,.045],[.14,.045,.047],[.158,.048,.049],[.17,.05,.051],
    [.196,.052,.054],[.22,.054,.056],[.244,.053,.054],[.267,.052,.053],
    [.29,.051,.052],[.313,.052,.052],[.338,.055,.054],[.38,.058,.057],
    [.433,.063,.058],[.508,.066,.067],[.61,.071,.074],[.75,.082,.088]];
  const n=(samples+1)*rings.length;
  const verts=new T.BufferAttribute(new Float32Array(3*n),3);
  const index=[],color=[],uv=[],ca=[],sa=[];
  for(let j=0;j<=samples;j++){
    ca.push(Math.cos(Math.PI*2*j/samples));sa.push(Math.sin(Math.PI*2*j/samples));
  }
  rings.forEach(([d],k)=>{
    for(let j=0;j<=samples;j++){
      const i=k*(samples+1)+j;
      if(j&&k)index.push(i-samples-2,i-samples-1,i,i-samples-2,i,i-1);
      uv.push(j/samples,1-d/.75);
      const shade=(k<3?.53+.19*k:1)*(.87+.12*ca[j])*(1-.77*Math.max(0,(d-.43)/.32));
      color.push(shade,shade,shade);
    }
  });
  geo.setIndex(index);geo.setAttribute("position",verts);
  geo.setAttribute("color",new T.Float32BufferAttribute(color,3));
  geo.setAttribute("uv",new T.Float32BufferAttribute(uv,2));
  const tube=new T.Mesh(geo,fabric(jersey,ball,false));
  tube.receiveShadow=tube.castShadow=mesh.receiveShadow=mesh.castShadow=true;
  tube.frustumCulled=false;mesh.layers.set(3);tube.layers.set(3);
  scene.add(mesh,tube);
  const centre=new T.Vector3(),basis=new T.Vector3(),v=new T.Vector3(),last=new T.Vector3(),
    a=new T.Vector3(),b=new T.Vector3(),dir=new T.Vector3(),elbow=new T.Vector3(),up=new T.Vector3();
  const change=new T.Quaternion(),identity=new T.Quaternion();
  function visible(value){tube.visible=mesh.visible=value;}
  visible(false);
  function pose(view,sample,guide=false){
    const {t}=sample;
    visible(true);
    if(guide){
      mesh.position.fromArray(sample.guide.p);mesh.quaternion.fromArray(sample.guide.q);
    }else{
      mesh.position.fromArray(sample.handP);mesh.quaternion.fromArray(sample.handQ);
    }
    const frame=glove.inspect(view,sample,guide);
    if(frame){
      centre.fromArray(frame.wrist).multiplyScalar(.001);
      basis.fromArray(frame.up);
      a.fromArray(frame.across);
    }else{
      centre.set(.008,.039,.002);basis.set(0,1,0);a.set(1,0,0);
    }
    centre.x*=s;basis.x*=s;a.x*=s;a.multiplyScalar(s);
    centre.applyQuaternion(mesh.quaternion).add(mesh.position);
    basis.applyQuaternion(mesh.quaternion);
    a.applyQuaternion(mesh.quaternion);
    last.copy(basis);
    // Aim back up the arm from the wrist joint. The palm can finish
    // over the cover while the forearm still trails the moving ball.
    const swing=frame&&ArmAnatomy.swingAxes(view,sample,frame);
    if(swing){
      const forward=(target,direction)=>{
        target.fromArray(direction);
        target.x*=s;
        target.applyQuaternion(mesh.quaternion);
      };
      forward(elbow,swing.proximal);
      forward(up,swing.upper);
    }else{
      // Only the bowling arm has a skeleton. The off hand is a guide.
      const sway=T.MathUtils.clamp(t*8,-.63,1.01);
      elbow.set(s*.51,.93,.38).normalize();
      const turn=basis.angleTo(elbow);
      if(turn>1.36){
        change.setFromUnitVectors(basis,elbow);
        change.slerp(identity,1-1.36/turn);
        elbow.copy(basis).applyQuaternion(change);
      }
      up.set(-.06*s,1,.47+sway*.42).normalize();
    }
    const load=swing?Math.tanh(sample.pull/150):0;
    rings.forEach(([d,rx,rz],k)=>{
      dir.copy(basis).lerp(elbow,T.MathUtils.smoothstep(d,0,.059))
        .lerp(up,T.MathUtils.smoothstep(d,.217,.313)).normalize();
      const segment=k?d-rings[k-1][0]:0;
      centre.addScaledVector(last,.5*segment).addScaledVector(dir,.5*segment);
      change.setFromUnitVectors(last,dir);a.applyQuaternion(change);
      b.crossVectors(dir,a);last.copy(dir);
      const tight=T.MathUtils.smoothstep(d,.06,.18)*(1-T.MathUtils.smoothstep(d,.19,.255));
      const twist=swing?(.5*Math.PI+swing.pronation)*s*T.MathUtils.smoothstep(d,.016,.258):0;
      const sin=Math.sin(twist),cos=Math.cos(twist);
      for(let j=0;j<=samples;j++){
        const wave=1+.019*Math.sin(107*d+4*ca[j])+.009*Math.sin(245*d-5*sa[j]);
        const x=rx*wave*ca[j]*(1+.04*load*tight),z=rz*wave*sa[j];
        v.copy(centre).addScaledVector(a,x*cos-z*sin).addScaledVector(b,z*cos+x*sin);
        verts.setXYZ(k*(samples+1)+j,v.x,v.y,v.z);
      }
    });
    verts.needsUpdate=true;geo.computeVertexNormals();
    return frame;
  }
  return {mesh,tube,pose,visible};
}
