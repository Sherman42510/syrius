import {
  Color, DoubleSide, Mesh, ShaderMaterial, SphereGeometry,
  type Material, type Object3D,
} from 'three';
import { resolveOrbGraphics, resolveNebulaEffects, resolveNebulaStates, NEBULA_STATES } from '../../../../shared/orb-themes';
import type { OrbRenderFrame } from './types';

// Internal, trusted shaders. Imported GLBs never supply executable code.
const normalize = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
const roles: Record<string, number> = {
  voilesdelumiere: 0,
  aretesdesvoiles: 1,
  lueurdesvoiles: 2,
  pointssurlesvoiles: 3,
  enveloppeholographique: 4,
  orbitesfines: 5,
  haloorbital: 6,
  noeudsorbitaux: 7,
};
const oldCore = [
  'vortexfilaments', 'vortexdiffusion', 'turbulences',
  'nebuleuseinterne', 'noyaublanc', 'auradunoyau',
];

const surfaceVertex = `
varying vec4 vTint;
varying vec3 vNormalView;
varying vec3 vLocal;
uniform float uTime;
uniform float uRole;
uniform float uStateMovement;
uniform float uVoice;
uniform float uListening;
uniform float uThinking;
uniform float uSpeaking;
uniform float uPulse;
void main() {
  #ifdef USE_COLOR_ALPHA
    vTint = color;
  #elif defined(USE_COLOR)
    vTint = vec4(color, 1.0);
  #else
    vTint = vec4(1.0);
  #endif
  vec3 p = position;
  if (uRole < 4.0) {
    float wave = sin(5.0*p.x + 4.0*p.y - uTime*0.7);
    p += normalize(p + vec3(0.001)) * wave * (0.008 + 0.012*uVoice + 0.018*uListening + 0.025*uThinking + 0.035*uPulse*uSpeaking) * uStateMovement;
  }
  vLocal = p;
  vNormalView = normalize(normalMatrix * normal);
  gl_Position = projectionMatrix * modelViewMatrix * vec4(p,1.0);
}`;
const surfaceFragment = `
varying vec4 vTint;
varying vec3 vNormalView;
varying vec3 vLocal;
uniform float uTime;
uniform float uRole;
uniform float uStateMovement;
uniform float uVoice;
uniform float uListening;
uniform float uThinking;
uniform float uSpeaking;
uniform float uPulse;
uniform float uBrightness;
uniform vec3 uStatePrimary;
uniform vec3 uStateSecondary;
uniform float uStateColorMix;
uniform float uVeilOpacity;
uniform float uFresnel;
uniform float uFilamentLight;
uniform float uParticles;
uniform float uOrbitTime;
uniform float uPlasmaIntensity;
uniform float uTurbulence;
uniform float uCoreLight;
void main() {
  float angle = atan(vLocal.y, vLocal.x + 0.00001);
  float f = pow(clamp(1.0 - abs(normalize(vNormalView).z),0.0,1.0), 2.1) * uFresnel;
  float flowTime = uRole >= 4.5 ? uOrbitTime : uTime;
  float flow = 0.5 + 0.5*sin(3.0*angle + 3.0*vLocal.z - flowTime*0.65);
  float wave = 0.5 + 0.5*sin(12.0*vLocal.x - 7.0*vLocal.y + 5.0*vLocal.z + uTime*0.5);
  vec3 cyan = vec3(0.015, 0.40, 0.95);
  vec3 violet = vec3(0.38, 0.025, 0.87);
  vec3 tint = mix(cyan, violet, flow);
  tint = mix(tint, mix(vec3(0.005,0.65,0.36),vec3(0.02,0.80,1.0),flow),uListening*0.90);
  tint = mix(tint, mix(vec3(0.23,0.015,0.90),vec3(0.75,0.06,1.0),flow),uThinking*0.94);
  tint = mix(tint, mix(vec3(0.02,0.40,1.0),vec3(0.10,0.85,1.0),flow),uSpeaking*0.92);
  tint = mix(tint, mix(uStatePrimary,uStateSecondary,flow),uStateColorMix);
  float inward = 0.5+0.5*sin(22.0*length(vLocal)+uTime*4.0);
  float alpha = vTint.a;
  vec3 rgb = tint;
  if (uRole < 0.5) {
    rgb *= 0.45 + f*0.58 + wave*0.16;
    alpha *= (1.75 + f*0.75);
  } else if (uRole < 1.5) {
    rgb *= 0.38 + flow*0.30;
    alpha *= 0.65;
  } else if (uRole < 2.5) {
    rgb *= 0.40;
    alpha *= 0.7;
  } else if (uRole < 3.5) {
    rgb = mix(tint, vec3(0.13,0.65,0.95),0.35);
    alpha *= 0.40 + 0.55*pow(wave,3.0);
  } else if (uRole < 4.5) {
    rgb *= 0.38 + 0.30*f;
    alpha *= 0.12 + 0.60*f;
  } else if (uRole < 5.5) {
    rgb *= 0.32 + 0.50*pow(flow,4.0);
    alpha *= 0.24 + 0.55*pow(flow,3.0);
  } else if (uRole < 6.5) {
    rgb *= 0.40;
    alpha *= 0.32;
  } else {
    rgb = mix(tint,vec3(0.45,0.85,1.0),0.5);
    alpha *= 0.85;
  }
  if (uRole < 2.5 || (uRole >= 3.5 && uRole < 4.5)) alpha *= uVeilOpacity;
  if (uRole >= 4.5) rgb *= uFilamentLight;
  if (uRole >= 2.5 && uRole < 3.5) alpha *= uParticles;
  rgb *= uBrightness * (1.0 + 0.20*uVoice
    + uListening*(0.15+0.38*inward)
    + uThinking*0.22
    + uSpeaking*(0.25+0.62*uPulse));
  alpha *= 1.0 + 0.15*uListening + 0.20*uThinking + 0.25*uSpeaking*uPulse;
  gl_FragColor = vec4(rgb, clamp(alpha,0.0,0.95));
  #include <colorspace_fragment>
}`;

