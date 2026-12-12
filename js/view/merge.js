/*
 * merge.js — many static pieces, one draw call.
 *
 * A Quest draws every object twice (once per eye) and each draw call costs CPU
 * time in the browser, so everything that never moves is baked into one
 * geometry per material. A batch collects pieces and builds those meshes:
 *
 *   const batch = createBatch(THREE);
 *   batch.add(geometry, material, matrix?, color?)   matrix: THREE.Matrix4 placing the piece (default:
 *                                                    as it is); color: [r, g, b] 0..1 (or a THREE.Color),
 *                                                    the vertex colour for materials that use them
 *   batch.place(geometry, material, x, y, z, rx?, ry?, rz?, color?)   the same, posed by position + Euler
 *   batch.build(parent) -> [Mesh]                    one mesh per material, added to parent
 *
 * The geometry passed in is not modified or kept, so one geometry can be placed
 * many times. Pieces need a position attribute; normals and uvs are filled in
 * (computed / zero) when missing. A material with vertexColors gets white for
 * pieces given no colour.
 */
export function createBatch(THREE) {
  const groups = new Map();             // material -> [{ geometry, color }]
  const pose = new THREE.Object3D();

  function add(geometry, material, matrix, color) {
    let g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
    if (matrix) g.applyMatrix4(matrix);
    if (!g.attributes.normal) g.computeVertexNormals();
    if (!groups.has(material)) groups.set(material, []);
    groups.get(material).push({ geometry: g, color: color && color.isColor ? [color.r, color.g, color.b] : color });
  }

  function place(geometry, material, x, y, z, rx, ry, rz, color) {
    pose.position.set(x, y, z);
    pose.rotation.set(rx || 0, ry || 0, rz || 0);
    pose.updateMatrix();
    add(geometry, material, pose.matrix, color);
  }

  function build(parent) {
    const meshes = [];
    groups.forEach(function (pieces, material) {
      let n = 0;
      for (const p of pieces) n += p.geometry.attributes.position.count;
      const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), uv = new Float32Array(n * 2);
      const col = material.vertexColors ? new Float32Array(n * 3) : null;
      let at = 0;
      for (const p of pieces) {
        const a = p.geometry.attributes, count = a.position.count;
        pos.set(a.position.array, at * 3);
        nor.set(a.normal.array, at * 3);
        if (a.uv) uv.set(a.uv.array, at * 2);
        if (col) {
          if (a.color) col.set(a.color.array, at * 3);
          else { const c = p.color || [1, 1, 1]; for (let i = 0; i < count; i++) col.set(c, (at + i) * 3); }
        }
        at += count;
        p.geometry.dispose();
      }
      const g = new THREE.BufferGeometry();
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      g.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      g.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
      if (col) g.setAttribute("color", new THREE.BufferAttribute(col, 3));
      g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, material);
      mesh.matrixAutoUpdate = false;
      parent.add(mesh);
      meshes.push(mesh);
    });
    groups.clear();
    return meshes;
  }

  return { add: add, place: place, build: build };
}
