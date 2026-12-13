// A reflected eye under the lane, with the wood itself as its near plane.
// The off-axis projection of the release viewer has to survive reflection.
// Only used by flat screens. Immersive play uses the existing instances.
export function reflectedEye(T){
  const reflected=new T.PerspectiveCamera();
  reflected.matrixAutoUpdate=false;
  const plane=new T.Vector4(),far=new T.Vector4();
  function reflect(eye){
    eye.updateWorldMatrix(true,false);
    reflected.copy(eye,false);
    reflected.matrixAutoUpdate=false;
    const m=reflected.matrix.copy(eye.matrixWorld).elements;
    // Reflect every basis vector and the origin in world Y. Flip the
    // local horizontal axis too so back-face culling stays correct.
    for(const i of [1,5,9,13])m[i]*=-1;
    for(const i of [0,1,2])m[i]*=-1;
    reflected.updateMatrixWorld(true);
    const p=reflected.projectionMatrix;
    p.elements[8]*=-1;
    // y = 0 in reflected camera coordinates. Scale to preserve the far
    // corner of the frustum opposite the new, tilted near plane.
    plane.set(m[1],m[5],m[9],m[13]-.001);
    const inv=reflected.projectionMatrixInverse.copy(p).invert();
    far.set(Math.sign(plane.x)||1,Math.sign(plane.y)||1,1,1).applyMatrix4(inv);
    const distance=far.dot(plane);
    if(distance<.001)return null;
    plane.multiplyScalar(2/distance);
    const a=p.elements;
    a[2]=plane.x-a[3];a[6]=plane.y-a[7];
    a[10]=plane.z-a[11];a[14]=plane.w-a[15];
    inv.copy(p).invert();
    return reflected;
  }
  return reflect;
}

export function planarFloor(T,{scene,mirror,wood,pass,skip}){
  const reflect=reflectedEye(T),size=new T.Vector2();
  let target;
  function draw(renderer,eye,render){
    if(renderer.xr.isPresenting)return render();
    const reflected=reflect(eye);
    if(!reflected)return render();
    renderer.getDrawingBufferSize(size);
    const scale=Math.min(.52,896/size.x,640/size.y);
    const w=Math.max(1,Math.round(size.x*scale)),h=Math.max(1,Math.round(size.y*scale));
    if(!target){
      target=new T.WebGLRenderTarget(w,h,{
        minFilter:T.LinearMipmapLinearFilter,generateMipmaps:true,
        type:renderer.extensions.has("EXT_color_buffer_float")?T.HalfFloatType:T.UnsignedByteType
      });
    }else if(w!==target.width||h!==target.height)target.setSize(w,h);
    const previous=renderer.getRenderTarget(),xr=renderer.xr.enabled;
    const shadows=renderer.shadowMap.enabled,old=skip.map(o=>o.visible);
    try{
      pass.emission.value=target.texture.type===T.HalfFloatType?1:0;
      mirror.visible=false;
      wood.visible=false;
      for(const o of skip)o.visible=false;
      renderer.xr.enabled=false;renderer.shadowMap.enabled=false;
      renderer.setRenderTarget(target);
      renderer.render(scene,reflected);
    }finally{
      pass.emission.value=0;
      renderer.setRenderTarget(previous);
      renderer.xr.enabled=xr;renderer.shadowMap.enabled=shadows;
      skip.forEach((o,i)=>o.visible=old[i]);
      wood.visible=mirror.visible=true;
    }
    try{
      pass.map.value=target.texture;
      // Negative height selects the desktop mirror. Negative width
      // also requests an analytic lamp boost on byte-only devices.
      pass.size.set(target.texture.type===T.HalfFloatType?w:-w,-h);
      mirror.visible=false;
      render();
    }finally{
      pass.size.set(0,0);
      pass.map.value=pass.target.texture;
      mirror.visible=true;
    }
  }
  return draw;
}
