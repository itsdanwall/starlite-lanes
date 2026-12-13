import { inspection,laneStrips } from "./grip-light.js";
import { sampleDeck,rackLight } from "./deck-shade.js";
import { radiance } from "./lighting.js";
// The close camera gets a filtered reflection of the actual moving bodies.
// During stereo play the main room keeps the cheaper inverted instances.
export function lacquer(material,grain,pass,maps) {
  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms,maps);
    shader.uniforms.grain={value:grain};
    shader.uniforms.deckMirror=pass.map;
    shader.uniforms.rollingBall={value:pass.ball};
    shader.uniforms.imageSize={value:pass.size};
    shader.uniforms.trackingEye=pass.tracking;
    shader.vertexShader = `
      varying vec3 deckPoint; varying vec4 onScreen;
      #ifdef BAKED_MAPLE
        attribute vec2 illumination;
        varying vec2 mapleUV;
      #endif
    ` + shader.vertexShader.replace(
      "#include <begin_vertex>", `
        #include <begin_vertex>
        deckPoint = position;
        #ifdef BAKED_MAPLE
          mapleUV=illumination;
        #endif
        `).replace(
      "#include <project_vertex>", "#include <project_vertex>\nonScreen=gl_Position;");
    shader.fragmentShader = sampleDeck+radiance+laneStrips+`
      uniform bool trackingEye;
      varying vec3 deckPoint;
      varying vec4 onScreen;
      uniform sampler2D grain, deckMirror;
      uniform vec2 imageSize;
      uniform vec4 rollingBall;
      uniform float inspectionFill;
      #ifdef BAKED_MAPLE
        varying vec2 mapleUV;
        uniform sampler2D houseIrradiance;
      #endif
    ` + shader.fragmentShader.replace("#include <opaque_fragment>", `
      vec3 sight = normalize(deckPoint - cameraPosition);
      float glance = 1.0 - saturate(-sight.y);
      float fresnel = pow(glance, 4.5);
      float micro = texture2D(grain,deckPoint.xz*vec2(1.6,1.13)).r-0.5;
      float drift = texture2D(grain,deckPoint.xz*vec2(0.64,0.33)).r-0.5;
      float wear = micro+0.68*drift;
      #ifdef BAKED_MAPLE
        // The last metre also receives the moving key-light shadows.
        vec3 bounce=unpackLight(texture2D(houseIrradiance,mapleUV).rgb);
        vec3 maple=texture2D(map,vMapUv).rgb;
        vec3 lit=maple*(.059+.81*bounce);
        outgoingLight=mix(outgoingLight,lit,smoothstep(-17.95,-16.6,deckPoint.z));
      #endif
      outgoingLight *= (1.0+.27*wear);
      float transparency=.047+.66*fresnel;
      vec3 varnish=vec3(0.);
      if(imageSize.y<0.0){
        vec2 screen=onScreen.xy/onScreen.w*.5+.5;
        screen.x=1.-screen.x;
        // A wider footprint for a distant feature in the clear coat. A
        // restrained ripple along the direction of the dressing machine.
        float nearBall=1.-smoothstep(.07,.31,length(rollingBall.xz-deckPoint.xz));
        nearBall*=step(.01,rollingBall.w);
        // Objects touching the lane keep a short footprint. Higher and
        // distant parts of the room scatter more broadly than a pin base.
        float base=1.-smoothstep(-17.88,-13.6,deckPoint.z);
        // Reflections of the broader approach fixtures fall away more
        // softly across the first boards and widen with the angle.
        float front=smoothstep(-4.15,-.63,deckPoint.z);
        float rough=(1.-.77*nearBall)*(1.-.85*base)*(1.+.83*front);
        vec2 uv=screen+vec2(.0042*micro,.023*wear)*rough;
        float lod=clamp(log2(max(1.,-imageSize.y*.0112*rough))+wear*.45,.22,3.6);
        if(trackingEye)lod+=.37+.54*smoothstep(.09,.26,-sight.y);
        float radius=(.024+.018*glance)*rough;
        vec3 image=textureLod(deckMirror,uv,lod).rgb*.24;
        for(int j=1;j<=3;j++){
          float k=float(j);
          float w=j==1?.196:j==2?.128:.056;
          vec2 dz=vec2(.001*micro*k,radius*k*.39);
          image+=w*(textureLod(deckMirror,uv+dz,lod+.17*k).rgb+
            textureLod(deckMirror,uv-dz,lod+.17*k).rgb);
        }
        float spec=(.073+.86*fresnel+.067*wear)*(1.-.24*front);
        if(inspectionFill>.5){
          vec2 blurX=vec2(.013*rough,0.);
          image=image*.55+.225*(textureLod(deckMirror,uv+blurX,lod+1.12).rgb+
            textureLod(deckMirror,uv-blurX,lod+1.12).rgb);
          outgoingLight+=vec3(.014,.012,.008)*front;
        }
        if(trackingEye){
          // In a low tracking shot the nearest lamp can be wider than
          // the reflection target and alias to a hard white bar. Keep the
          // room and ball silhouettes, and project the bright core.
          vec3 ray=reflect(sight,vec3(0.,1.,0.));
          float pool=reflectedStrip(deckPoint.xz,ray);
          vec3 toCentre=rollingBall.xyz-deckPoint;
          float along=max(.0,dot(toCentre,ray));
          float miss=length(toCentre-along*ray);
          // At the base of the ball the shadow meets a sharp reflected
          // edge. The highlight spreads with the distance to the object.
          float blur=.0013+.014*along;
          float open=smoothstep(rollingBall.w-blur,rollingBall.w+blur,miss);
          // Beyond the last lamp, reflect the lit mask and pins. Keep
          // their colour at low angles. Only compress the ceiling lights.
          float distanceToMask=max(0.,(${LaneSpec.HEAD_PIN_Z+.75}-deckPoint.z)/min(-.02,ray.z));
          float height=ray.y*distanceToMask;
          float ceiling=smoothstep(2.16,3.42,height);
          float forward=1.-smoothstep(3.95,4.43,abs(deckPoint.x+distanceToMask*ray.x));
          float face=(1.-ceiling)*forward;
          // At close range the raised lamp beneath the mask is screened
          // by the lip, except for the narrow strip facing the pins.
          image*=1.-.49*(1.-smoothstep(-16.4,-13.,deckPoint.z))*smoothstep(.40,.86,height);
          image=mix(image,image/(.91+(2.7-2.13*face)*image),
            smoothstep(.0,.11,ray.y)*.965);
          image*=mix(vec3(1.),vec3(1.36,1.27,1.15),face);
          outgoingLight=mix(outgoingLight*vec3(.92,.89,.81),image,clamp(spec*.91,.04,.71));
          // A nearby ball screens some of the diffuse illumination too.
          vec3 covered=vec3(1.,.94,.52)-vec3(.144,.152,.14)*smoothstep(.29,.44,ray.y);
          float strength=smoothstep(.082,.224,along);
          covered=mix(vec3(.69,.55,.40),covered,strength);
          outgoingLight*=mix(covered,vec3(1.),open);
          varnish=vec3(.327,.31,.287)*pool*open*(1.+.11*wear);
        }else{
          outgoingLight=mix(outgoingLight,image*vec3(1.,.975,.97),clamp(spec,.04,.82));
        }
        if(imageSize.x<0.){
          // Byte targets clip a reflected lamp at the brightness of white paint.
          vec2 lamp=deckPoint.xz+sight.xz*(3.17/max(.025,-sight.y));
          vec2 d=lamp-vec2(1.72,2.6)*round(lamp/vec2(1.72,2.6));
          float reach=max(.12,-sight.y);
          float tube=exp2(-5.9*d.x*d.x-6.5*d.y*d.y/(1.+.0026/(reach*reach*reach)));
          float run=smoothstep(-17.1,-15.27,lamp.y)*(1.-smoothstep(-5.25,-4.16,lamp.y));
          outgoingLight+=vec3(1.,.884,.708)*(.125+.336*glance)*tube*run*
            (1.-smoothstep(3.55,4.31,abs(lamp.x)))*(1.+wear*.66);
        }
        transparency=0.;
      }else if(imageSize.x>0.0){
        vec2 screen=onScreen.xy/onScreen.w*.5+.5;
        if(hasDeckShade)screen.x=1.-screen.x;
        screen+=vec2(.007*micro,.031*wear);
        // Different lobe widths along and across the boards. Small
        // imperfections break up the reflection of a moving red stripe.
        float lod=1.02+glance*.45+wear*.56;
        float rad=.013+.015*glance;
        vec3 image=textureLod(deckMirror,screen,lod).rgb*.40;
        image+=.23*textureLod(deckMirror,screen+vec2(0.,rad*.61),lod).rgb;
        image+=.23*textureLod(deckMirror,screen-vec2(0.,rad*.61),lod).rgb;
        image+=.07*textureLod(deckMirror,screen+vec2(0.,rad*1.65),lod+.32).rgb;
        image+=.07*textureLod(deckMirror,screen-vec2(0.,rad*1.65),lod+.32).rgb;
        float contact=1.;
        float amount = clamp(.067+.78*fresnel+.08*wear,.035,.67);
        #ifdef BAKED_MAPLE
          // The Cycles floor has no rack. Keep the point shadows softer
          // under the broad lamp by limiting the fraction they can remove.
          vec3 direct=reflectedLight.directDiffuse/max(vec3(.01),maple);
          float shadow=.78+.22*smoothstep(.1,.62,direct.g);
          if(hasDeckShade){
            vec2 light=deckLight(deckPoint);
            float room=light.x;
            contact=light.y;
            // The cast shadow belongs to the boards. Only a small part
            // of that attenuation applies to light from the reflected pin.
            image*=(.66+.34*room)*vec3(.93,1.02,1.14);
            amount=clamp(.096+.73*fresnel+.07*wear,.048,.66);
            outgoingLight=lit*vec3(.937,.894,.982)*(.66+.34*shadow)*room*(1.+.165*wear);
          }else{
            outgoingLight=lit*shadow*(1.+.22*wear);
          }
        #else
          outgoingLight*=.54;
        #endif
        outgoingLight=contact*mix(outgoingLight,hasDeckShade?image:image*vec3(1.55,1.29,.97),amount);
        transparency=0.;
      }else{
        vec2 roof = deckPoint.xz + sight.xz * (3.17 / max(0.04, -sight.y));
        roof+=vec2(.055*wear,(.11+glance*.39)*wear);
        vec2 d = abs(mod(roof + vec2(0.86,1.3),vec2(1.72,2.6)) - vec2(0.86,1.3));
        float falloff = smoothstep(-18.0,-15.6,roof.y) * (1.0-smoothstep(-5.2,-3.4,roof.y));
        float streak=exp2(-6.2*d.x*d.x-4.4*d.y*d.y);
        vec2 panel=smoothstep(vec2(.247,.018),vec2(.408,.19+glance*.149),d);
        float tube=(1.-panel.x)*(1.-panel.y);
        float outer=smoothstep(3.68,4.51,abs(roof.x));
        outgoingLight+=vec3(1.,.896,.725)*(.372*streak+.125*tube)*falloff*(1.-outer)*(1.+wear*.64);
        // The walls are outside the reflected ceiling. Project into the
        // same panorama as the resin, with a broader vertical scatter.
        vec3 ray=vec3(sight.x,-sight.y+wear*.064,sight.z);
        float t=(4.83*sign(sight.x)-deckPoint.x)/(sight.x+1e-6);
        vec3 wall=deckPoint+ray*max(.01,t)-vec3(.22,.84,.63);
        vec3 reflected=unpackLight(textureLod(roomProbe,directionUV(normalize(wall)),3.3).rgb);
        float side=outer*smoothstep(-18.43,-17.4,wall.z);
        outgoingLight+=side*(.175+.61*fresnel)*reflected;
        // At very oblique angles the static probe cannot resolve a
        // narrow sconce. Recover the strip from its real spacing.
        float along=mod(wall.z+.63+16.6,3.2)-1.6;
        vec2 miss=vec2(along*.47,wall.y+.84-1.78)/clamp(.028*t,.13,.63);
        float pool=exp2(-2.25*miss.x*miss.x-1.15*miss.y*miss.y);
        outgoingLight+=side*vec3(.43,.37,.305)*pool*(.42+fresnel);
        float board=abs(deckPoint.x-1.72*round(deckPoint.x/1.72));
        outgoingLight*=1.-.21*smoothstep(.485,.534,board);
        transparency *= clamp(.80+wear*1.38,.32,1.16);
      }
      if(rollingBall.w>.01){
        float gap=max(0.,rollingBall.y-rollingBall.w);
        vec2 off=(deckPoint.xz-rollingBall.xz)/(rollingBall.w+.68*gap);
        float d2=dot(off,off);
        float ao=.54*exp2(-13.*d2)+.27*exp2(-2.8*d2);
        outgoingLight*=1.-ao*exp2(-gap*18.)*(hasDeckShade?.49:1.);
        // At touchdown the separation from the mirror is essentially
        // zero. The dark core vanishes over the first few millimetres.
        if(imageSize.y<0.)outgoingLight*=1.-.88*exp2(-7.4*d2-gap*139.);
      }
      outgoingLight+=varnish;
      #include <opaque_fragment>
      gl_FragColor.a=1.0-transparency;
    `);
  };
}

