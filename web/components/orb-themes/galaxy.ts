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

    float r = length(p.xy);
    float angle = atan(p.y, p.x);

    float spiral = sin(
      angle * 3.0 - r * 12.0 + uTime * 0.35
    );

    float clouds = pow(
      0.5 + 0.5 * spiral, 3.0
    );

    vec3 cell = floor(p * 85.0);
    float noise = fract(sin(dot(
      cell, vec3(12.9898, 78.233, 37.719)
    )) * 43758.5453);

    float stars = step(0.992, noise);

    color = mix(uColor, uAccent, clouds) *
      clouds * (0.3 + uEnergy * 0.5);

    color += uAccent * stars *
      (0.7 + uSpeech * 1.5);

    color += uColor * exp(-r * 7.0) *
      (0.5 + uSpeech);
    color += uAccent * fresnel * 0.5;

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

export const galaxyTheme: OrbThemeDefinition = {
  id: 'galaxy',
  vertexShader: orbVertexShader,
  fragmentShader,
  haloVertexShader,
  haloFragmentShader,
};
