// The pit belt and flat channels stay at their collision depths. Surface
// detail is lit per fragment to keep it stable on the narrow camera shot.
import { sampleDeck } from "./deck-shade.js";
// The pinsetter screens its own side walls from the general room lights.
// These are static batches in world coordinates. Keep the pit cushion and
// belts in shadow and let the overhead fixture graze the worn kickbacks.
export function pitLight(plate,curtain,trim){
  plate.defines.PIT_PLATE=1;
  curtain.defines={...curtain.defines,PIT_RUBBER:1};
  for(const m of [plate,curtain,trim]){
    m.onBeforeCompile=shader=>{
      const point="varying vec3 pitPoint;\n";
      shader.vertexShader=point+shader.vertexShader.replace(
        "#include <begin_vertex>", "#include <begin_vertex>\npitPoint=position;");
      shader.fragmentShader=point+shader.fragmentShader.replace("#include <opaque_fragment>",`
        #ifdef PIT_PLATE
          float front=smoothstep(-19.33,-18.14,pitPoint.z);
          float edge=.54+.48*front;
          outgoingLight=max(vec3(0.),outgoingLight-reflectedLight.directSpecular*.56)*
            vec3(1.07,.94,.69)*edge;
        #elif defined(PIT_RUBBER)
          outgoingLight*=.24+.67*smoothstep(-.1,.23,pitPoint.y);
        #else
          float slot=smoothstep(-18.64,-17.28,pitPoint.z);
          outgoingLight*=.14+.86*slot;
        #endif
        #include <opaque_fragment>
      `);
    };
  }
}

export function channels(T,grain,maps){
  const m=new T.MeshStandardMaterial({vertexColors:true,metalness:.24,roughness:.45});
  m.onBeforeCompile=shader=>{
    shader.uniforms.grain={value:grain};
    Object.assign(shader.uniforms,maps);
    shader.fragmentShader=sampleDeck+"uniform bool trackingEye; uniform float inspectionFill; uniform sampler2D grain;\n"+shader.fragmentShader.replace(
      "#include <opaque_fragment>",`
      vec3 p=cameraPosition-transpose(mat3(viewMatrix))*vViewPosition;
      vec3 n=inverseTransformDirection(normal,viewMatrix);
      vec3 view=normalize(p-cameraPosition);
      vec3 ray=reflect(view,n);
      float x=abs(p.x-1.72*round(p.x/1.72));
      float metal=texture2D(grain,p.xz*vec2(2.34,.97)+p.y*vec2(2.,.1)).r-.5;
      float deck=1.-smoothstep(-17.95,-17.65,p.z);
      float shadow=.18+.82*smoothstep(-19.35,-18.44,p.z);
      float fade=1.-smoothstep(.71,.77,x);
      float across=smoothstep(.521,.593,x)*fade;
      float catchlight=pow(saturate(ray.y),4.)*saturate(1.-.95*abs(ray.x));
      float key=pow(max(0.,dot(ray,normalize(vec3(.04,.44,.87)))),130.);
      float groove=mod(p.z+.31,1.92);
      float ring=smoothstep(.002,.009,min(groove,1.92-groove));
      outgoingLight*=vec3(.89,.82,.75)*(1.+metal*.87)*(.51+.49*ring);
      outgoingLight+=vec3(.079,.068,.046)*across*catchlight;
      outgoingLight+=vec3(.084,.074,.062)*key*(1.+metal*2.);
      outgoingLight+=vec3(.018,.016,.015)*pow(1.-saturate(-dot(view,n)),3.);
      outgoingLight*=mix(.85,.38+.32*across,deck)*shadow;
      // The lip and quarter round can see more of the house than the bed.
      float arch=1.-smoothstep(-17.79,-17.39,p.z);
      float lip=smoothstep(-.071,-.012,p.y);
      float sky=pow(1.-saturate(-dot(view,n)),3.);
      float flare=pow(saturate(ray.y+.09),4.);
      vec3 ambient=vec3(.022,.021,.020)*(.12+.88*lip)*(.49+.62*sky);
      vec3 highlights=vec3(.084,.078,.071)*flare;
      outgoingLight+=(ambient+highlights)*(1.-arch)*(.6+.4*ring)*(1.+metal*.79);
      // The near wall of the channel screens the inspection key.
      // The lip still catches the top light across the round-over.
      if(inspectionFill>.5){
        outgoingLight=max(vec3(.004),outgoingLight-.86*reflectedLight.directSpecular);
        outgoingLight*=.28+.23*lip;
        outgoingLight+=vec3(.007,.0065,.006)*(.52+.48*lip);
      }
      if(trackingEye){
        // The last troffer is behind a ball approaching the pins. The
        // channel bed receives little light under the masking unit.
        float house=smoothstep(-17.6,-12.5,p.z);
        outgoingLight+=vec3(.032,.026,.020)*(.47+.53*lip)*house;
        outgoingLight*=.20+.80*smoothstep(-17.32,-13.5,p.z);
      }
      if(hasDeckShade)outgoingLight*=deckVisibility(p);
      #include <opaque_fragment>
      `);
  };
  return m;
}

export function backstop(canvasTexture) {
  return canvasTexture(1024,640,(c,w,h)=>{
    let seed=9843;
    const random=()=>((seed=(Math.imul(seed,1664525)+1013904223)>>>0)/4294967296);
    const g=c.createLinearGradient(0,0,0,h);
    g.addColorStop(0,"#090909");g.addColorStop(.4,"#242321");g.addColorStop(.61,"#181817");
    g.addColorStop(.86,"#282626");g.addColorStop(1,"#090808");
    c.fillStyle=g;c.fillRect(0,0,w,h);
    for(let i=0;i<20;i++) {
      for(let j=0;j<5;j++){
        const a=c.createLinearGradient(i*w/20,0,(i+1)*w/20,0);
        a.addColorStop(0,"#08070432");a.addColorStop(.37,"#4847440b");a.addColorStop(1,"#17171221");
        c.fillStyle=a;c.fillRect(i*w/20,0,w/20+1,h);
      }
    }
    // Dusty rubber and the two woven seams across the curtain.
    for (let i=0;i<21000;i++) {
      c.fillStyle=random()>.4?"#8c8476":"#0a0a0a";
      c.globalAlpha=random()**4*.12;
      c.fillRect(random()*w,random()*h,random()*6,.65+random()*1.4);
    }
    for(let i=0;i<660;i++){
      const x=random()*w, y=(random()*.46+.42)*h;
      c.globalAlpha=random()**2*.08;c.strokeStyle="#b9af99";c.lineWidth=.6+random()*3;
      c.beginPath();c.moveTo(x,y);c.lineTo(x+random()*47,y+random()*32-16);c.stroke();
    }
    c.globalAlpha=1;
    for(const y of [156,561]) {
      c.fillStyle="#0f0e0e";c.fillRect(0,y,w,9);
      c.fillStyle="#34332e";c.fillRect(0,y+7,w,1);
      for(let i=0;i<86;i++){
        c.fillStyle="#2d2c2b";c.fillRect(12*i,y+3,8,1.7);
      }
    }
    for(let i=0;i<10;i++){
      const x=43+103*i;
      c.fillStyle="#0b0a09";c.fillRect(x,0,28,172);
      c.fillStyle="#282522";c.fillRect(x+2,0,24,170);
      for (let j=0;j<2;j++){
        c.fillStyle="#4b4640";c.beginPath();c.arc(x+14,127+j*22,5,0,Math.PI*2);c.fill();
      }
    }
  });
}
