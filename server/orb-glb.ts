export const MAX_ORB_GLB_BYTES = 20 * 1024 * 1024;

export interface OrbGlbInfo {
  bytes: number;
  version: number;
  meshes: number;
  materials: number;
  textures: number;
  animations: string[];
}

export function inspectOrbGlb(
  buffer: Buffer,
): OrbGlbInfo {
  if (
    buffer.length < 20 ||
    buffer.length > MAX_ORB_GLB_BYTES
  ) {
    throw new Error('Taille GLB invalide');
  }

  if (buffer.readUInt32LE(0) !== 0x46546c67) {
    throw new Error('Signature GLB invalide');
  }

  const version = buffer.readUInt32LE(4);

  if (version !== 2) {
    throw new Error('Version GLB non supportee');
  }

  if (buffer.readUInt32LE(8) !== buffer.length) {
    throw new Error('Longueur GLB invalide');
  }

  const jsonLength = buffer.readUInt32LE(12);
  const jsonType = buffer.readUInt32LE(16);

  if (
    jsonType !== 0x4e4f534a ||
    jsonLength === 0 ||
    jsonLength > 4 * 1024 * 1024 ||
    jsonLength % 4 !== 0 ||
    20 + jsonLength > buffer.length
  ) {
    throw new Error('Bloc JSON GLB invalide');
  }

  const model = JSON.parse(
    buffer.subarray(20, 20 + jsonLength)
      .toString('utf8'),
  );

  if (
    !model ||
    typeof model !== 'object' ||
    Array.isArray(model) ||
    model.asset?.version !== '2.0'
  ) {
    throw new Error('Document glTF invalide');
  }

  function inspect(value: unknown): void {
    if (!value || typeof value !== 'object')
      return;

    for (const [key, item] of Object.entries(value)) {
      if (key === 'uri') {
        throw new Error(
          'Ressources externes interdites'
        );
      }

      inspect(item);
    }
  }

  inspect(model);

  for (const key of [
    'meshes',
    'materials',
    'textures',
    'animations',
    'nodes',
    'accessors',
    'images',
    'buffers',
    'bufferViews',
  ]) {
    if (
      model[key] !== undefined &&
      !Array.isArray(model[key])
    ) {
      throw new Error('Structure glTF invalide');
    }
  }

  if (
    (model.meshes?.length ?? 0) > 200 ||
    (model.materials?.length ?? 0) > 100 ||
    (model.textures?.length ?? 0) > 32 ||
    (model.animations?.length ?? 0) > 64 ||
    (model.nodes?.length ?? 0) > 1000
  ) {
    throw new Error(
      'Modele trop complexe'
    );
  }

  if (
    model.extensionsRequired?.length
  ) {
    throw new Error(
      'Extensions glTF non supportees'
    );
  }

  if (!model.meshes?.length) {
    throw new Error(
      'Aucun maillage dans le modele'
    );
  }

  return {
    bytes: buffer.length,
    version,
    meshes: model.meshes?.length ?? 0,
    materials: model.materials?.length ?? 0,
    textures: model.textures?.length ?? 0,
    animations: (model.animations ?? [])
      .map((animation: { name?: unknown }, i: number) =>
        typeof animation.name === 'string'
          ? animation.name.slice(0, 100)
          : `Animation ${i + 1}`,
      ),
  };
}
