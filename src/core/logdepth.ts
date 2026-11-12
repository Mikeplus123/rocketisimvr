/**
 * The renderer uses a logarithmic depth buffer (real-scale distances in
 * flight). Built-in materials handle that themselves; hand-written shaders
 * must write the same depth or they sort wrongly against everything else.
 */
import type * as THREE from 'three';

/**
 * Adds the log-depth shader chunks to a ShaderMaterial. `main()` has to be
 * the last function of both shaders.
 */
export function patchLogDepth<T extends THREE.ShaderMaterial>(mat: T): T {
  if (!mat.vertexShader.includes('logdepthbuf_vertex')) {
    const v = mat.vertexShader;
    const end = v.lastIndexOf('}');
    mat.vertexShader = `#include <common>\n#include <logdepthbuf_pars_vertex>\n${v.slice(0, end)}\n#include <logdepthbuf_vertex>\n}${v.slice(end + 1)}`;
  }
  if (!mat.fragmentShader.includes('logdepthbuf_fragment')) {
    mat.fragmentShader = `#include <logdepthbuf_pars_fragment>\n${mat.fragmentShader.replace(/void\s+main\s*\(\s*\)\s*\{/, (m) => `${m}\n#include <logdepthbuf_fragment>\n`)}`;
  }
  mat.needsUpdate = true;
  return mat;
}
