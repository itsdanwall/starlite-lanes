// A desktop-only close lens. Depth in the camera's projection is linearised
// before the thin-lens circle of confusion is computed. Reject near samples
// from other depth layers so the fingers don't glow into the wood.
export function closeLens(T,renderer){
  const scene=new T.Scene(),ortho=new T.OrthographicCamera(-1,1,1,-1,0,1);
  const hdr=renderer.extensions.has("EXT_color_buffer_float");
  const uniforms={image:{value:null},depth:{value:null},pixel:{value:new T.Vector2()},
    nearClip:{value:0},farClip:{value:1},focus:{value:.5},aperture:{value:.007}};
  const m=new T.ShaderMaterial({
    depthTest:false,depthWrite:false,uniforms,
    vertexShader:`
      varying vec2 coord;
      void main(){
        coord=uv;
        gl_Position=vec4(position.xy,0.,1.);
      }
    `,
    fragmentShader:`
      varying vec2 coord;
      uniform sampler2D image,depth;
      uniform vec2 pixel;
      uniform float nearClip,farClip,focus,aperture;
      float metres(vec2 at){
        float d=texture2D(depth,at).r;
        return (nearClip*farClip)/(farClip-(farClip-nearClip)*d);
      }
      float brightness(vec3 rgb){return dot(rgb,vec3(.213,.715,.072));}
      // Tiny raster gaps at grazing silhouettes can let a single sample
      // of a distant lamp through. Limit isolated peaks to the envelope
      // of the adjacent pixels before they spread through the depth blur.
      vec3 highlight(vec2 at){
        vec3 c=texture2D(image,at).rgb;
        float level=brightness(c);
        vec2 x=vec2(pixel.x,0.),y=vec2(0.,pixel.y);
        float l=max(brightness(texture2D(image,at+x).rgb),brightness(texture2D(image,at-x).rgb));
        float m=max(brightness(texture2D(image,at+y).rgb),brightness(texture2D(image,at-y).rgb));
        return c*min(1.,(.005+1.12*max(l,m))/max(level,.0001));
      }
      void main(){
        float z=metres(coord);
        float delta=abs(z-focus);
        float blur=aperture*max(0.,delta-.081)/(z*focus);
        float radius=min(.024,blur)/pixel.y;
        vec3 colour=highlight(coord);
        if(radius>.72){
          vec3 sum=colour;
          float total=1.;
          vec2 d=vec2(0.,1.);
          mat2 twist=mat2(-.737369,.67549,-.67549,-.737369);
          for(int i=0;i<21;i++){
            d=twist*d;
            vec2 point=coord+pixel*radius*sqrt((float(i)+.5)/21.)*d;
            float other=metres(point);
            float w=smoothstep(.44,.76,other/z);
            w*=smoothstep(.042,.11,abs(other-focus));
            sum+=texture2D(image,point).rgb*w;
            total+=w;
          }
          colour=mix(colour,sum/total,smoothstep(.72,1.5,radius));
        }
        // Smooth highlight shoulder and a slight lift in deep shadows.
        colour*=vec3(.99,1.,1.025);
        gl_FragColor=vec4(colour+vec3(.0028,.0032,.0036),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  });
  const canvas=new T.Mesh(new T.PlaneGeometry(2,2),m);
  scene.add(canvas);
  const dims=new T.Vector2();
  let lens;
  function release(){lens?.dispose();lens=null;}
  function draw(world,eye,distance,aperture=.0068){
    renderer.getDrawingBufferSize(dims);
    const scale=Math.min(1,2560/dims.x,1600/dims.y);
    const w=Math.round(dims.x*scale),h=Math.round(dims.y*scale);
    if(!lens||lens.width!==w||lens.height!==h){
      release();
      lens=new T.WebGLRenderTarget(w,h,{
        type:hdr?T.HalfFloatType:T.UnsignedByteType,
        depthTexture:new T.DepthTexture(w,h),
        samples:Math.min(4,renderer.capabilities.maxSamples)
      });
      uniforms.image.value=lens.texture;
      uniforms.depth.value=lens.depthTexture;
      uniforms.pixel.value.set(1/w,1/h);
    }
    uniforms.nearClip.value=eye.near;uniforms.farClip.value=eye.far;
    uniforms.focus.value=distance;uniforms.aperture.value=aperture;
    const prev=renderer.getRenderTarget();
    try{
      renderer.setRenderTarget(lens);
      renderer.render(world,eye);
    }finally{renderer.setRenderTarget(prev);}
    renderer.render(scene,ortho);
  }
  return {draw,release};
}
