import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/**
 * Safely normalizes and merges an array of BufferGeometries into a single
 * draw-call-friendly BufferGeometry, disposing all temporary source geometries.
 */
export function mergeAndDispose(geos) {
  if (!geos || geos.length === 0) return null;
  if (geos.length === 1) return geos[0];

  const normalized = geos.map((g) => {
    const ng = g.index ? g.toNonIndexed() : g;
    if (!ng.attributes.normal) ng.computeVertexNormals();
    if (!ng.attributes.uv) {
      const count = ng.attributes.position.count;
      ng.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2));
    }
    // Strip any extra attributes so all geometries match cleanly
    for (const key of Object.keys(ng.attributes)) {
      if (key !== 'position' && key !== 'normal' && key !== 'uv') {
        ng.deleteAttribute(key);
      }
    }
    if (ng !== g) g.dispose();
    return ng;
  });

  const merged = mergeGeometries(normalized, false);
  for (const g of normalized) g.dispose();
  return merged;
}
