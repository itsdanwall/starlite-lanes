// Desktop-only, contact-scale shading. Derive view-space occlusion from
// the actual bones and tendons. The translucent shell never writes depth.
export function anatomyLens(T,renderer){
  const scene=new T.Scene(),eye=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const size=new T.Vector2();
  const uniforms={image:{value:null},depth:{value:null},pixel:{value:new T.Vector2()},
    unproject:{value:new T.Matrix4()},scale:{value:1},centre:{value:new T.Vector2()}};
  const material=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,uniforms,
    vertexShader:`
      varying vec2 coord;
      void main(){coord=uv;gl_Position=vec4(position.xy,0.,1.);}
    `,
    fragmentShader:`
      varying vec2 coord;
      uniform sampler2D image,depth;
      uniform vec2 pixel,centre;
      uniform mat4 unproject;
      uniform float scale;
      vec3 point(vec2 uv){
        vec4 p=unproject*vec4(2.*uv-1.,2.*texture2D(depth,uv).r-1.,1.);
        return p.xyz/p.w;
      }
      float occlusion(vec3 p){
        vec3 a=point(coord+vec2(pixel.x,0.))-p,b=p-point(coord-vec2(pixel.x,0.));
        vec3 c=point(coord+vec2(0.,pixel.y))-p,d=p-point(coord-vec2(0.,pixel.y));
        vec3 normal=normalize(cross(abs(a.z)<abs(b.z)?a:b,abs(c.z)<abs(d.z)?c:d));
        float radius=min(96.,.022*scale/-p.z);
        float ao=0.;
        vec2 dir=vec2(.73,.68);
        mat2 turn=mat2(-.737369,.67549,-.67549,-.737369);
        for(int i=0;i<20;i++){
          dir=turn*dir;
          float fraction=(float(i)+.5)/20.;
          vec3 v=point(coord+pixel*dir*(1.+fraction*fraction*radius))-p;
          float dist=max(.0001,length(v));
          float h=max(0.,dot(v,normal)/dist-.12);
          ao+=h*(1.-smoothstep(.008,.032,dist));
        }
        return max(.28,1.-ao*.135);
      }
      void main(){
        vec3 p=point(coord);
        vec4 layer=texture2D(image,coord);
        float ao=texture2D(depth,coord).x>.99999?1.:occlusion(p);
        vec2 uv=(coord-centre)*vec2(pixel.y/pixel.x,1.);
        float halo=exp(-3.7*dot(uv,uv));
        vec3 backdrop=mix(vec3(.004,.008,.014),vec3(.032,.063,.084),halo);
        gl_FragColor=vec4(layer.rgb*ao+backdrop*(1.-layer.a),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  scene.add(new T.Mesh(new T.PlaneGeometry(2,2),material));
  let target;
  const old=new T.Color();
  function release(){target?.dispose();target=null;}
  function draw(world,camera){
    renderer.getDrawingBufferSize(size);
    const k=Math.min(1,2400/size.x,1600/size.y);
    const w=Math.round(size.x*k),h=Math.round(size.y*k);
    if(target?.width!==w||target.height!==h){
      release();
      target=new T.WebGLRenderTarget(w,h,{
        type:renderer.extensions.has("EXT_color_buffer_float")?T.HalfFloatType:T.UnsignedByteType,
        depthTexture:new T.DepthTexture(w,h),samples:Math.min(4,renderer.capabilities.maxSamples)
      });
      uniforms.image.value=target.texture;uniforms.depth.value=target.depthTexture;
      uniforms.pixel.value.set(1/w,1/h);
    }
    const projection=camera.projectionMatrix.elements;
    uniforms.scale.value=.5*h*projection[5];
    uniforms.centre.value.set(.5-.5*projection[8],.5-.5*projection[9]);
    uniforms.unproject.value.copy(camera.projectionMatrixInverse);
    const before=renderer.getRenderTarget(),alpha=renderer.getClearAlpha();
    const auto=renderer.autoClear,shadows=renderer.shadowMap.enabled;
    renderer.getClearColor(old);
    try{
      renderer.shadowMap.enabled=false;renderer.autoClear=true;
      renderer.setClearColor(0,0);renderer.setRenderTarget(target);renderer.render(world,camera);
      renderer.setRenderTarget(before);renderer.render(scene,eye);
    }finally{
      renderer.setRenderTarget(before);renderer.setClearColor(old,alpha);
      renderer.shadowMap.enabled=shadows;renderer.autoClear=auto;
    }
  }
  return {draw,release};
}
