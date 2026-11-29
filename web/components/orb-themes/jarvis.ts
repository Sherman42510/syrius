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

    float rings = pow(
      0.5 + 0.5 * cos(r * 38.0), 12.0
    );

    float segments = smoothstep(
      -0.15, 0.2,
      sin(angle * 12.0 + uTime * 0.8)
    );

    float scan = pow(
      0.5 + 0.5 * cos(angle - uTime * 1.5),
      20.0
    );

    color = uColor * 0.035;
    color += uColor * rings * segments *
      (0.7 + uEnergy * 0.6);
    color += uAccent * scan * rings;
    color += uAccent * pow(facing, 16.0) *
      (0.4 + uSpeech * 1.8);
    color += uColor * fresnel * 0.8;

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

export const jarvisTheme: OrbThemeDefinition = {
  id: 'jarvis',
  vertexShader: orbVertexShader,
  fragmentShader,
  haloVertexShader,
  haloFragmentShader,
};
