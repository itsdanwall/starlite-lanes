// Soft contact on the moving rack. Compute light lost over the deck only,
// so a high-DPI replay does the integration once per ~4 mm of floor. Stereo
// play and the overhead scoring television retain instanced contact patches.
const frame=`
  const vec2 start=vec2(-.8,-19.36);
  const vec2 span=vec2(1.6,2.24);
`;
export const sampleDeck=`
  uniform sampler2D deckShade;
  uniform bool hasDeckShade;
  vec2 deckLight(vec3 p){
    ${frame}
    vec2 uv=(p.xz-start)/span;
    // The shadow camera ends at the gutter edge. Fade the other three
    // borders smoothly so it is safe to look down the lane from above.
    vec2 edge=min(uv,1.-uv);
    float weight=smoothstep(.0,.062,min(edge.x,edge.y));
    return mix(vec2(1.),texture2D(deckShade,uv).rg,weight);
  }
  float deckVisibility(vec3 p){
    vec2 light=deckLight(p);
    return light.x*light.y;
  }
`;

// x is the cosine-weighted solid angle of a blocker. y estimates the
// fraction of the pin light obscured as seen from the receiving surface.
// Use the same shape on the floor, enamel and resin.
export const rackLight=`
  uniform vec4 bodies[21];
  vec2 blocker(vec3 d,float radius,vec3 n,vec3 light,vec2 direction){
    float inv=inversesqrt(max(dot(d,d),.0001));
    float ao=radius*radius*inv*inv*clamp(dot(d,n)*inv,0.,1.);
    float t=dot(d.yz,direction)/max(.001,length(light.yz));
    if(t<=0.||t>=1.)return vec2(ao,0.);
    float dist=abs(dot(d.yz,vec2(direction.y,-direction.x)));
    float penumbra=.003+.065*t;
    float cover=1.-smoothstep(radius-penumbra,radius+penumbra,dist);
    float offset=abs(d.x-light.x*t);
    float halfChord=sqrt(max(.0,radius*radius-.72*dist*dist));
    float width=.58*t+.006;
    float overlap=clamp(width+halfChord-offset,0.,2.*min(width,halfChord));
    return vec2(ao,cover*overlap/(2.*width));
  }
  vec2 rackVisibility(vec3 p,vec3 n,int self){
    vec3 light=vec3(0.,.693,-17.77)-p;
    vec2 direction=light.yz/max(.001,length(light.yz));
    vec2 visible=vec2(1.);
    for(int i=0;i<20;i+=2){
      if(i==self||bodies[i].w<.01)continue;
      vec3 belly=bodies[i].xyz-p;
      vec3 axis=(bodies[i+1].xyz-bodies[i].xyz)/.214;
      // Max within one pin avoids counting overlapping volumes twice.
      // Independent bodies progressively reduce the remaining light.
      vec2 shade=blocker(belly,.060,n,light,direction);
      shade=max(shade,blocker(belly-.087*axis,.032,n,light,direction));
      shade=max(shade,blocker(belly+.075*axis,.040,n,light,direction));
      shade=max(shade,blocker(belly+.214*axis,.037,n,light,direction));
      visible*=1.-min(vec2(1.),shade);
    }
    if(self!=20 && bodies[20].w>.001){
      visible*=1.-min(vec2(1.),blocker(bodies[20].xyz-p,bodies[20].w,n,light,direction));
    }
    return visible;
  }
`;

export function createDeckShade(T,bodies){
  let view;
  const uniforms={deckShade:{value:null},hasDeckShade:{value:false}};
  function create(){
    const scene=new T.Scene(),eye=new T.OrthographicCamera(-1,1,1,-1,0,1);
    const target=new T.WebGLRenderTarget(384,512,{
      format:T.RGFormat,depthBuffer:false,stencilBuffer:false,
      minFilter:T.LinearFilter,magFilter:T.LinearFilter
    });
    const material=new T.ShaderMaterial({
      depthTest:false,depthWrite:false,uniforms:{bodies:{value:bodies}},
      vertexShader:`
        varying vec2 at;
        void main(){at=uv;gl_Position=vec4(position.xy,0.,1.);}
      `,
      fragmentShader:`
        varying vec2 at;
        ${rackLight}
        // The shadow lobe is much wider than the small line at a
        // contact. Measure the distance to the tilted nylon disk, belly
        // and crown separately. An airborne pin loses the line naturally.
        float contacts(vec3 p){
          float gap=.02;
          for(int i=0;i<20;i+=2){
            if(bodies[i].w<.01)continue;
            vec3 belly=bodies[i].xyz-p;
            if(dot(belly,belly)>.31*.31)continue;
            vec3 axis=(bodies[i+1].xyz-bodies[i].xyz)/.214;
            vec3 foot=belly-.115*axis;
            float height=dot(foot,axis);
            float edge=max(0.,length(foot-height*axis)-${LaneSpec.PIN_BASE_RADIUS});
            gap=min(gap,length(vec2(edge,height)));
            gap=min(gap,length(belly)-.060);
            gap=min(gap,length(belly+.221*axis)-.044);
          }
          float light=.13+.87*smoothstep(.0008,.0085,gap);
          if(bodies[20].w>.001){
            float d=length(p-bodies[20].xyz)-bodies[20].w;
            light*=.07+.93*smoothstep(.0007,.0072,d);
          }
          return light;
        }
        void main(){
          ${frame}
          vec2 floorXZ=start+span*at;
          float height=abs(floorXZ.x)>${LaneSpec.HALF_WIDTH}?-${LaneSpec.FLAT_GUTTER_DEPTH}:0.;
          vec3 p=vec3(floorXZ.x,height,floorXZ.y);
          vec2 visible=rackVisibility(p,vec3(0.,1.,0.),-1);
          float total=pow(visible.x,1.48)*(.43+.57*visible.y);
          gl_FragColor=vec4(.09+.91*total,contacts(p),.0,1.);
        }
      `
    });
    const sheet=new T.Mesh(new T.PlaneGeometry(2,2),material);
    sheet.frustumCulled=false;
    scene.add(sheet);
    return {scene,eye,target};
  }
  function begin(renderer){
    view??=create();
    renderer.setRenderTarget(view.target);
    renderer.render(view.scene,view.eye);
    uniforms.deckShade.value=view.target.texture;
    uniforms.hasDeckShade.value=true;
  }
  function end(){
    uniforms.hasDeckShade.value=false;
    uniforms.deckShade.value=null;
  }
  return {uniforms,begin,end};
}
