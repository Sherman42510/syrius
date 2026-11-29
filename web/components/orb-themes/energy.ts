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

    float flow = sin(
      p.x * 11.0 +
      p.y * 8.0 +
      sin(p.z * 7.0 + uTime * 1.2) * 2.0
      - uTime * 1.8
    );

    float filaments = pow(
      max(0.0, 1.0 - abs(flow)),
      5.0
    );

    float currents = sin(
      p.y * 17.0 +
      p.z * 9.0 +
      sin(p.x * 6.0 - uTime) * 3.0
      + uTime * 1.5
    );

    float energy = pow(
      max(0.0, 1.0 - abs(currents)),
      7.0
    );

    float pulse = 0.85 +
      0.15 * sin(uTime * 2.0);

    vec3 color = mix(
      uColor,
      uAccent,
      p.y * 0.5 + 0.5
    ) * 0.12;

    color += uColor * filaments *
      (0.65 + uEnergy * 0.65);

    color += uAccent * energy *
      (0.45 + uSpeech * 1.5);

    color += uColor * fresnel *
      (0.8 + uEnergy * 0.4);

    color += uAccent *
      pow(facing, 8.0) *
      (0.2 + uSpeech * 0.7);

    color *= pulse;
    color += uAccent * filaments *
      uShimmer * 0.3;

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

export const energyTheme: OrbThemeDefinition = {
  id: 'energy',
  vertexShader: orbVertexShader,
  fragmentShader,
  haloVertexShader,
  haloFragmentShader,
};
