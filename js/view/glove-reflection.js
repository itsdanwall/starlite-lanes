// The hand can cover several ceiling panels in the ball's reflection.
// A cubemap at the centre stores the incoming colour and inverse distance
// to the actual deformed glove. Only the close lens needs this pass.
export function gloveReflection(T,arms){
  const size=192;
  const target=new T.WebGLCubeRenderTarget(size,{minFilter:T.LinearMipmapLinearFilter,magFilter:T.LinearFilter,
    generateMipmaps:true,depthBuffer:true});
  const camera=new T.CubeCamera(.027,1.15,target);
  const scene=new T.Scene(),colour=new T.Color();
  const parts=Object.values(arms).flatMap(arm=>[arm.mesh,arm.tube]).map(source=>{
    const mat=new T.MeshBasicMaterial({side:T.DoubleSide,map:source.material.map,vertexColors:true});
    mat.onBeforeCompile=shader=>{
      shader.vertexShader="varying vec3 fromCentre;\n"+shader.vertexShader.replace("#include <project_vertex>",
        "#include <project_vertex>\nfromCentre=mvPosition.xyz;");
      shader.fragmentShader="varying vec3 fromCentre;\n"+shader.fragmentShader.replace("#include <opaque_fragment>",
        // Coverage stays separate from inverse depth. A filtered edge with
        // half coverage must never double the estimated ray distance.
        "gl_FragColor=vec4(outgoingLight.rg,min(.999,.074/length(fromCentre)),1.);");
    };
    const copy=new T.Mesh(source.geometry,mat);
    copy.frustumCulled=false;
    copy.morphTargetInfluences=source.morphTargetInfluences;
    copy.matrixAutoUpdate=false;
    scene.add(copy);
    return {copy,source};
  });
  function sample(renderer,centre){
    for(const {source,copy} of parts){
      copy.visible=source.visible;
      if(!copy.visible)continue;
      source.updateMatrix();
      copy.matrix.copy(source.matrix);
      copy.matrixWorldNeedsUpdate=true;
    }
    camera.position.fromArray(centre);
    renderer.getClearColor(colour);
    const alpha=renderer.getClearAlpha(),auto=renderer.autoClear;
    try{
      renderer.setClearColor(0,0);
      renderer.autoClear=true;
      camera.update(renderer,scene);
    }finally{
      renderer.autoClear=auto;
      renderer.setClearColor(colour,alpha);
    }
    return target.texture;
  }
  return {sample,release(){target.dispose();}};
}
