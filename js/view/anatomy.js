import { binary } from "./assets.js";
import { drilledBall } from "./cover.js";
import { anatomyLens } from "./anatomy-lens.js";
import { gripSection } from "./grip-section.js";

// Render the same drilled geometry as the live ball. The blue shell is
// optically thin so the thumb and both pads can be seen down each bore.
function glass(T){
  const mat=new T.ShaderMaterial({
    transparent:true,side:T.DoubleSide,depthWrite:false,vertexColors:true,
    uniforms:{cut:{value:new T.Vector3()},floorDepth:{value:.0397},
      radial:{value:new T.Vector3(Math.cos(Balls.DRILLING.thumb),-Math.sin(Balls.DRILLING.thumb),0)}},
    vertexShader:`
      varying vec3 surface,view,local;
      varying float liner;
      void main(){
        surface=normalMatrix*normal;
        vec4 v=modelViewMatrix*vec4(position,1.);
        view=-v.xyz;local=position;
        liner=1.-color.r;
        gl_Position=projectionMatrix*v;
      }
    `,
    fragmentShader:`
      uniform vec3 cut,radial;
      uniform float floorDepth;
      varying vec3 surface,view,local;
      varying float liner;
      void main(){
        if(dot(cut,local)>0.)discard;
        vec3 n=normalize(surface),v=normalize(view);
        float edge=pow(1.-abs(dot(n,v)),2.);
        float lip=1.-smoothstep(.0,.0023,abs(.1082-length(local)));
        vec3 r=reflect(-v,n);
        float glint=pow(max(0.,dot(r,normalize(vec3(-.45,.64,.65)))),55.);
        // Small studio reflections and a brighter bevel separate the
        // outer sphere from the three recessed shafts, even in profile.
        float panel=pow(max(0.,dot(r,normalize(vec3(.35,.77,.56)))),13.);
        panel*=1.-smoothstep(.035,.08,abs(r.y-.70+.11*r.x));
        float bounce=pow(max(0.,dot(r,normalize(vec3(.62,-.21,.73)))),19.);
        float rim=lip*liner;
        float high=edge*.75+glint*.48+rim+.24*panel+.085*bounce;
        vec3 c=mix(vec3(.025,.13,.19),vec3(.25,.71,.84),high);
        c=mix(c,vec3(.58,.84,.94),liner*.26+rim*.54+panel*.21);
        float opacity=.14+.28*liner+.55*high;
        gl_FragColor=vec4(c,clamp(opacity*(gl_FrontFacing?1.:.32),.0,.94));
        if(dot(cut,cut)>.5&&liner>.001&&dot(normalize(local),radial)>.92){
          // Light falls off inside the opened bore. Avoid a reflected
          // strip across the pad and the flat floor's shared normals.
          float fall=1.-smoothstep(floorDepth+.0003,.108,dot(local,radial));
          float border=pow(1.-clamp(abs(dot(local,cut))/.0127,0.,1.),2.);
          vec3 wall=mix(vec3(.012,.056,.084),vec3(.085,.22,.28),1.-fall);
          wall*=.62+.5*smoothstep(floorDepth,floorDepth+.0018,dot(local,radial));
          wall+=vec3(.13,.25,.33)*border+.35*rim;
          gl_FragColor=mix(gl_FragColor,vec4(wall,floorDepth>.05?1.:.89),liner);
        }
      }
    `
  });
  return new T.Mesh(drilledBall(T),mat);
}

export function skeleton(T,rig){
  const g=new T.BufferGeometry();
  const colour=new Float32Array(rig.position.length);
  const ivory=new T.Color(0xffe4bb);
  for(let i=0;i<rig.shade.length;i++){
    const s=rig.shade[i];
    colour[i*3]=ivory.r*s;colour[i*3+1]=ivory.g*s*s;colour[i*3+2]=ivory.b*s*s;
  }
  g.setAttribute("position",new T.BufferAttribute(rig.position,3));
  g.setAttribute("color",new T.BufferAttribute(colour,3));
  g.setIndex(new T.BufferAttribute(rig.index,1));
  const material=new T.MeshStandardMaterial({vertexColors:true,roughness:.63,side:T.DoubleSide});
  const mesh=new T.Mesh(g,material);
  mesh.frustumCulled=false;
  return mesh;
}

