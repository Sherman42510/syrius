import { inspectOrbImage } from './orb-image.js';
import {
  mkdirSync,
  readFileSync,
  writeFileSync,
  renameSync,
  rmSync,
  existsSync,
  lstatSync,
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

  private fallbackPath(id:string):string {
    return join(this.directory(id),'fallback.png');
  }
  hasFallback(id:string):boolean {
    try {
      this.checkedModelFile(id);
      const st=lstatSync(this.fallbackPath(id));
      return st.isFile() && st.size>0 && st.size<=5*1024*1024;
    } catch {return false;}
  }
  readFallback(id:string):Buffer {
    if(!this.hasFallback(id)) throw new Error('Secours 2D introuvable.');
    return readFileSync(this.fallbackPath(id));
  }
  saveFallbackFrom(id:string,sourceId:string):void {
    this.checkedModelFile(id);
    if(id===sourceId || !lstatSync(this.directory(sourceId)).isDirectory()) throw new Error('Source invalide.');
    const source=this.texturePath(sourceId), st=lstatSync(source);
    if(!st.isFile()||st.size>5*1024*1024) throw new Error('Image source invalide.');
    const image=readFileSync(source);
    inspectOrbImage(image);
    const temp=join(this.directory(id),`fallback-${randomUUID()}.tmp`);
    try {
      writeFileSync(temp,image,{flag:'wx',mode:0o600});
      renameSync(temp,this.fallbackPath(id));
    } finally {rmSync(temp,{force:true});}
  }
  removeFallback(id:string):void {
    this.checkedModelFile(id);
    rmSync(this.fallbackPath(id),{force:true});
  }

  private texturePath(id:string):string {return join(this.directory(id),'image.png');}
  hasTexture(id:string):boolean {return existsSync(this.texturePath(id));}
  readTexture(id:string):Buffer {return readFileSync(this.texturePath(id));}
  saveTexture(id:string,buffer:Buffer) {
    const info=inspectOrbImage(buffer), directory=this.directory(id), destination=this.texturePath(id);
    if(existsSync(destination)||this.hasModel(id)) throw new Error('Un fichier existe deja.');
    mkdirSync(directory,{recursive:true,mode:0o700});
    const temporary=join(directory,`upload-${randomUUID()}.tmp`);
    try {writeFileSync(temporary,buffer,{flag:'wx',mode:0o600});renameSync(temporary,destination);}
    finally {rmSync(temporary,{force:true});}
    return info;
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

  private checkedModelFile(id: string, previous = false): string {
    const directory = this.directory(id);
    if (!lstatSync(directory).isDirectory()) {
      throw new Error('Dossier du modele invalide');
    }
    const path = previous ? join(directory, 'previous.glb') : this.modelPath(id);
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size < 20 || stat.size > 20 * 1024 * 1024) {
      throw new Error('Fichier du modele invalide');
    }
    return path;
  }

  hasPreviousModel(id: string): boolean {
    try {
      this.checkedModelFile(id, true);
      return true;
    } catch { return false; }
  }

  replaceModelWithBackup(id: string, buffer: Buffer): OrbGlbInfo {
    // Validate before writing either file.
    const info = inspectOrbGlb(buffer);
    const current = readFileSync(this.checkedModelFile(id));
    inspectOrbGlb(current);
    const directory = this.directory(id);
    const previous = join(directory, 'previous.glb');
    const temp = join(directory, `backup-${randomUUID()}.tmp`);
    try {
      writeFileSync(temp, current, { flag: 'wx', mode: 0o600 });
      // Make a complete backup before attempting the atomic replacement.
      renameSync(temp, previous);
      this.saveModel(id, buffer, true);
    } finally {
      rmSync(temp, { force: true });
    }
    return info;
  }

  restorePreviousModel(id: string): OrbGlbInfo {
    // Swap current and previous, so the restoration can itself be undone.
    const previous = readFileSync(this.checkedModelFile(id, true));
    return this.replaceModelWithBackup(id, previous);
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
