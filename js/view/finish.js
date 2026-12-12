// The lanes are a static world-space batch. Project a reflected sightline
// onto the ceiling for the soft edge of each fixture in the oil. The actual
// pin and marquee reflections still come from the inverted geometry.
export function lacquer(material) {
  material.onBeforeCompile = shader => {
    shader.vertexShader = "varying vec3 deckPoint;\n" + shader.vertexShader.replace(
      "#include <begin_vertex>", "#include <begin_vertex>\ndeckPoint = position;");
    shader.fragmentShader = "varying vec3 deckPoint;\n" + shader.fragmentShader.replace(
      "#include <opaque_fragment>", `
      vec3 sight = normalize(deckPoint - cameraPosition);
      float glance = 1.0 - saturate(-sight.y);
      vec2 roof = deckPoint.xz + sight.xz * (3.19 / max(0.04, -sight.y));
      vec2 d = abs(mod(roof + vec2(0.86,1.3),vec2(1.72,2.6)) - vec2(0.86,1.3));
      float falloff = smoothstep(-18.0,-15.6,roof.y) * (1.0-smoothstep(-5.2,-3.4,roof.y));
      float streak = exp2(-9.0*d.x*d.x - 2.4*d.y*d.y) * falloff;
      float outer = smoothstep(2.6,5.8,abs(roof.x));
      vec3 tint = mix(vec3(1.0,0.058,0.15),vec3(0.01,0.65,0.85),step(0.0,roof.x));
      outgoingLight += 0.41 * vec3(1.0,0.78,0.50) * streak * (1.0-outer);
      outgoingLight += tint * outer * (0.055 + 0.15 * streak);
      #include <opaque_fragment>
      gl_FragColor.a = 1.0 - (0.055 + 0.72 * pow(glance, 5.0));
      `);
  };
}

// A few broad reflections from the house lights and side coves. No cubemap
// capture or postprocessing pass. The reflected direction follows each eye.
export function houseHighlights(material) {
  material.onBeforeCompile = shader => {
    shader.fragmentShader = shader.fragmentShader.replace("#include <opaque_fragment>", `
      vec3 r = inverseTransformDirection(reflect(-normalize(vViewPosition),normal),viewMatrix);
      float rim = 1.0 - saturate(dot(normal,normalize(vViewPosition)));
      #ifdef DECK_OBJECT
        // Keep the shaded side of curved surfaces readable on the small
        // sRGB monitors, where bright diffuse lighting clips to white.
        vec3 worldNormal = inverseTransformDirection(normal,viewMatrix);
        float key = dot(worldNormal,vec3(-0.72,0.60,0.35));
        outgoingLight *= (0.44 + 0.42*smoothstep(-0.75,0.85,key)) * (1.0 - 0.28*rim);
      #endif
      float spread = roughnessFactor * 0.21;
      vec2 luminaire = abs(vec2(abs(r.x)-0.36,r.z+0.14));
      float panels = (1.0-smoothstep(0.12,0.12+spread,luminaire.x))
                   * (1.0-smoothstep(0.038,0.038+spread,luminaire.y)) * step(0.0,r.y);
      vec3 cove = mix(vec3(0.92,0.065,0.17),vec3(0.035,0.71,0.81),step(0.0,r.x));
      float edge = smoothstep(0.42,0.89,abs(r.x)) * exp2(-14.0*(r.y-0.28)*(r.y-0.28));
      outgoingLight += (0.16+0.65*rim) * edge * cove * (1.0 - roughnessFactor);
      outgoingLight += vec3(1.0,0.85,0.64) * (1.0-roughnessFactor) * panels;
      outgoingLight += vec3(0.052,0.064,0.095) * rim*rim;
      #ifdef DECK_OBJECT
        // Light falls off behind the tail plank and under the gutter lip.
        vec3 point = cameraPosition - transpose(mat3(viewMatrix)) * vViewPosition;
        float pit = 1.0 - smoothstep(-19.80, -19.08, point.z);
        float low = 1.0 - smoothstep(-0.10, 0.065, point.y);
        outgoingLight *= (1.0 - 0.68*pit) * (1.0 - 0.48*low);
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
