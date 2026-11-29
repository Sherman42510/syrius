import {
  AddEquation,
  CustomBlending,
  HalfFloatType,
  LinearFilter,
  Mesh,
  NoBlending,
  OneFactor,
  OneMinusSrcAlphaFactor,
  OrthographicCamera,
  PlaneGeometry,
  Scene,
  ShaderMaterial,
  UnsignedByteType,
  Vector2,
  WebGLRenderTarget,
} from 'three';

import type {
  Camera,
  Object3D,
  Texture,
  WebGLRenderer,
} from 'three';

const vertexShader = `
varying vec2 vUv;

void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

export function createOrbBloom(renderer: WebGLRenderer) {
  const hdr = renderer.extensions.has(
    'EXT_color_buffer_float'
  );

  const type = hdr ? HalfFloatType : UnsignedByteType;

  const makeTarget = (depthBuffer: boolean) =>
    new WebGLRenderTarget(1, 1, {
      type,
      minFilter: LinearFilter,
      magFilter: LinearFilter,
      depthBuffer,
      stencilBuffer: false,
    });

  const source = makeTarget(true);
  const horizontal = makeTarget(false);
  const vertical = makeTarget(false);

  const blur = new ShaderMaterial({
    uniforms: {
      uSource: { value: null as Texture | null },
      uDirection: { value: new Vector2() },
      uExtract: { value: 1 },
    },
    vertexShader,
    fragmentShader: `
      uniform sampler2D uSource;
      uniform vec2 uDirection;
      uniform float uExtract;
      varying vec2 vUv;

      vec3 sampleLight(vec2 uv) {
        vec3 c = texture2D(uSource, uv).rgb;
        float brightness = max(c.r, max(c.g, c.b));

        return c * mix(
          1.0,
          smoothstep(0.32, 0.95, brightness),
          uExtract
        );
      }

      void main() {
        vec3 result = sampleLight(vUv) * 0.227027;

        result += sampleLight(
          vUv + uDirection * 1.384615
        ) * 0.316216;

        result += sampleLight(
          vUv - uDirection * 1.384615
        ) * 0.316216;

        result += sampleLight(
          vUv + uDirection * 3.230769
        ) * 0.070270;

        result += sampleLight(
          vUv - uDirection * 3.230769
        ) * 0.070270;

        gl_FragColor = vec4(result, 1.0);
      }
    `,
    blending: NoBlending,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const composite = new ShaderMaterial({
    uniforms: {
      uSource: { value: vertical.texture },
      uStrength: { value: 1 },
    },
    vertexShader,
    fragmentShader: `
      uniform sampler2D uSource;
      uniform float uStrength;
      varying vec2 vUv;

      void main() {
        vec3 light = max(
          texture2D(uSource, vUv).rgb,
          vec3(0.0)
        );

        float peak = max(light.r, max(light.g, light.b));
        float amount = 0.36 * (1.0 - exp(-peak * uStrength));
        light = light / max(peak, 0.0001) * amount;

        float alpha = max(
          light.r,
          max(light.g, light.b)
        );

        gl_FragColor = vec4(light, alpha);
      }
    `,
    transparent: true,
    blending: CustomBlending,
    blendEquation: AddEquation,
    blendSrc: OneFactor,
    blendDst: OneMinusSrcAlphaFactor,
    blendEquationAlpha: AddEquation,
    blendSrcAlpha: OneFactor,
    blendDstAlpha: OneMinusSrcAlphaFactor,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

  const postScene = new Scene();
  const postCamera = new OrthographicCamera(
    -1, 1, 1, -1, 0, 1
  );

  const geometry = new PlaneGeometry(2, 2);
  const quad = new Mesh(geometry, blur);
  quad.frustumCulled = false;
  postScene.add(quad);

  const size = new Vector2();

  let width = 1;
  let height = 1;

  console.info(
    '[Orb Bloom] Initialisation',
    hdr ? 'HDR 16 bits' : 'SDR'
  );

  return {
    render(
      scene: Scene,
      camera: Camera,
      model: Object3D,
      strength: number,
      maxDimension: number,
      orbSize: number,
      layoutWidth: number,
    ) {
      if (!scene.children.includes(model)) {
        throw new Error('Groupe GLB introuvable');
      }

      renderer.getDrawingBufferSize(size);

      const limit = Math.max(320, Math.min(1280, maxDimension));

      const factor = Math.min(
        limit >= 1280 ? 0.75 : 0.5,
        limit / Math.max(1, size.x, size.y)
      );

      const w = Math.max(1, Math.round(size.x * factor));
      const h = Math.max(1, Math.round(size.y * factor));

      if (w !== width || h !== height) {
        width = w;
        height = h;

        source.setSize(w, h);
        horizontal.setSize(w, h);
        vertical.setSize(w, h);
      }

      const radius = Math.max(
        1,
        Math.min(
          3,
          orbSize / Math.max(1, layoutWidth) * w / 75
        )
      );

      const previousTarget = renderer.getRenderTarget();
      const previousAutoClear = renderer.autoClear;

      // Seul le GLB contribue au halo lumineux.
      const hidden = scene.children.filter(
        child => child !== model && child.visible
      );

      try {
        hidden.forEach(child => {
          child.visible = false;
        });

        renderer.autoClear = true;

        // Capture du modele.
        renderer.setRenderTarget(source);
        renderer.render(scene, camera);

        // Flou horizontal.
        quad.material = blur;
        blur.uniforms.uSource!.value = source.texture;
        blur.uniforms.uExtract!.value = 1;
        blur.uniforms.uDirection!.value.set(
          radius / width, 0
        );

        renderer.setRenderTarget(horizontal);
        renderer.render(postScene, postCamera);

        // Flou vertical.
        blur.uniforms.uSource!.value =
          horizontal.texture;

        blur.uniforms.uExtract!.value = 0;
        blur.uniforms.uDirection!.value.set(
          0, radius / height
        );

        renderer.setRenderTarget(vertical);
        renderer.render(postScene, postCamera);

        // Superposition lumineuse sans effacer le canvas.
        quad.material = composite;
        composite.uniforms.uStrength!.value = strength;

        renderer.setRenderTarget(previousTarget);
        renderer.autoClear = false;
        renderer.render(postScene, postCamera);

      } finally {
        hidden.forEach(child => {
          child.visible = true;
        });

        renderer.setRenderTarget(previousTarget);
        renderer.autoClear = previousAutoClear;
      }
    },

    dispose() {
      source.dispose();
      horizontal.dispose();
      vertical.dispose();
      geometry.dispose();
      blur.dispose();
      composite.dispose();
    },
  };
}
