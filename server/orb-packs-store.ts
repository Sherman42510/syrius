import {
  isOrbThemeSettings,
  type OrbThemeSettings,
} from '../shared/orb-themes.js';

import type { DatabaseSync } from 'node:sqlite';

import {
  isOrbPackManifest,
  isOrbPackId,
  type OrbPackManifest,
  type InstalledOrbPack,
} from '../shared/orb-packs.js';

export class OrbPacksStore {
  constructor(private readonly db: DatabaseSync) {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS orb_packs (
        id TEXT PRIMARY KEY,
        manifest TEXT NOT NULL
          CHECK (json_valid(manifest)),
        installed_at TEXT NOT NULL,
        enabled INTEGER NOT NULL DEFAULT 1
          CHECK (enabled IN (0, 1))
      ) STRICT;

      CREATE TABLE IF NOT EXISTS orb_pack_selection (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        pack_id TEXT REFERENCES orb_packs(id)
          ON DELETE SET NULL
      ) STRICT;

      CREATE TABLE IF NOT EXISTS profile_orb_preferences (
        profile_id TEXT PRIMARY KEY
          REFERENCES profiles(id) ON DELETE CASCADE,
        pack_id TEXT NOT NULL
          REFERENCES orb_packs(id) ON DELETE CASCADE
      ) STRICT;

      CREATE TABLE IF NOT EXISTS profile_orb_graphics (
        profile_id TEXT NOT NULL
          REFERENCES profiles(id) ON DELETE CASCADE,
        pack_id TEXT NOT NULL
          REFERENCES orb_packs(id) ON DELETE CASCADE,
        settings TEXT NOT NULL CHECK (json_valid(settings)),
        PRIMARY KEY (profile_id, pack_id)
      ) STRICT;

      INSERT OR IGNORE INTO orb_pack_selection
        (id, pack_id)
      VALUES (1, NULL);
    `);
  }

  list(): InstalledOrbPack[] {
    const rows = this.db.prepare(`
      SELECT manifest, installed_at, enabled
      FROM orb_packs
      ORDER BY installed_at, id
    `).all();

    const packs: InstalledOrbPack[] = [];

    for (const row of rows) {
      try {
        const manifest = JSON.parse(
          String(row.manifest)
        );

        if (!isOrbPackManifest(manifest))
          continue;

        packs.push({
          manifest,
          installedAt: String(row.installed_at),
          enabled: Number(row.enabled) === 1,
        });
      } catch {
        continue;
      }
    }

    return packs;
  }

  get(id: string): InstalledOrbPack | null {
    if (!isOrbPackId(id))
      return null;

    return this.list().find(
      pack => pack.manifest.id === id
    ) ?? null;
  }

  install(
    manifest: OrbPackManifest,
    replace = false,
  ): InstalledOrbPack {
    if (!isOrbPackManifest(manifest)) {
      throw new Error('Manifeste invalide');
    }

    if (manifest.id === 'original') {
      throw new Error(
        "L'orbe originale est protegee"
      );
    }

    const existing = this.get(manifest.id);

    if (existing && !replace) {
      throw new Error('Ce pack existe deja');
    }

    this.db.prepare(`
      INSERT INTO orb_packs (
        id,
        manifest,
        installed_at,
        enabled
      )
      VALUES (?, ?, ?, 1)
      ON CONFLICT(id) DO UPDATE SET
        manifest = excluded.manifest,
        installed_at = excluded.installed_at
    `).run(
      manifest.id,
      JSON.stringify(manifest),
      new Date().toISOString(),
    );

    return this.get(manifest.id)!;
  }

  activeId(): string | null {
    const row = this.db.prepare(`
      SELECT pack_id
      FROM orb_pack_selection
      WHERE id = 1
    `).get();

    if (typeof row?.pack_id !== 'string')
      return null;

    const pack = this.get(row.pack_id);

    return pack?.enabled
      ? pack.manifest.id
      : null;
  }

  activate(id: string | null): void {
    if (id !== null) {
      const pack = this.get(id);

      if (!pack || !pack.enabled) {
        throw new Error(
          'Pack absent ou desactive'
        );
      }
    }

    this.db.prepare(`
      UPDATE orb_pack_selection
      SET pack_id = ?
      WHERE id = 1
    `).run(id);
  }

  setEnabled(
    id: string,
    enabled: boolean,
  ): void {
    if (!this.get(id)) {
      throw new Error('Pack introuvable');
    }

    if (!enabled && this.activeId() === id) {
      this.activate(null);
    }

    this.db.prepare(`
      UPDATE orb_packs
      SET enabled = ?
      WHERE id = ?
    `).run(enabled ? 1 : 0, id);
  }

  remove(id: string): void {
    if (id === 'original') {
      throw new Error(
        "L'orbe originale est protegee"
      );
    }

    if (!this.get(id)) {
      throw new Error('Pack introuvable');
    }

    if (this.activeId() === id) {
      this.activate(null);
    }

    this.db.prepare(`
      DELETE FROM orb_packs
      WHERE id = ?
    `).run(id);
  }

  getProfileOrbId(profileId: string): string | null {
    const row = this.db.prepare(
      'SELECT pack_id FROM profile_orb_preferences WHERE profile_id = ?'
    ).get(profileId);

    return typeof row?.pack_id === 'string'
      ? row.pack_id
      : null;
  }

  getProfileOrb(profileId: string): InstalledOrbPack | null {
    const id = this.getProfileOrbId(profileId);
    const pack = id ? this.get(id) : null;
    return pack?.enabled ? pack : null;
  }

  setProfileOrb(profileId: string, packId: string | null): void {
    if (!this.db.prepare(
      'SELECT id FROM profiles WHERE id = ?'
    ).get(profileId)) {
      throw new Error('Profil introuvable.');
    }

    if (packId === null) {
      this.db.prepare(
        'DELETE FROM profile_orb_preferences WHERE profile_id = ?'
      ).run(profileId);
      return;
    }

    const pack = this.get(packId);

    if (!pack || !pack.enabled) {
      throw new Error('Pack absent ou desactive.');
    }

    this.db.prepare(`
      INSERT INTO profile_orb_preferences (profile_id, pack_id)
      VALUES (?, ?)
      ON CONFLICT(profile_id) DO UPDATE SET
        pack_id = excluded.pack_id
    `).run(profileId, packId);
  }

  getProfileOrbGraphics(
    profileId: string,
    packId: string,
  ): OrbThemeSettings | null {
    const row = this.db.prepare(`
      SELECT settings FROM profile_orb_graphics
      WHERE profile_id = ? AND pack_id = ?
    `).get(profileId, packId);

    if (!row) return null;

    try {
      const settings = JSON.parse(String(row.settings));
      return isOrbThemeSettings(settings) ? settings : null;
    } catch {
      return null;
    }
  }

  setProfileOrbGraphics(
    profileId: string,
    packId: string,
    settings: OrbThemeSettings | null,
  ): void {
    if (!this.db.prepare(
      'SELECT id FROM profiles WHERE id = ?'
    ).get(profileId)) {
      throw new Error('Profil introuvable.');
    }

    const pack = this.get(packId);

    if (!pack || !pack.enabled) {
      throw new Error('Pack absent ou desactive.');
    }

    if (settings === null) {
      this.db.prepare(`
        DELETE FROM profile_orb_graphics
        WHERE profile_id = ? AND pack_id = ?
      `).run(profileId, packId);
      return;
    }

    if (
      !isOrbThemeSettings(settings) ||
      settings.theme !== pack.manifest.baseTheme ||
      !pack.manifest.modes.includes(settings.renderMode)
    ) {
      throw new Error('Reglages graphiques invalides.');
    }

    this.db.prepare(`
      INSERT INTO profile_orb_graphics
        (profile_id, pack_id, settings)
      VALUES (?, ?, ?)
      ON CONFLICT(profile_id, pack_id) DO UPDATE SET
        settings = excluded.settings
    `).run(profileId, packId, JSON.stringify(settings));
  }

  restoreOriginal(): void {
    this.activate(null);
  }
}