// Orthographic ray marching inside a real 3D sphere. The existing Vortex
// group supplies the rotation/scale animation; no flat image is substituted.
const coreVertex = `
varying vec3 vLocal;
varying vec3 vRay;
void main() {
  vLocal = position;
  vec3 a = modelViewMatrix[0].xyz;
  vec3 b = modelViewMatrix[1].xyz;
  vec3 c = modelViewMatrix[2].xyz;
  vRay = normalize(vec3(-a.z/max(dot(a,a),0.00001),
                       -b.z/max(dot(b,b),0.00001),
                       -c.z/max(dot(c,c),0.00001)));
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0);
}`;
const coreFragment = `
varying vec3 vLocal;
varying vec3 vRay;
uniform float uTime;
uniform float uVoice;
uniform float uListening;
uniform float uThinking;
uniform float uSpeaking;
uniform float uPulse;
uniform float uBrightness;
uniform vec3 uStatePrimary;
uniform vec3 uStateSecondary;
uniform float uStateColorMix;
uniform float uVeilOpacity;
uniform float uFresnel;
uniform float uFilamentLight;
uniform float uParticles;
uniform float uOrbitTime;
uniform float uPlasmaIntensity;
uniform float uTurbulence;
uniform float uCoreLight;
uniform float uSteps;
void main() {
  vec3 ray = normalize(vRay);
  float travel = max(0.0,-2.0*dot(vLocal,ray));
  float ds = travel / uSteps;
  vec3 accum = vec3(0.0);
  float opacity = 0.0;
  for (int i=0; i<48; i++) {
    if (float(i) >= uSteps) break;
    vec3 p = (vLocal + ray*(float(i)+0.5)*ds)/0.42;
    float r = length(p);
    float a = atan(p.y,p.x+0.00001);
    float t = uTime*0.5;
    float n = sin(p.x*11.0 + sin(p.z*8.0+t)*1.8 + t)
            * cos(p.y*10.0 + sin(p.x*7.0-t)*1.5);
    n *= uTurbulence;
    float ridges = 1.0-abs(sin(3.0*a-8.0*r+3.0*p.z+t+n*1.1));
    float strands = pow(max(ridges,0.0),4.0);
    float cloud = smoothstep(-0.2,0.9,n);
    float envelope = 1.0-smoothstep(0.65,1.0,r);
    float hot = exp(-r*r*70.0);
    float density = envelope*(0.09+0.38*cloud+0.90*strands+3.4*hot)*uPlasmaIntensity;
    float mixColor = 0.5+0.5*sin(2.0*a+4.0*r+t+n);
    vec3 rgb = mix(vec3(0.045,0.30,1.0),vec3(0.48,0.035,0.90),mixColor);
    rgb = mix(rgb, mix(vec3(0.005,0.72,0.40),vec3(0.05,0.85,1.0),mixColor),uListening*0.92);
    rgb = mix(rgb, mix(vec3(0.24,0.01,0.85),vec3(0.82,0.07,1.0),mixColor),uThinking*0.95);
    rgb = mix(rgb, mix(vec3(0.01,0.46,1.0),vec3(0.30,0.90,1.0),mixColor),uSpeaking*0.90);
    rgb = mix(rgb,mix(uStatePrimary,uStateSecondary,mixColor),uStateColorMix);
    rgb = mix(rgb,vec3(0.95,1.0,1.0),hot);
    rgb *= (0.45+0.55*strands+hot*0.8)*uBrightness*uCoreLight*(1.0+0.30*uVoice+0.25*uListening+0.32*uThinking+uSpeaking*(0.30+0.85*uPulse));
    float alpha = 1.0-exp(-density*ds*5.2);
    accum += (1.0-opacity)*rgb*alpha;
    opacity += (1.0-opacity)*alpha;
    if (opacity > 0.99) break;
  }
  if (opacity < 0.002) discard;
  gl_FragColor = vec4(accum/max(opacity,0.001),opacity);
  #include <colorspace_fragment>
}`;

