// Cycles-derived textures, sampled in linear light. The two reflection
// probes have no moving objects. Pin and ball reflections stay dynamic.
import { artwork,binary } from "./assets.js";
import { boulevard,melody } from "./venue.js";
const house=boulevard?"boulevard-":melody?"melody-":"";
const [atlas,room,deck,stream]=await Promise.all([
  artwork(house+"indirect"),artwork(house+"approach"),artwork(house+"deck"),binary("indirect.bin")]);

export const radiance=`
  uniform sampler2D roomProbe,deckProbe;
  vec3 unpackLight(vec3 c){
    vec3 t=c*c;
    return t/max(vec3(.06),vec3(1.)-t);
  }
  vec2 directionUV(vec3 d){
    return vec2(atan(d.x,-d.z)*.15915494+.5,asin(clamp(d.y,-1.,1.))*.31830989+.5);
  }
  vec3 environment(vec3 direction,float lod,float atDeck) {
    vec2 uv=directionUV(direction);
    vec3 a=textureLod(roomProbe,uv,lod).rgb;
    vec3 b=textureLod(deckProbe,uv,lod).rgb;
    return unpackLight(mix(a,b,atDeck));
  }
`;
// Diffusers have a higher radiance than a white painted surface.
// The HDR mirror sees the light before clipping on the display.
export function diffuser(mat,pass){
  mat.onBeforeCompile=shader=>{
    shader.uniforms.emission=pass.emission;
    const shared="varying vec3 housing; varying vec2 glass;\n";
    shader.vertexShader=shared+shader.vertexShader.replace("#include <begin_vertex>",`
      #include <begin_vertex>
      housing=position;
      glass=uv;
    `);
    shader.fragmentShader=shared+"uniform float emission;\n"+shader.fragmentShader.replace("#include <opaque_fragment>",`
      float intensity=2.5;
      vec2 edge=abs(glass*2.-1.);
      if(housing.y>3.16 && housing.y<3.29 && abs(housing.x)<4.14){
        float border=smoothstep(.85,.995,max(edge.x,edge.y));
        float tubes=.5-.5*cos(6.283*edge.y);
        float light=1.09-.13*edge.x*edge.x-.16*border+.065*tubes;
        outgoingLight=mix(outgoingLight,vec3(1.),.24);
        outgoingLight*=light;
        intensity=housing.z<0.?16.0:7.;
      }else if(abs(housing.x)>4.52 && abs(housing.y-1.78)<.205){
        float falloff=1.-.39*smoothstep(.37,1.,edge.y);
        outgoingLight*=1.2*falloff;
        intensity=7.6;
      }
      outgoingLight*=mix(1.,intensity,emission);
      #include <opaque_fragment>
    `);
  };
}
export function houseLighting(T,pass,grain){
  function texture(img,panorama=false){
    const m=new T.Texture(img);
    if(panorama)m.wrapS=T.RepeatWrapping;
    else {m.generateMipmaps=false;m.minFilter=T.LinearFilter;}
    m.needsUpdate=true;
    return {value:m};
  }
  const maps={inspectionFill:pass.inspect,roomProbe:texture(room,true),deckProbe:texture(deck,true),houseIrradiance:texture(atlas)};
  // Map by geometry fingerprint, independent of the material sorting order.
  const charts=new Map();
  for(let offset=0;offset<stream.byteLength;){
    const [count,signature]=new Uint32Array(stream,offset,2);
    charts.set(signature,new Uint16Array(stream,offset+8,count*2));
    offset+=8+count*4;
  }
  function apply(mesh){
    const g=mesh.geometry,previous=mesh.material;
    let signature=2166136261;
    for(const p of g.attributes.position.array)signature=Math.imul(signature^Math.round(p*1000),16777619)>>>0;
    const uv=charts.get(signature);
    if(!uv || uv.length!==2*g.attributes.position.count){
      console.warn("Light bake is out of date for "+mesh.name);
      return;
    }
    g.setAttribute("illumination",new T.BufferAttribute(uv,2,true));
    mesh.userData.lit=true;
    if(previous.name==="lane"){
      // It keeps the live lacquer, dynamic deck shadows and reflections.
      previous.defines={...previous.defines,BAKED_MAPLE:1};
      return;
    }
    const m=new T.MeshBasicMaterial({color:previous.color,map:previous.map,vertexColors:previous.vertexColors});
    m.name=previous.name;
    if(m.name==="satin")m.defines={LUSTRE:1};
    if(m.name==="ceiling")m.defines={CEILING:1};
    if(m.name==="carpet")m.defines={CARPET:1};
    if(m.name==="wall")m.defines={WALL:1};
    if(mesh.name==="Lanes-satin")m.defines={LUSTRE:1,CAPPING:1};
    if(m.name==="approach")m.defines={APPROACH:1};
    m.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,maps,{grain:{value:grain},
        floorImage:pass.map,imageSize:{value:pass.size}});
      const shared="varying vec4 floorCoord; varying vec2 vLight; varying vec3 roomPoint; varying vec3 roomNormal;\n";
      shader.vertexShader=shared+"attribute vec2 illumination;\n"+shader.vertexShader.replace(
        "#include <begin_vertex>",`
          #include <begin_vertex>
          vLight=illumination;
          roomPoint=position;
          roomNormal=normal;
        `).replace("#include <project_vertex>",`
          #include <project_vertex>
          floorCoord=gl_Position;
        `);
      shader.fragmentShader=shared+radiance+"uniform sampler2D houseIrradiance, floorImage, grain; uniform vec2 imageSize; uniform float inspectionFill;\n"+
        shader.fragmentShader.replace("#include <opaque_fragment>",`
          vec3 light=unpackLight(texture2D(houseIrradiance,vLight).rgb);
          outgoingLight*=.062+.93*light;
          #ifdef CEILING
            vec2 lamp=vec2(abs(roomPoint.x-1.72*round(roomPoint.x/1.72)),
              min(abs(abs(roomPoint.z-2.6)-1.2),abs(abs(roomPoint.z-7.8)-1.2)));
            vec2 gap=max(vec2(0.),lamp-vec2(.513,.154));
            float leak=exp2(-13.*length(gap))*smoothstep(.1,.5,roomPoint.z);
            outgoingLight=outgoingLight*${boulevard?"vec3(.82,.81,.81)":melody?"vec3(.79,.679,.731)":"vec3(.755,.605,.478)"}+
              leak*${boulevard?"vec3(.125,.124,.123)":"vec3(.14,.105,.065)"};
          #endif
          #ifdef CARPET
            outgoingLight=outgoingLight*.82+vec3(.027,.023,.021)*(.53+.77*light);
          #endif
          #ifdef WALL
            float lamp=mod(roomPoint.z+16.6,3.2)-1.6;
            float level=roomPoint.y-1.78;
            outgoingLight*=.89;
            outgoingLight+=vec3(.036,.030,.020)*exp2(-2.4*lamp*lamp-2.1*level*level);
            outgoingLight+=vec3(.006,.0035,.0015);
          #endif
          #ifdef LUSTRE
            vec3 n=normalize(roomNormal);
            vec3 v=normalize(roomPoint-cameraPosition);
            vec3 r=reflect(v,n);
            float grazing=pow(1.-saturate(-dot(v,n)),4.);
            vec3 reflection=environment(r,3.15,0.);
            #ifdef CAPPING
              // Long, shallow ribs catch the overhead lights at grazing incidence.
              float top=smoothstep(.63,.91,n.y);
              float across=abs(roomPoint.x-1.72*round(roomPoint.x/1.72));
              float seams=smoothstep(.005,.012,abs(mod(roomPoint.z+.042+.96,1.92)-.96));
              vec3 surround=vec3(.028,.023,.020)*(.5+1.48*grazing);
              outgoingLight+=top*mix(.25,1.,seams)*surround*smoothstep(.718,.78,across);
              outgoingLight+=reflection*(.045+.46*grazing);
            #else
              // A broad ceiling highlight follows the rolled edges of vinyl
              // seating, the ball return and the powder-coated housings.
              vec2 grid=roomPoint.xz+r.xz*((3.26-roomPoint.y)/max(.065,r.y));
              vec2 dr=vec2(abs(grid.x-1.72*round(grid.x/1.72)),
                min(abs(abs(grid.y-2.6)-1.2),abs(abs(grid.y-7.8)-1.2)));
              dr=max(vec2(0.),dr-vec2(.30,.09));
              float shine=exp2(-1.3*dr.x*dr.x-1.5*dr.y*dr.y)*smoothstep(.065,.71,r.y);
              shine*=1.-smoothstep(3.8,4.65,abs(grid.x));
              vec2 leather=roomPoint.xz+roomPoint.y*vec2(.68,1.83);
              float grainy=texture2D(grain,leather*3.3).r-.5;
              float plastic=.42+.58*smoothstep(.04,.75,roomPoint.y);
              outgoingLight*=.92+.26*grainy;
              outgoingLight+=plastic*(.047+.30*grazing)*reflection;
              outgoingLight+=plastic*vec3(.068,.062,.052)*shine*(1.+.95*grainy);
            #endif
          #endif
          #ifdef APPROACH
            vec3 sight=normalize(roomPoint-cameraPosition);
            float sheen=pow(1.-saturate(abs(sight.y)),4.);
            float scuff=texture2D(grain,roomPoint.xz*vec2(2.,1.3)).r-.5;
            vec3 reflected;
            if(imageSize.y<0.){
              vec2 uv=.5*floorCoord.xy/floorCoord.w+.5;
              uv.x=1.-uv.x;
              uv.y+=.024*scuff;
              float lod=clamp(log2(max(1.,-imageSize.y*.073))+.32*scuff,2.4,6.1);
              reflected=textureLod(floorImage,uv,lod).rgb*.40;
              vec2 d=vec2(0.,.084);
              reflected+=.30*(textureLod(floorImage,uv+d,lod+.17).rgb+textureLod(floorImage,uv-d,lod+.17).rgb);
            }else{
              reflected=environment(reflect(sight,vec3(0.,1.,0.)),4.6,0.);
            }
            outgoingLight*=vec3(.715,.71,.755)*(1.+.18*scuff);
            outgoingLight=mix(outgoingLight,reflected,.06+.48*sheen+.043*scuff);
            // The close camera adds two large lights over the approach.
            // Their contribution fades down the hall and under the bowler.
            if(inspectionFill>.5){
              float pool=1./(1.+.54*dot(roomPoint.xz,roomPoint.xz));
              outgoingLight+=pool*(outgoingLight*.263+vec3(.026,.025,.019));
            }
          #endif
          #include <opaque_fragment>
        `);
    };
    mesh.material=m;
  }
  return {apply,maps};
}
