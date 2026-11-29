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

    vec3 facets = normalize(
      floor(n * 7.0 + 0.5) / 7.0
    );

    vec3 light = normalize(vec3(
      sin(uTime * 0.3),
      0.8,
      1.2
    ));

    float diffuse = max(
      dot(facets, light), 0.0
    );

    float reflection = pow(
      max(dot(
        facets, normalize(light + view)
      ), 0.0),
      32.0
    );

    color = mix(
      uColor,
      uAccent,
      diffuse
    ) * (0.15 + diffuse * 0.55);

    color += uAccent * reflection *
      (1.0 + uSpeech * 2.0);

    color += uColor * fresnel *
      (0.7 + uEnergy * 0.4);

    color += uAccent * uShimmer * 0.15;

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

export const crystalTheme: OrbThemeDefinition = {
  id: 'crystal',
  vertexShader: orbVertexShader,
  fragmentShader,
  haloVertexShader,
  haloFragmentShader,
};