export function createNebulaEffects(root: Object3D, packId: string) {
  const meshes = new Map<string, Mesh>();
  let vortex: Object3D | undefined;
  let syrius = false;
  root.traverse(object => {
    const name = normalize(object.name);
    if (name === 'syrius') syrius = true;
    if (name === 'vortex') vortex = object;
    if (object instanceof Mesh) meshes.set(name, object);
  });
  // Recognise only the existing Nebula V4 / Aurore topology.
  if (!syrius || !vortex || ![...Object.keys(roles), ...oldCore].every(name => meshes.has(name))) return null;
  const originals: { mesh: Mesh; material: Material | Material[]; effect: ShaderMaterial }[] = [];
  const hidden: { mesh: Mesh; visible: boolean }[] = [];
  const uniforms = {
    uTime: {value: 0}, uVoice: {value: 0},
    uBrightness: {value: 1}, uSteps: {value: 32},
    uListening: {value: 0}, uThinking: {value: 0},
    uSpeaking: {value: 0}, uPulse: {value: 0},
    uVeilOpacity: {value: 1}, uFresnel: {value: 1},
    uFilamentLight: {value: 1}, uParticles: {value: 1},
    uOrbitTime: {value: 0}, uPlasmaIntensity: {value: 1},
    uStatePrimary: {value: new Color()}, uStateSecondary: {value: new Color()},
    uStateColorMix: {value: 0}, uStateMovement: {value: 1},
    uTurbulence: {value: 1}, uCoreLight: {value: 1},
  };
  const parent: Object3D = vortex;
  const geometry = new SphereGeometry(0.42, 48, 32);
  const material = new ShaderMaterial({
    uniforms, vertexShader: coreVertex, fragmentShader: coreFragment,
    transparent: true, depthWrite: false, toneMapped: false,
  });
  const core = new Mesh(geometry,material);
  core.name = 'Nebula plasma GPU';
  core.scale.z = 0.66;
  core.renderOrder = 0;
  const dispose = () => {
    core.removeFromParent();
    geometry.dispose();
    material.dispose();
    for (const {mesh,material: original,effect} of originals) {
      effect.dispose();
      mesh.material = original;
    }
    for (const {mesh,visible} of hidden) mesh.visible = visible;
  };
  try {
    for (const [name, role] of Object.entries(roles)) {
      const mesh = meshes.get(name)!;
      const effect = new ShaderMaterial({
        uniforms: {...uniforms, uRole:{value:role}},
        vertexShader: surfaceVertex, fragmentShader: surfaceFragment,
        transparent:true, side:DoubleSide, vertexColors:true,
        depthWrite:false, toneMapped:false,
      });
      originals.push({mesh,material:mesh.material,effect});
      mesh.material = effect;
      // Preserve the renderer's depth sorting within the transparent group.
    }
    for (const name of oldCore) {
      const mesh = meshes.get(name)!;
      hidden.push({mesh,visible:mesh.visible});
      mesh.visible = false;
    }
    parent.add(core);
  } catch (error) {
    dispose();
    console.warn('[Orb Nebula] Materiaux standards conserves',error);
    return null;
  }
  let stateTime = 0;
  let orbitTime = 0;
  const scratchColor = new Color();
  console.info('[Orb Nebula V3.1] Etats vocaux et effets par orbe actifs');
  return {
    update(frame: OrbRenderFrame) {
      const profile = resolveOrbGraphics(frame.settings);
      const effects = resolveNebulaEffects(frame.settings, packId);
      uniforms.uVeilOpacity.value = effects.veilOpacity / 100;
      uniforms.uFresnel.value = effects.fresnel / 100;
      uniforms.uFilamentLight.value = effects.filamentLight / 100;
      uniforms.uParticles.value = effects.particles / 100;
      uniforms.uPlasmaIntensity.value = effects.plasma / 100;
      uniforms.uTurbulence.value = effects.turbulence / 100;
      uniforms.uCoreLight.value = effects.coreLight / 100;
      const quality = frame.settings.quality;
      uniforms.uSteps.value = quality === 'eco' ? 12 : quality === 'normal' ? 24 : quality === 'high' ? 36 : quality === 'ultra' ? 48 : Math.max(12,Math.round(48*profile.resolution/100));
      const listening = Math.max(0, Math.min(1, frame.listening));
      const thinking = Math.max(0, Math.min(1, frame.thinking));
      const speaking = Math.max(0, Math.min(1, frame.speaking));
      const voice = Math.max(0, Math.min(1, frame.speech));
      const states = resolveNebulaStates(frame.settings, packId);
      const sum = listening + thinking + speaking;
      const divisor = Math.max(1, sum);
      const weights = [Math.max(0, 1-sum), listening/divisor, thinking/divisor, speaking/divisor];
      let speedFactor = 0, intensityFactor = 0, movementFactor = 0, pulseFactor = 0;
      let customWeight = 0;
      const primary = uniforms.uStatePrimary.value.setRGB(0,0,0);
      const secondary = uniforms.uStateSecondary.value.setRGB(0,0,0);
      NEBULA_STATES.forEach((state, index) => {
        const p = states[state];
        const w = weights[index]!;
        speedFactor += w*p.speed/100;
        intensityFactor += w*p.intensity/100;
        movementFactor += w*p.movement/100;
        pulseFactor += w*p.pulse/100;
        if (p.customColors && w > 0) {
          customWeight += w;
          primary.add(scratchColor.set(p.primary).multiplyScalar(w));
          secondary.add(scratchColor.set(p.secondary).multiplyScalar(w));
        }
      });
      if (customWeight > 0) {
        primary.multiplyScalar(1/customWeight);
        secondary.multiplyScalar(1/customWeight);
      }
      uniforms.uStateColorMix.value = Math.min(1, customWeight);
      uniforms.uStateMovement.value = frame.reducedMotion ? 0 : movementFactor;
      if (!frame.reducedMotion) {
        const dt = Math.max(0, Math.min(0.1, frame.delta))
          * frame.settings.speed / 100
          * (0.48 + 0.85*listening + 1.8*thinking + 1.1*speaking) * speedFactor;
        stateTime += dt;
        orbitTime += dt * effects.orbitFlow / 100;
      }
      const pulse = frame.reducedMotion ? 0 : voice * effects.vocalPulse / 100 * pulseFactor;
      uniforms.uOrbitTime.value = frame.reducedMotion ? 0 : orbitTime;
      uniforms.uTime.value = frame.reducedMotion ? 0 : stateTime;
      uniforms.uListening.value = listening;
      uniforms.uThinking.value = thinking;
      uniforms.uSpeaking.value = speaking;
      uniforms.uPulse.value = pulse;
      const grow = 1 + (0.10*listening + 0.18*thinking + 0.15*speaking + 0.25*pulse*speaking) * movementFactor;
      const size = grow * Math.max(0.01, effects.coreSize / 100);
      core.visible = effects.coreSize > 0 && effects.plasma > 0 && effects.coreLight > 0;
      core.scale.set(size, size, 0.66*size);
      uniforms.uVoice.value = Math.max(0,Math.min(1,frame.speech+frame.microphone+frame.thinking*0.2));
      uniforms.uBrightness.value = frame.settings.brightness/100 * intensityFactor;
    },
    dispose,
  };
}
