import {
  orbVertexShader,
  haloVertexShader,
  haloFragmentShader,
} from '../orb-shaders';

import type { OrbThemeDefinition } from './registry';

const fragmentShader = /* glsl */ `
  uniform vec3 uColor;
  uniform vec3 uAccent;
  uniform float uTime;
  uniform float uEnergy;
  uniform float uSpeech;
  uniform float uShimmer;
  uniform float uWebSearch;

  varying vec3 vNormal;
  varying vec3 vViewPosition;
  varying vec3 vSurface;

  void main() {
    vec3 n = normalize(vNormal);
    vec3 view = normalize(vViewPosition);
    float facing = max(dot(n, view), 0.0);
    float fresnel = pow(1.0 - facing, 2.0);
    vec3 p = normalize(vSurface);
    vec3 color = vec3(0.0);

    float plasma = sin(
      p.x * 13.0 +
      sin(p.y * 11.0 + uTime * 0.7) * 3.0
    );

    plasma += sin(
      p.z * 17.0 +
      sin(p.x * 9.0 - uTime * 0.5) * 2.0
    );

    float heat = clamp(
      plasma * 0.25 + 0.5, 0.0, 1.0
    );

    color = mix(
      uAccent * 0.25,
      uColor * 1.4,
      heat
    );

    color += uColor * pow(heat, 6.0) *
      (0.5 + uSpeech * 1.8);

    color += uAccent * fresnel *
      (0.8 + uEnergy * 0.6);

    float searchRim =
      1.0 - smoothstep(0.025, 0.19, facing);

    color = mix(
      color,
      vec3(1.0, 0.025, 0.055),
      searchRim * uWebSearch
    );

    gl_FragColor = vec4(color, 1.0);
    #include <colorspace_fragment>
  }
`;

export const starTheme: OrbThemeDefinition = {
  id: 'star',
  vertexShader: orbVertexShader,
  fragmentShader,
  haloVertexShader,
  haloFragmentShader,
};
