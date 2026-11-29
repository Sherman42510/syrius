import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  existsSync,
} from 'node:fs';

import { join, resolve } from 'node:path';
import { randomUUID } from 'node:crypto';

import { isOrbPackId } from '../shared/orb-packs.js';

import {
  inspectOrbGlb,
  type OrbGlbInfo,
} from './orb-glb.js';

export class OrbAssets {
  private readonly root: string;

  constructor(root: string) {
    this.root = resolve(root);

    mkdirSync(this.root, {
      recursive: true,
      mode: 0o700,
    });
  }

  private directory(id: string): string {
    if (!isOrbPackId(id) || id === 'original') {
      throw new Error('Identifiant de pack invalide');
    }

    return join(this.root, id);
  }

  modelPath(id: string): string {
    return join(this.directory(id), 'model.glb');
  }

  hasModel(id: string): boolean {
    return existsSync(this.modelPath(id));
  }

  saveModel(
    id: string,
    buffer: Buffer,
    replace = false,
  ): OrbGlbInfo {
    const info = inspectOrbGlb(buffer);
    const directory = this.directory(id);
    const destination = this.modelPath(id);

    if (existsSync(destination) && !replace) {
      throw new Error('Le modele existe deja');
    }

    mkdirSync(directory, {
      recursive: true,
      mode: 0o700,
    });

    const temporary = join(
      directory,
      `upload-${randomUUID()}.tmp`,
    );

    try {
      writeFileSync(temporary, buffer, {
        flag: 'wx',
        mode: 0o600,
      });

      renameSync(temporary, destination);
    } finally {
      rmSync(temporary, { force: true });
    }

    return info;
  }

  readModel(id: string): Buffer {
    return readFileSync(this.modelPath(id));
  }

  inspectModel(id: string): OrbGlbInfo {
    return inspectOrbGlb(this.readModel(id));
  }

  remove(id: string): void {
    rmSync(this.directory(id), {
      recursive: true,
      force: true,
    });
  }
}