function outline(T){
  // The glove binding includes the soft pad beyond each terminal bone.
  // Use its real silhouette as a thin contour. Fade out at the wrist.
  const uniforms={wrist:{value:new T.Vector3()},up:{value:new T.Vector3()},
    ends:{value:Array.from({length:5},()=>new T.Vector3())}};
  const mat=new T.ShaderMaterial({
    transparent:true,depthWrite:false,uniforms,
    vertexShader:`
      uniform vec3 wrist,up,ends[5];
      varying vec3 surface,view;
      varying float strength;
      void main(){
        surface=normalMatrix*normal;
        vec4 v=modelViewMatrix*vec4(position,1.);
        view=-v.xyz;
        float dist=.12;
        for(int i=0;i<5;i++)dist=min(dist,length(position-ends[i]));
        strength=smoothstep(-.003,.042,dot(wrist-position,up))*(1.-.76*smoothstep(.03,.072,dist));
        gl_Position=projectionMatrix*v;
      }
    `,
    fragmentShader:`
      varying vec3 surface,view;
      varying float strength;
      void main(){
        float edge=1.-max(.0,dot(normalize(surface),normalize(view)));
        float weight=.024+.47*edge*edge*edge;
        gl_FragColor=vec4(vec3(.47,.74,.82),weight*strength);
      }
    `
  });
  const mesh=new T.Mesh(new T.BufferGeometry(),mat);
  mesh.renderOrder=4;mesh.frustumCulled=false;
  function draw(hand,geometry){
    mesh.visible=!!geometry;
    if(!geometry)return;
    mesh.geometry=geometry;
    uniforms.wrist.value.fromArray(hand.q[0]).multiplyScalar(.001);
    uniforms.up.value.fromArray(hand.up);
    uniforms.ends.value.forEach((v,i)=>v.fromArray(hand.q[4+i*5]).multiplyScalar(.001));
  }
  return {mesh,draw};
}

export function softTissue(T,tissue){
  const g=new T.BufferGeometry(),zone=new Float32Array(tissue.owner.length);
  const highlight={value:0};
  for(let i=0;i<zone.length;i++){
    const n=tissue.owner[i];
    zone[i]=n<2?n+1:tissue.spans[n].group===8?3:0;
  }
  g.setAttribute("position",new T.BufferAttribute(tissue.position,3));
  g.setAttribute("fibre",new T.BufferAttribute(tissue.fibre,4));
  g.setAttribute("route",new T.BufferAttribute(zone,1));
  g.setIndex(new T.BufferAttribute(tissue.index,1));
  const mat=new T.MeshStandardMaterial({roughness:.53,side:T.DoubleSide});
  mat.onBeforeCompile=shader=>{
    shader.uniforms.isolate=highlight;
    shader.vertexShader="attribute vec4 fibre; attribute float route; varying vec4 thread; varying float region;\n"+
      shader.vertexShader.replace("#include <begin_vertex>",`
        #include <begin_vertex>
        thread=fibre;
        region=route;
      `);
    shader.fragmentShader="varying vec4 thread; varying float region; uniform float isolate;\n"+
      shader.fragmentShader.replace("#include <color_fragment>",`
        #include <color_fragment>
        float theta=atan(thread.y,thread.x);
        float a=thread.z*.098;
        float tendon=smoothstep(.12,.98,thread.w);
        float wave=theta+.032*sin(a+3.*theta)+.019*sin(a*.72-5.*theta);
        float fade=1.-smoothstep(.012,.22,fwidth(theta));
        float strands=.14*cos(26.*wave)+.095*cos(49.*wave+.31*sin(a));
        float lightness=1.+strands*fade+.072*sin(7.*wave+.37);
        vec3 flesh=mix(vec3(.32,.042,.028),vec3(.62,.144,.076),.49+.33*cos(3.*theta+.26*a));
        vec3 cord=vec3(.55,.73,.76);
        if(region>2.5)cord=vec3(.35,.49,.52);
        if(region>.5&&region<2.5&&isolate>.5){
          cord=region<1.5?vec3(1.,.47,.075):vec3(.055,.93,.84);
          flesh=mix(flesh,cord*.61,.48);
          // Fine bands mark fixed material points as each cord glides.
          float tick=abs(fract(thread.z/15.)-.5)*15.;
          float band=1.-smoothstep(.25,.66+min(.5,fwidth(thread.z)),tick);
          cord=mix(cord,vec3(.99,.96,.84),.74*band);
        }
        diffuseColor.rgb=lightness*mix(flesh,cord,tendon);
      `);
  };
  const mesh=new T.Mesh(g,mat);
  mesh.frustumCulled=false;
  function draw(layer){
    const thumb=layer==="tendons";
    mesh.visible=layer!=="bones";
    highlight.value=+thumb;
    g.setDrawRange(0,thumb?tissue.spans[2].first:Infinity);
    if(!mesh.visible)return;
    g.attributes.position.needsUpdate=true;g.attributes.fibre.needsUpdate=true;
    g.computeVertexNormals();
  }
  return {mesh,draw};
}

