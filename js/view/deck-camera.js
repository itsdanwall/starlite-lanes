// Both screens use the same sightline under the masking unit. A slight
// offset separates pins that overlap when looking straight down the lane.
export function deckCamera(THREE) {
  const camera = new THREE.PerspectiveCamera(24, 16 / 9, 0.18, 6);
  camera.position.set(0.21, 0.71, -16.68);
  camera.lookAt(0, 0.145, -18.54);
  camera.layers.set(1);
  return camera;
}
