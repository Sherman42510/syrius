import { readOrbZip, writeOrbZip } from './orb-zip';
import { isOrbPackManifest, type OrbPackManifest } from '../shared/orb-packs';
import { isOrbThemeSettings, resolveNebulaEffects, resolveNebulaStates, type OrbThemeSettings } from '../shared/orb-themes';

// Never export another pack's settings, or unrelated server information.
export function archiveGraphics(s: OrbThemeSettings, mode: '2d'|'3d'='3d'): OrbThemeSettings {
  return {
    theme:'original', renderMode:mode, depth:s.depth, autoFallback:s.autoFallback,
    primaryColor:s.primaryColor, secondaryColor:s.secondaryColor, dynamicColors:s.dynamicColors,
    brightness:s.brightness, speed:s.speed, reactivity:s.reactivity, quality:s.quality,
    ...(s.graphics ? {graphics:{fps:s.graphics.fps,resolution:s.graphics.resolution,bloom:s.graphics.bloom,bloomSize:s.graphics.bloomSize}} : {}),
  };
}
function json(value: unknown): Buffer { return Buffer.from(JSON.stringify(value,null,2),'utf8'); }
function cleanManifest(m: OrbPackManifest, graphics: OrbThemeSettings): OrbPackManifest {
  return {
    formatVersion:1, id:m.id, name:m.name, version:m.version,
    ...(m.author ? {author:m.author} : {}), ...(m.description ? {description:m.description} : {}),
    engine:m.engine, baseTheme:'original', modes:[m.engine==='texture'?'2d':'3d'], ...(m.engine==='texture'?{textures:['image.png']}:{model:'model.glb'}), defaults:graphics,
    effects:{glow:m.effects.glow,halo:m.effects.halo,coreSize:m.effects.coreSize,detail:m.effects.detail},
  };
}
export function encodeOrbArchive(m: OrbPackManifest, model: Buffer, saved: OrbThemeSettings, graphicsSource: OrbThemeSettings) {
  const graphics=archiveGraphics(graphicsSource,m.engine==='texture'?'2d':'3d'), manifest=cleanManifest(m,graphics);
  if (!isOrbPackManifest(manifest)) throw new Error('Manifeste non exportable.');
  return writeOrbZip(new Map([
    ['manifest.json',json(manifest)], [m.engine==='texture'?'image.png':'model.glb',model], ['graphics.json',json(graphics)],
    ['effects.json',json(resolveNebulaEffects(saved,m.id))], ['states.json',json(resolveNebulaStates(saved,m.id))],
  ]));
}
export function decodeOrbArchive(body: Buffer) {
  const entries=readOrbZip(body);
  const parse=(name:string):unknown=>JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(entries.get(name)!));
  const m=parse('manifest.json'), g=parse('graphics.json');
  if (!isOrbPackManifest(m) || m.id==='original' || !['model3d','texture'].includes(m.engine) ||
      (m.engine==='texture' ? (m.model!==undefined || m.textures?.length!==1 || m.textures[0]!=='image.png' || !entries.has('image.png')) : (m.model!=='model.glb'||!!m.textures?.length||!entries.has('model.glb'))) ||
      m.preview || m.replaces ||
      !isOrbThemeSettings(g) || g.theme!=='original' || g.renderMode!==(m.engine==='texture'?'2d':'3d') ||
      g.nebulaByPack!==undefined || g.nebulaStatesByPack!==undefined) throw new Error('Manifeste ou paramètres graphiques invalides.');
  const graphics=archiveGraphics(g,m.engine==='texture'?'2d':'3d'), manifest=cleanManifest(m,graphics);
  if (!isOrbPackManifest(manifest)) throw new Error('Manifeste invalide.');
  const combined:unknown={...graphics,nebulaByPack:{[m.id]:parse('effects.json')},nebulaStatesByPack:{[m.id]:parse('states.json')}};
  if (!isOrbThemeSettings(combined)) throw new Error('Effets ou états vocaux invalides.');
  return {manifest,graphics,model:entries.get(m.engine==='texture'?'image.png':'model.glb')!,effects:resolveNebulaEffects(combined,m.id),states:resolveNebulaStates(combined,m.id)};
}