// One moving sphere for the ball and two for every pin. Estimate the
// blocked solid angle at each vertex. This keeps a pin in its neighbour's
// shade as it tumbles, without per-eye screen-space effects.
export function houseHighlights(material,occluders,maps) {
  material.onBeforeCompile=shader=>{
    Object.assign(shader.uniforms,maps);
    shader.uniforms.bodies={value:occluders};
    shader.vertexShader=`
      #if defined(DRILLED) && !defined(COATED) && !defined(DECK_DETAIL)
        uniform vec4 palms[2];
        varying vec2 palmShade;
      #endif
      #ifdef DECK_OBJECT
        #ifdef DECK_DETAIL
          ${rackLight}
          varying float litFraction;
        #else
          uniform vec4 bodies[21];
        #endif
        varying float visibility;
      #endif
    `+shader.vertexShader.replace("#include <uv_vertex>",`
      #include <uv_vertex>
      #if defined(ENAMEL) && defined(USE_INSTANCING)
        // Repeatable rotation of the printing only. The head pin faces out.
        vMapUv.x += fract(float(gl_InstanceID)*.3727);
      #endif
    `).replace("#include <project_vertex>",`
      #include <project_vertex>
      #ifdef DECK_OBJECT
        vec3 worldP = cameraPosition + transpose(mat3(viewMatrix))*mvPosition.xyz;
        vec3 worldN = inverseTransformDirection(transformedNormal,viewMatrix);
        visibility=1.;
        #if defined(DRILLED) && !defined(COATED) && !defined(DECK_DETAIL)
          // Solid-angle approximation for a nearby grip. One value
          // darkens the short contact patch, the other masks the lamps.
          palmShade=vec2(0.);
          if(palms[0].w+palms[1].w>0.){
            vec3 ray=reflect(normalize(worldP-cameraPosition),worldN);
            for(int i=0;i<2;i++){
              vec3 d=palms[i].xyz-worldP;
              float along=max(0.,dot(ray,d));
              float miss=length(d-ray*along);
              vec2 shade=1.-smoothstep(vec2(.014,.02),vec2(.077,.063),vec2(length(d),miss));
              palmShade=max(palmShade,shade*palms[i].w);
            }
          }
        #endif
        #ifdef DECK_DETAIL
          litFraction=1.;
        #endif
        if(abs(worldP.x)<.89 && worldP.z<-16.9){
          #ifdef DECK_DETAIL
            #if defined(ENAMEL) && defined(USE_INSTANCING)
              int self=gl_InstanceID*2;
            #else
              int self=20;
            #endif
            vec2 v=rackVisibility(worldP,worldN,self);
            visibility=.25+.75*v.x;
            litFraction=v.y;
          #else
            float shade=0.;
            for(int i=0;i<21;i++){
              vec3 delta=bodies[i].xyz-worldP;
              float rec=inversesqrt(dot(delta,delta)+.0001);
              float size=rec*bodies[i].w;
              shade+=saturate(dot(worldN,delta)*rec+.025)*size*size;
            }
            visibility=1./(1.+1.42*shade);
          #endif
        }
      #endif
    `);
    shader.fragmentShader=radiance+`
      #if defined(DRILLED) && !defined(COATED) && !defined(DECK_DETAIL)
        #define HANDHELD
        varying vec2 palmShade;
        const bool handheld=true;
      #else
        const vec2 palmShade=vec2(0.);
        const bool handheld=false;
      #endif
      #ifdef COATED
        ${laneStrips}
        ${inspection}
      #endif
      #ifdef CLOSE_GRIP
        uniform samplerCube gloveMap;
        // The ray starts a full ball radius from the centre of the probe.
        // Walk in metres to keep the fingers attached to their reflections.
        vec4 reflectedHand(vec3 from,vec3 ray,float rough){
          float along=.001;
          float weight=0.;
          vec3 tint=vec3(0.);
          for(int i=0;i<19;i++){
            vec3 d=from+along*ray;
            float lod=.75+min(1.,along*11.)*(1.12+rough*2.);
            vec4 hit=textureLod(gloveMap,d,lod);
            float gap=.074*hit.a/max(.001,hit.b)-length(d);
            float tol=.003+along*.159;
            float shape=(1.-smoothstep(.012+tol,.034+tol,-gap))*
              (1.-smoothstep(.19*tol,1.24*tol,gap));
            float contact=hit.a*shape;
            vec3 arm=vec3(hit.rg,hit.g*1.15)/max(.001,hit.a);
            tint+=arm*max(0.,contact-weight);
            weight=max(weight,contact);
            along=along*1.31+.0015;
          }
          return vec4(tint,weight);
        }
      #endif
      #ifdef DECK_OBJECT
        varying float visibility;
        uniform vec4 bodies[21];
        #ifdef DECK_DETAIL
          varying float litFraction;
          #ifdef DRILLED
            uniform sampler2D boards;
            ${sampleDeck}
          #else
            const bool hasDeckShade=true;
          #endif
        #else
          const float litFraction=1.;
          const bool hasDeckShade=false;
        #endif
      #endif
    `+shader.fragmentShader.replace("#include <opaque_fragment>", `
      vec3 r=inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
      float rim=1.-saturate(dot(normal,normalize(vViewPosition)));
      float spread=roughnessFactor*.16;
      vec3 point=cameraPosition-transpose(mat3(viewMatrix))*vViewPosition;
      vec3 worldNormal=inverseTransformDirection(normal,viewMatrix);
      float deck=1.-smoothstep(-17.90,-16.60,point.z);
      vec2 luminaire=abs(vec2(abs(r.x)-.36,r.z+.14));
      float panels=(1.-smoothstep(.12,.12+spread,luminaire.x))
                   *(1.-smoothstep(.038,.038+spread,luminaire.y))*step(0.,r.y);
      vec3 cove=mix(vec3(.92,.065,.17),vec3(.035,.71,.81),step(0.,r.x));
      float edge=smoothstep(.42,.89,abs(r.x))*exp2(-14.*(r.y-.28)*(r.y-.28));
      vec3 house=(.16+.65*rim)*edge*cove + vec3(1.,.85,.64)*panels;
      vec3 fixtures=vec3(0.);
      vec3 reflectedRoom=environment(r,roughnessFactor*7.4,deck);
      #ifdef DECK_OBJECT
        float cone=max(.014,roughnessFactor*roughnessFactor);
        float recess=smoothstep(-19.87,-19.17,point.z);
        float floorLight=smoothstep(-.075,.11,point.y);
        if(hasDeckShade){
          // Pins can travel on the pit belt or in either flat channel.
          float channel=smoothstep(${LaneSpec.HALF_WIDTH}-.034,${LaneSpec.HALF_WIDTH}+.034,abs(point.x));
          float base=mix(-${LaneSpec.PIT_DEPTH},-${LaneSpec.FLAT_GUTTER_DEPTH}*channel,
            smoothstep(${LaneSpec.DECK_END_Z}-.054,${LaneSpec.DECK_END_Z}+.054,point.z));
          float gap=point.y-base;
          floorLight=.56+.44*smoothstep(-.002,.067,gap);
          recess=.67+.33*recess;
        }
        if(deck>0.){
          // Match the 1.16 x .118 m area source used for the baked light.
          // Intersect the reflected ray with its plane. Widen the footprint
          // with enamel roughness, preserving the energy of a distant strip.
          vec3 centre=vec3(round(point.x/1.72)*1.72,.693,-17.77);
          vec3 toLamp=centre-point;
          vec3 front=vec3(0.,.576,.817);
          float facing=dot(r,front);
          float alongLamp=dot(toLamp,front)/max(.001,facing);
          vec3 local=r*alongLamp-toLamp;
          vec2 delta=abs(vec2(local.x,dot(local.yz,vec2(front.z,-front.y))));
          // Narrower lobe from the polished clear coat above the resin.
          float coat=cone;
          #ifdef DRILLED
            if(hasDeckShade)coat=.009+.39*cone;
          #endif
          float lampBlur=.009+1.36*coat*max(.1,alongLamp);
          vec2 halfSize=vec2(.58,.059);
          vec2 lightBand=1.-smoothstep(halfSize-vec2(lampBlur),halfSize+vec2(lampBlur),delta);
          float strip=lightBand.x*lightBand.y*step(.08,facing)*step(.05,alongLamp)*
            min(1.,.105/lampBlur);
          float upGlow=max(0.,dot(normalize(toLamp),r));
          fixtures+=vec3(1.32,1.27,1.14)*strip*litFraction;
          fixtures+=vec3(.36,.32,.26)*pow(upGlow,27.)*litFraction;
          fixtures+=vec3(.19,.12,.08)*pow(saturate(-r.y),5.);
          // The area reflection replaces the point glint from the shadow key.
          outgoingLight=max(vec3(.0),outgoingLight-deck*reflectedLight.directSpecular*.96);
          float lanePos=abs(toLamp.x);
          float canopy=.43+.70*smoothstep(-19.46,-18.00,point.z);
          float direct=saturate(dot(worldNormal,normalize(toLamp))*.68+.48);
          vec3 tint=mix(vec3(1.05,.84,.60),vec3(1.,.99,.99),smoothstep(-.72,.13,worldNormal.y));
          outgoingLight*=mix(vec3(.79),tint*canopy*(.48+.52*direct),deck);
          #ifdef ENAMEL
            vec3 lampTint=vec3(1.,.947,.865);
            float linearDist=max(.24,dot(toLamp,toLamp)+.17*lanePos);
            float deckPower=(.21+.48/(.28+linearDist))*canopy;
            vec3 enamel=diffuseColor.rgb*(.285+.91*direct)*lampTint*deckPower;
            vec3 kick=vec3(.19,.119,.075)*(.38-.38*worldNormal.y);
            if(hasDeckShade){
              // Cool indirect light and the warm return from the boards
              // remain when a second pin screens the direct lamp.
              enamel=diffuseColor.rgb*(.316+.88*direct*litFraction)*
                vec3(1.,.969,.936)*deckPower;
              kick*=vec3(1.10,1.26,1.38);
              outgoingLight=mix(outgoingLight,enamel+kick*diffuseColor.rgb,.85*deck);
            }else{
              outgoingLight=mix(outgoingLight,enamel+kick*diffuseColor.rgb,.70*deck);
            }
          #endif
          #if defined(DRILLED) && defined(DECK_DETAIL)
            // The underside sees maple and the polished shoulders of the
            // surrounding pins. Carry their fill through the resin pigment.
            if(hasDeckShade){
              float lower=1.-smoothstep(-.66,.27,worldNormal.y);
              outgoingLight*=.39+.61*litFraction;
              outgoingLight+=diffuseColor.rgb*(vec3(.052)+lower*vec3(.37,.217,.135));
              fixtures+=vec3(.75,.73,.69)*strip*litFraction;
              // Project a downward ray onto the actual deck. Light from
              // the ball's own shadow should never read as bright wood.
              float t=max(0.,point.y)/max(.02,-r.y);
              vec3 hit=point+r*t;
              vec2 uv=vec2(.5+hit.x/${LaneSpec.WIDTH},hit.z/${LaneSpec.DECK_END_Z});
              vec3 maple=textureLod(boards,uv,clamp(1.15+log2(1.+48.*coat*t),1.,6.)).rgb;
              float timber=smoothstep(.0,.19,-r.y)*
                (1.-smoothstep(.493,.568,abs(hit.x)))*smoothstep(-19.35,-19.17,hit.z);
              float litDeck=deckVisibility(hit);
              outgoingLight+=maple*(.019+.36*pow(rim,3.8))*timber*litDeck;
              outgoingLight*=1.-.24*timber*(1.-litDeck);
            }
          #endif
        }else outgoingLight*=.79;
        #ifndef COATED
          if(handheld&&deck==0.){
            // Reuse the house probe in stereo. The horizon travels over
            // the sphere and the foul line moves across the reflected wood.
            float lower=1.-smoothstep(-.73,.36,worldNormal.y);
            float floorZ=point.z+point.y*r.z/max(.05,-r.y);
            float line=1.-smoothstep(.008,.022+point.y*.042,abs(floorZ));
            vec3 maple=vec3(.321,.186,.083)*(1.-.86*line);
            vec3 room=mix(reflectedRoom,maple,smoothstep(.06,.4,-r.y));
            outgoingLight*=mix(vec3(.79,.68,.69),vec3(.84,.64,.43),lower);
            outgoingLight+=(diffuseColor.rgb*vec3(.24,.13,.068)+vec3(.007,.005,.0038))*lower;
            outgoingLight*=1.-.63*palmShade.x;
            outgoingLight+=room*(.056+.49*pow(rim,4.6))*(1.-.86*palmShade.y);
            outgoingLight*=.42+.58*smoothstep(.001,.052,point.y);
          }else{
            outgoingLight+=(1.-roughnessFactor)*mix(house*.17,fixtures*.55,deck);
            outgoingLight+=reflectedRoom*(.048+.44*pow(rim,4.));
            outgoingLight+=vec3(.042,.041,.042)*rim*rim;
            outgoingLight*=(1.-.57*rim*deck)*(.14+.86*floorLight)*(.11+.89*recess)*visibility;
          }
        #endif
        #ifdef ENAMEL
          // Bounce off the maple and a glimpse of the passing ball.
          outgoingLight+=vec3(.16,.089,.038)*saturate(-worldNormal.y)*floorLight*visibility*recess;
          vec3 ballDelta=bodies[20].xyz-point;
          float along=dot(ballDelta,r);
          float miss=length(ballDelta-r*max(0.,along));
          // Blur the silhouette in proportion to the ray cone. A far
          // ball subtends a small part of the enamel's specular lobe.
          float coneRadius=.009+max(.0,along)*(.035+1.92*cone);
          float radius=bodies[20].w;
          float area=radius*radius/(radius*radius+coneRadius*coneRadius);
          float reflected=1.-smoothstep(radius-coneRadius,radius+coneRadius,miss);
          float reflectedFraction=area*reflected*step(.0,along);
          outgoingLight=mix(outgoingLight,vec3(.016,.076,.065),
            reflectedFraction*(.072+.44*pow(rim,3.)));
        #endif
        #ifdef DRILLED
          // A tapered capsule for each moving pin, visible only in the
          // glossy cover. It reuses the two centres used by the shade pass.
          if(point.z<-17.45 && point.y>-.05) {
            vec3 bounce=vec3(0.);
            float nearest=1.47;
            for(int k=0;k<20;k+=2) {
              vec3 toPin=bodies[k].xyz-point;
              vec3 dir=(bodies[k+1].xyz-bodies[k].xyz)/.214;
              float cosine=dot(dir,r);
              float at=(cosine*dot(toPin,r)-dot(toPin,dir))/max(.001,1.-cosine*cosine);
              float h=clamp(at,-.1,.236);
              vec3 axis=toPin+dir*h;
              float t=dot(axis,r);
              float d=length(axis-t*r);
              float radius=.063-.036*smoothstep(.01,.132,h)+.018*smoothstep(.159,.208,h);
              radius-=.021*smoothstep(.035,.101,-h);
              float blur=.006+.022*roughnessFactor+t*.018;
              if(t>0. && t<nearest && d<radius+blur && bodies[k].w>.01){
                nearest=t;
                float stripe=(1.-smoothstep(.006,.015,abs(abs(h-.139)-.013)));
                vec3 reflected=mix(vec3(.87,.77,.64),vec3(.76,.026,.023),stripe);
                bounce=reflected*(1.-smoothstep(radius-blur,radius+blur,d))*(1.-t*.62);
              }
            }
            outgoingLight+=bounce*(.047+.47*pow(rim,3.))*(1.-roughnessFactor);
          }
        #endif
      #else
        outgoingLight+=reflectedRoom*(.042+.31*pow(rim,4.));
      #endif
      #ifdef DRILLED
        // Reflect each row of real ceiling fixtures at its own distance.
        // This also makes the highlights travel as the ball passes a light.
        float up=max(.07,r.y);
        float high=step(.10,r.y)*(1.-deck)*exp2(-6.4*roughnessFactor*roughnessFactor);
        if(hasDeckShade){
          // Ceiling rows are visible only through the opening below
          // the masking unit and between the kickbacks.
          float t=max(0.,-17.538-point.z)/max(.008,r.z);
          vec3 gap=point+r*t;
          float clear=(1.-smoothstep(.698,.773,gap.y))*
            (1.-smoothstep(.67,.83,abs(gap.x)))*step(.03,r.z);
          high=step(.104,r.y)*clear*exp2(-6.4*roughnessFactor*roughnessFactor);
        }
        vec2 ceiling=point.xz+(3.17-point.y)*r.xz/up;
        #if defined(COATED) || defined(HANDHELD)
          ceiling=point.xz+(mix(3.118,3.219,step(-2.,ceiling.y))-point.y)*r.xz/up;
        #endif
        float approach=step(-2.,ceiling.y);
        float yLamp=mix(0.,1.4,approach);
        #if defined(COATED) || defined(HANDHELD)
          // The aisle adds 40 cm between the second and third rows.
          yLamp+=.4*step(5.2,ceiling.y);
        #endif
        float pitch=mix(2.6,2.4,approach);
        vec2 spacing=vec2(1.72,pitch);
        vec2 d=abs(mod(ceiling-vec2(0.,yLamp)+.5*spacing,spacing)-.5*spacing);
        float span=mix(.34,.48,approach);
        float width=mix(.090,.145,approach);
        float scatter=(.036+.35*roughnessFactor*roughnessFactor)/up;
        float outside=smoothstep(3.94,4.26,abs(ceiling.x));
        float ends=smoothstep(-16.5,-15.83,ceiling.y)*(1.-smoothstep(9.,9.87,ceiling.y));
        ends*=1.-smoothstep(-4.78,-3.91,ceiling.y)*(1.-smoothstep(.31,.92,ceiling.y));
        vec2 edgeDist=max(vec2(0.),d-vec2(span,width)+.03);
        vec2 blur=vec2(scatter,scatter+.025*abs(r.z)/up);
        vec2 soft=1.-smoothstep(vec2(span,width)-min(.88*blur,vec2(.21,.092)),
          vec2(span,width)+blur,d);
        float lamps=soft.x*soft.y+.33*exp2(-dot(edgeDist,edgeDist)*42.*up);
        #if defined(COATED) || defined(HANDHELD)
          const bool closeEye=true;
        #else
          const bool closeEye=false;
        #endif
        if(hasDeckShade||closeEye){
          // Project the cone of a rough reflection onto the ceiling.
          // Its footprint stretches downlane as elevation falls, so
          // distant rows broaden into a glint instead of aliasing.
          float footprint=(3.17-point.y)*(.018+.30*roughnessFactor*roughnessFactor)/up;
          if(closeEye)footprint=(3.17-point.y)*(.012+.18*roughnessFactor*roughnessFactor)/up;
          vec2 sigma=vec2(span*.68,width*.78)+footprint*vec2(.54,.65/up);
          vec2 v=d/sigma;
          lamps=exp2(-dot(v,v))*clamp(.056/(sigma.x*sigma.y),.035,1.18);
        }
        float intensity=high*(1.-outside)*ends*pow(up,.96);
        float glint=closeEye?1.64:(hasDeckShade?.86:(approach>.5?1.44:1.20));
        // The broad directional key is a proxy for diffuse irradiance.
        // Suppress its circular specular highlight under the real fixtures.
        outgoingLight=max(vec3(0.),outgoingLight-reflectedLight.directSpecular*(1.-deck)*.94);
        #ifndef COATED
          glint*=1.-.91*palmShade.y;
          outgoingLight+=vec3(1.,.92,.82)*glint*lamps*intensity;
          if(!handheld||deck>0.){
            outgoingLight+=vec3(.036,.017,.005)*saturate(-worldNormal.y)*(hasDeckShade?.28:1.);
            float nearLane=smoothstep(-.16,-.08,point.y)*(1.-smoothstep(.009,.074,point.y));
            outgoingLight*=1.-(hasDeckShade?.46:.69)*nearLane;
          }
        #else
          float polish=.022+roughnessFactor*roughnessFactor*.43;
          #ifdef CLOSE_GRIP
            vec3 fromCentre=point-bodies[20].xyz;
            vec4 glove=reflectedHand(fromCentre,r,roughnessFactor);
            vec4 nearHand=textureLod(gloveMap,fromCentre,2.6);
            float gap=.074*nearHand.a/max(.001,nearHand.b)-length(fromCentre);
            float cavity=nearHand.a*(1.-smoothstep(.0015,.027,gap));
            float s=layoutMetres.w;
            float fill=softbox(point,r,polish,vec3(1.16*s,1.35,.61),vec2(1.43,.61));
            float strip=softbox(point,r,polish,vec3(-.69*s,1.07,-.53),vec2(.28,1.35));
          #else
            // Once the lens leaves the approach there are no photographic
            // lights or hands in view. Keep the same polish and wood UVs.
            vec4 glove=vec4(0.);
            float cavity=0.,fill=0.,strip=0.;
          #endif
          float lower=1.-smoothstep(-.7,.32,worldNormal.y);
          vec3 bounce=floorImage(point,r,bodies[20],polish,reflectedRoom);
          #ifdef ROLLING_COVER
            // A second, fainter image of each lamp reaches the cover
            // after a bounce from the varnished boards.
            if(r.y<-.04){
              vec2 hit=point.xz+point.y*r.xz/-r.y;
              float pool=reflectedStrip(hit,vec3(r.x,-r.y,r.z));
              bounce+=vec3(.39,.34,.28)*pool;
            }
            bounce*=mix(vec3(.52,.47,.39),vec3(1.),smoothstep(-.45,.61,worldNormal.y));
            outgoingLight*=mix(vec3(.87,.78,.68),vec3(.95),smoothstep(-.66,.04,worldNormal.y));
            glint*=mix(1.18,1.48,step(.5,approach));
          #endif
          vec3 film=vec3(.86,.94,1.)*(fill*.137+strip*.281);
          film+=vec3(1.,.94,.89)*glint*lamps*intensity;
          float skylight=smoothstep(-.25,.14,r.y);
          film+=bounce*mix(vec3(.079,.069,.055),vec3(.049),skylight)*
            (1.+9.5*pow(rim,4.6));
          // Indirect light turns warm below the equator. The print and
          // resin sit under the coat and stay visible in front of a lamp.
          outgoingLight*=mix(vec3(.76,.62,.61),vec3(.71,.52,.36),lower);
          outgoingLight+=diffuseColor.rgb*lower*vec3(.33,.138,.048);
          float bleed=dot(outgoingLight,vec3(.213,.715,.072));
          outgoingLight=mix(outgoingLight,vec3(bleed),.066);
          float blocked=glove.a*(1.-roughnessFactor*.29);
          outgoingLight*=(1.-.59*cavity)*(1.-.18*blocked);
          outgoingLight+=film*(1.-blocked)+glove.rgb*(.043+.65*pow(rim,4.));
          outgoingLight*=.26+.74*smoothstep(.001,.053,point.y);
        #endif
        // The baked red channel fades into the liner and green encodes depth.
        outgoingLight=mix(vec3(.75,.82,.9)*vColor.g*vColor.g*.42,outgoingLight,vColor.r);
      #endif
      #include <opaque_fragment>
    `);
  };
}


// The mirrored copy is only visible through varnished wood. A pin below
// deck height otherwise becomes a solid upside-down pin above the pit.
// Clip per fragment so a pin can straddle the tail plank or a gutter.
export function laneReflection(material, pitch, width, endZ) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = "varying vec3 reflectedPoint;\n" + shader.vertexShader.replace(
      "#include <project_vertex>", `
      #include <project_vertex>
      vec4 reflected = vec4(transformed, 1.0);
      #ifdef USE_INSTANCING
        reflected = instanceMatrix * reflected;
      #endif
      reflectedPoint = (modelMatrix * reflected).xyz;
      `);
    shader.fragmentShader = "varying vec3 reflectedPoint;\n" + shader.fragmentShader.replace(
      "#include <clipping_planes_fragment>", `
      #include <clipping_planes_fragment>
      if (reflectedPoint.y >= 0.0 || cameraPosition.y <= 0.0) discard;
      vec3 hit = mix(cameraPosition, reflectedPoint, cameraPosition.y / (cameraPosition.y - reflectedPoint.y));
      float across = hit.x - round(hit.x / ${pitch}) * ${pitch};
      if (abs(across) > ${width / 2} || hit.z < ${endZ} || hit.z > 0.0) discard;
      `);
  };
}
