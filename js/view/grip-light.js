// Inspection lights are shared with the photographic setup in
// tools/blender-release.py. Their sizes and positions are in metres.
// The desktop study is the only material with these uniforms.
export const inspection = `
  uniform sampler2D boards,walkup;
  uniform vec4 layoutMetres; // hall width, approach length, lane pitch, handedness
  float softbox(vec3 point,vec3 ray,float cone,vec3 centre,vec2 dimensions) {
    vec3 front=normalize(centre-vec3(0.,.18,-.12));
    float facing=dot(ray,front);
    if(facing<.05)return 0.;
    vec3 across=normalize(cross(vec3(0.,1.,0.),front));
    vec3 up=cross(front,across);
    float travel=dot(centre-point,front)/facing;
    vec3 hit=point+travel*ray-centre;
    vec2 d=abs(vec2(dot(hit,across),dot(hit,up)));
    float scatter=.006+travel*cone;
    vec2 halfSize=.5*dimensions;
    vec2 light=1.-smoothstep(halfSize-scatter,halfSize+scatter,d);
    return light.x*light.y*min(1.,min(halfSize.x,halfSize.y)/scatter)*step(0.,travel);
  }

  // Return the light coming from the actual point reflected in the cover.
  // Project both sets of boards in their original UVs. Widen the footprint
  // of the reflection as it approaches the horizon or the finish gets dull.
  vec3 floorImage(vec3 point,vec3 ray,vec4 ball,float cone,vec3 room){
    if(ray.y>-.012)return room;
    float t=max(.0,point.y)/-ray.y;
    vec2 hit=point.xz+t*ray.xz;
    float blur=.001+cone*t*.51;
    float lod=clamp(.35+log2(1.+blur*365.),.5,6.6);
    float x=hit.x-layoutMetres.z*round(hit.x/layoutMetres.z);
    vec2 lane=vec2(.5+x/${LaneSpec.WIDTH},hit.y/${LaneSpec.DECK_END_Z});
    vec2 approach=vec2((hit.x+.5*layoutMetres.x)/${LaneSpec.WIDTH},1.-hit.y/layoutMetres.y);
    vec3 maple=textureLod(boards,lane,lod).rgb;
    float channel=smoothstep(${LaneSpec.HALF_WIDTH}-blur,${LaneSpec.HALF_WIDTH}+blur,abs(x));
    maple=mix(maple,vec3(.034,.031,.029),channel);
    vec3 landing=textureLod(walkup,approach,lod).rgb;
    vec3 wood=mix(maple,landing,smoothstep(-blur,blur,hit.y));
    // The physical strip continues past the painted lane onto the approach.
    float line=1.-smoothstep(.013-blur,.013+blur,abs(hit.y+.001));
    wood=mix(wood,vec3(.002),line*min(1.,.017/blur));
    float gap=max(0.,ball.y-ball.w);
    vec2 off=(hit-ball.xz)/(ball.w+gap*.56);
    float shade=1.-exp2(-dot(off,off)*1.54)*exp2(-gap*12.);
    float edge=smoothstep(.012,.14,-ray.y)*(1.-smoothstep(3.9,5.,abs(hit.x)))*
      (1.-smoothstep(layoutMetres.y-.32,layoutMetres.y+.1,hit.y));
    return mix(room,wood*(.035+.56*shade),edge);
  }
`;


// The XR glove shares its albedo and geometry with the inspection hand.
// Clone only the study material so there is no extra headset shading cost.
export function fabric(source,ball,leather){
  if(!ball)return source; // offline geometry export
  const mat=source.clone();
  mat.defines={...mat.defines,LEATHER:leather?1:0};
  mat.bumpMap=mat.map;
  mat.bumpScale=leather?.0002:.00013;
  mat.roughness=leather?.69:.81;
  mat.onBeforeCompile=shader=>{
    shader.uniforms.cover=ball;
    shader.fragmentShader="uniform vec4 cover;\n"+shader.fragmentShader.replace("#include <opaque_fragment>",`
      vec3 point=cameraPosition-transpose(mat3(viewMatrix))*vViewPosition;
      vec3 worldN=inverseTransformDirection(normal,viewMatrix);
      vec3 offset=cover.xyz-point;
      float d=max(.0001,length(offset));
      float angle=max(.0,dot(worldN,offset/d)*.72+.28);
      // Fraction of the diffuse hemisphere filled by the ball, plus
      // the short, dark gap between a fingertip and its reflected image.
      float sphere=pow(min(1.,cover.w/d),2.);
      float contact=1.-smoothstep(.0,.012,d-cover.w);
      float visibility=1.-.57*angle*sphere-.23*contact;
      float grazing=1.-saturate(dot(normal,normalize(vViewPosition)));
      vec3 rim=vec3(1.,.91,.87)*pow(grazing,3.);
      float lower=1.-smoothstep(-.91,.47,worldN.y);
      #if LEATHER
        outgoingLight*=vec3(.816,.741,.686);
        outgoingLight+=vec3(.0036,.0024,.0011)+vec3(.008,.005,.0023)*lower+.012*rim;
      #else
        outgoingLight*=vec3(.81,.74,.68);
        outgoingLight+=vec3(.0125,.0093,.0049)+.016*rim;
      #endif
      outgoingLight*=visibility;
      #include <opaque_fragment>
    `);
  };
  return mat;
}


// Illuminance reflected in the varnish as seen from the follow camera
// or reflected once more in the travelling ball. At a shallow angle the
// cone of directions cuts a long ellipse through the plane of the lamps.
export const laneStrips=`
  float reflectedStrip(vec2 hit,vec3 ray){
    float height=max(.065,ray.y);
    vec2 grid=hit+ray.xz*(3.118/height);
    if(grid.y< -19.6||grid.y> -2.4||abs(grid.x)>5.)return 0.;
    // The footprint stretches along the ray. In this basis, distance
    // from a lamp is a quadratic form. Complete the square horizontally
    // to find the closest lamp in each row, even for an oblique view.
    vec2 axis=ray.xz*inversesqrt(max(.00001,dot(ray.xz,ray.xz)));
    float width=.314,reach=.173+.076/(height*height);
    float a=1./(width*width),b=1./(reach*reach);
    float xx=a+(b-a)*axis.x*axis.x;
    float shear=(b-a)*axis.x*axis.y/xx;
    float zz=a*b/xx;
    // Add all rows. Selecting just the nearest one makes the streak
    // jump as the reflected eye passes between two lights.
    float light=0.;
    for(int i=2;i<=6;i++){
      float z=grid.y+2.6*float(i);
      float x=grid.x+shear*z;
      x-=1.72*clamp(round(x/1.72),-2.,2.);
      float r2=x*x*xx+z*z*zz;
      light+=exp2(-(.76+.24*r2)*r2);
    }
    float power=min(1.,1.04/reach);
    float end=smoothstep(-19.6,-16.15,grid.y)*(1.-smoothstep(-4.8,-2.4,grid.y));
    float edge=1.-smoothstep(3.94,4.95,abs(grid.x));
    return light*power*end*edge*smoothstep(.07,.263,height);
  }
`;
