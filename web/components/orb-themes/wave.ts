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

    float angle = atan(p.y, p.x);
    float r = length(p.xy);

    float wave = 0.68 +
      sin(angle * 18.0 - uTime * 3.0) *
      (0.025 + uSpeech * 0.18);

    float band = exp(
      -pow((r - wave) * 55.0, 2.0)
    );

    float inner = exp(
      -pow((r - 0.45) * 35.0, 2.0)
    );

    color = uColor * 0.025;
    color += uColor * band *
      (0.8 + uEnergy * 0.8);
    color += uAccent * inner *
      (0.2 + uSpeech);
    color += uColor * fresnel * 0.4;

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

export const waveTheme: OrbThemeDefinition = {
  id: 'wave',
  vertexShader: orbVertexShader,
  fragmentShader,
  haloVertexShader,
  haloFragmentShader,
};