export async function createAnatomy(T,renderer){
  const rig=ArmAnatomy.bind(await binary("arm-bones.bin"));
  const scene=new T.Scene(),lens=anatomyLens(T,renderer);
  const hand=new T.Group(),bones=skeleton(T,rig),shell=glass(T);
  const tissue=ArmTissue.create(),contour=outline(T),section=gripSection(T,shell);
  let soft;
  hand.add(bones,contour.mesh);
  scene.add(hand,shell);
  // A two-handed delivery has only one instrumented hand. Keep its
  // support visible as a subdued guide with the original timing.
  const other=[.24,.14].map(opacity=>{
    const material=new T.MeshStandardMaterial({color:0x83acb2,transparent:true,opacity,depthWrite:false});
    const m=new T.Mesh(new T.BufferGeometry(),material);
    m.matrixAutoUpdate=false;m.frustumCulled=false;scene.add(m);
    return m;
  });
  const studio=new T.Group();
  function light(x,y,z,colour,power){
    const l=new T.DirectionalLight(colour,power);
    l.position.set(x,y,z);studio.add(l,l.target);
  }
  studio.add(new T.HemisphereLight(0xe6f3ff,0xffc5ac,.68));
  light(-.71,1,.68,0xffefe1,2.38);
  light(.8,.37,-.4,0x91dfff,2.26);
  light(.75,-.23,.63,0xe0ebff,.67);
  scene.add(studio);
  const matrix=new T.Matrix4(),palm=new T.Vector3(),fingers=new T.Vector3(),side=new T.Vector3();
  const align=new T.Quaternion();
  const vec=()=>new T.Vector3(),aim=vec(),offset=vec();
  function draw(view,s,camera,{layer,angle,yaw,pitch,zoom,fill,geometry,handFrame,guide}){
    const state=rig.pose(view,s,handFrame),q=state.hand.q;
    contour.draw(state.hand,geometry);
    other.forEach((m,i)=>{
      m.visible=!!guide;
      if(!guide)return;
      const source=i?guide.tube:guide.mesh;
      source.updateMatrix();m.matrix.copy(source.matrix);m.matrixWorldNeedsUpdate=true;
      m.geometry=source.geometry;
    });
    if(layer!=="bones"){
      tissue.pose(state,s);
      if(!soft){soft=softTissue(T,tissue);hand.add(soft.mesh);}
    }
    soft?.draw(layer);
    const sign=view.hand==="left"?-1:1;
    const point=p=>vec().fromArray(p).multiplyScalar(.001).applyMatrix4(hand.matrixWorld);
    hand.position.fromArray(s.handP);hand.quaternion.fromArray(s.handQ);hand.scale.x=sign;
    hand.updateMatrixWorld(true);
    bones.geometry.attributes.position.needsUpdate=true;bones.geometry.computeVertexNormals();
    palm.fromArray(view.ball.grip.palm);fingers.fromArray(view.ball.grip.fingers);side.crossVectors(palm,fingers);
    align.setFromRotationMatrix(matrix.makeBasis(palm,fingers,side));
    shell.position.fromArray(s.p);shell.quaternion.fromArray(s.q).multiply(align);

    // Anchor to real joint centres. Let the cover travel away from the
    // hand so the inspection camera can keep the joints in view.
    section.show(view,angle,sign,state.hand.padGap);
    if(angle==="bore"||angle==="bridge"){
      const pair=angle==="bridge";
      section.locate(view,s,camera,align,point(q[pair?14:1]),point(q[pair?19:4]),{yaw,pitch,zoom,fill});
    }else if(angle!=="wide"){
      const wrist=point(q[0]),knuckle=point(q[11]);
      aim.copy(wrist).lerp(knuckle,.8);
      let height=.365;
      aim.lerp(shell.position,.23*(1-T.MathUtils.smoothstep(s.t,0,.062)));
      if(angle==="arm"){
        aim.copy(wrist).lerp(point(state.elbow),.035);height=camera.aspect>1.14?.62:.67;
      }else if(angle==="lip"){
        aim.copy(point(q[1])).lerp(point(q[4]),.56);height=.186;
      }else if(angle==="pads"){
        aim.copy(point(q[11])).lerp(point(q[19]),.55);height=.191;
      }else if(angle==="thumb"){
        aim.copy(knuckle).lerp(point(q[2]),.52);height=.306;
      }
      const bearing=yaw+(angle==="lip"?2.03:angle==="pads"?.33:angle==="side"?.23:0);
      const elevation=Math.max(-1.5,Math.min(1.5,pitch+
        (angle==="lip"?.024:angle==="pads"?-.37:angle==="side"?-.19:angle==="thumb"?-.35:0)));
      const h=Math.cos(elevation),z=height/zoom;
      offset.set(h*sign*Math.sin(bearing),Math.sin(elevation),h*Math.cos(bearing));
      camera.position.copy(aim).addScaledVector(offset,z*1.95);
      camera.lookAt(aim);
      if(camera.aspect>1.14&&angle==="arm")camera.rotateZ(-sign*.62);
      if(angle==="thumb")camera.rotateZ(-sign*.225);
      camera.fov=2*Math.atan(.5/(1.95*fill))*180/Math.PI;
      camera.updateProjectionMatrix();
    }
    studio.quaternion.copy(camera.quaternion);
    lens.draw(scene,camera);
    return state;
  }
  return {draw,release:lens.release};
}
