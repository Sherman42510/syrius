import {
  equivalentMemory,
  normalizedMemoryValue,
} from './memory-normalization.js';
import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import type {
  MemoryBatch,
  MemoryEdit,
  MemoryFact,
  MemoryTurn,
  MemoryView,
} from '../shared/memory.js';
import { validators } from '../shared/validation.js';

export const memoryMigration = `
  CREATE TABLE memory_policies (
    profile_id TEXT PRIMARY KEY REFERENCES profiles(id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL DEFAULT 1 CHECK (enabled IN (0, 1)),
    version INTEGER NOT NULL DEFAULT 0
  ) STRICT;
  CREATE TABLE memories (
    id TEXT PRIMARY KEY,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    topic TEXT NOT NULL,
    fact TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('durable', 'temporary')),
    expires_at INTEGER,
    created_at INTEGER NOT NULL,
    updated_at INTEGER NOT NULL,
    evidence TEXT NOT NULL,
    origin TEXT NOT NULL CHECK (origin IN ('conversation', 'admin')),
    CHECK ((scope = 'durable' AND expires_at IS NULL) OR (scope = 'temporary' AND expires_at IS NOT NULL))
  ) STRICT;
  CREATE INDEX memories_profile ON memories(profile_id, updated_at);
  CREATE TABLE memory_batches (
    id TEXT PRIMARY KEY,
    interaction_id TEXT NOT NULL,
    profile_id TEXT NOT NULL REFERENCES profiles(id) ON DELETE CASCADE,
    version INTEGER NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('extracting', 'applied', 'rejected', 'failed', 'cancelled')),
    reason TEXT,
    created_at INTEGER NOT NULL,
    UNIQUE (interaction_id, profile_id)
  ) STRICT;`;

export const memoryInactivityMigration = `
  ALTER TABLE memory_policies ADD COLUMN inactivity_days
    INTEGER NOT NULL DEFAULT 7
    CHECK (inactivity_days BETWEEN 1 AND 365);
  ALTER TABLE memories ADD COLUMN renew_on_recall
    INTEGER NOT NULL DEFAULT 0
    CHECK (renew_on_recall IN (0, 1));
`;

export class MemoryError extends Error {
  constructor(
    message: string,
    readonly statusCode = 400,
  ) {
    super(message);
  }
}
const factColumns = `id, profile_id AS profileId, topic, fact, scope, expires_at AS expiresAt,
  created_at AS createdAt, updated_at AS updatedAt, evidence, origin,
  renew_on_recall AS renewOnRecall`;
const batchColumns = `id, interaction_id AS interactionId, profile_id AS profileId, version, status,
  reason, created_at AS createdAt`;

export class MemoryRepository {

  private onExpired?: (
    profileId: string,
    memoryId: string,
  ) => void;

  setExpirationHandler(
    handler: (profileId: string, memoryId: string) => void,
  ) {
    this.onExpired = handler;
  }

  constructor(
    private readonly db: DatabaseSync,
    private readonly now = Date.now,
  ) {}

  policy(profileId: string): { enabled: boolean; version: number } | null {
    this.db
      .prepare(
        `INSERT OR IGNORE INTO memory_policies (profile_id)
      SELECT id FROM profiles WHERE id = ?`,
      )
      .run(profileId);
    const row = this.db
      .prepare('SELECT enabled, version FROM memory_policies WHERE profile_id = ?')
      .get(profileId) as { enabled: number; version: number } | undefined;
    return row ? { enabled: !!row.enabled, version: row.version } : null;
  }
  inactivityDays(profileId: string): number {
    if (!this.policy(profileId))
      throw new MemoryError('Profil introuvable.', 404);

    const row = this.db
      .prepare('SELECT inactivity_days FROM memory_policies WHERE profile_id = ?')
      .get(profileId);

    return Number(row?.inactivity_days ?? 7);
  }

  setInactivityDays(profileId: string, days: number, version: number) {
    if (!Number.isInteger(days) || days < 1 || days > 365)
      throw new MemoryError('Duree d’inactivite invalide.');

    this.transaction(() => {
      this.requireVersion(profileId, version);

      if (this.inactivityDays(profileId) === days) return;

      this.db.prepare(
        'UPDATE memory_policies SET inactivity_days = ? WHERE profile_id = ?'
      ).run(days, profileId);

      this.bump(profileId);
    });
  }

  private transaction<T>(run: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = run();
      this.db.exec('COMMIT');
      return result;
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }
  private bump(profileId: string) {
    this.db
      .prepare('UPDATE memory_policies SET version = version + 1 WHERE profile_id = ?')
      .run(profileId);
  }
  private requireVersion(profileId: string, version: number) {
    const policy = this.policy(profileId);
    if (!policy) throw new MemoryError('Profil introuvable.', 404);
    if (policy.version !== version)
      throw new MemoryError('La mémoire a changé. Actualisez avant de réessayer.', 409);
    return policy;
  }
  purgeExpired() {
    const removed = this.transaction(() => {
      const now = this.now();

      const expired = this.db
        .prepare(
          'SELECT id, profile_id FROM memories WHERE expires_at <= ?'
        )
        .all(now) as { id: string; profile_id: string }[];

      const owners = new Set(
        expired.map((row) => row.profile_id),
      );

      for (const profileId of owners)
        this.bump(profileId);

      this.db
        .prepare('DELETE FROM memories WHERE expires_at <= ?')
        .run(now);

      return expired;
    });

    for (const item of removed)
      this.onExpired?.(item.profile_id, item.id);

    return removed;
  }
  /**
   * Fusion prudente des souvenirs equivalents.
   * Les politiques explicites contradictoires restent intactes.
   */
  mergeDuplicates(profileId: string): number {
    const removed = this.transaction(() => {
      if (!this.policy(profileId)?.enabled)
        return [] as string[];

      const groups: MemoryFact[][] = [];

      for (const memory of this.list(profileId)) {
        const group = groups.find(
          (items) => equivalentMemory(items[0]!, memory),
        );

        if (group)
          group.push(memory);
        else
          groups.push([memory]);
      }

      const deleted: string[] = [];

      for (const group of groups) {
        if (group.length < 2) continue;

        // Ne pas modifier automatiquement les souvenirs
        // ayant fait l'objet d'une intervention administrative.
        if (group.some((memory) => memory.origin === 'admin'))
          continue;

        const fixed = group.filter(
          (memory) =>
            memory.scope === 'temporary' &&
            !memory.renewOnRecall,
        );

        const permanent = group.filter(
          (memory) => memory.scope === 'durable',
        );

        // Ne pas arbitrer deux politiques explicites incompatibles.
        if (fixed.length && permanent.length)
          continue;

        if (
          new Set(fixed.map((memory) => memory.expiresAt)).size > 1
        )
          continue;

        const candidates = fixed.length
          ? fixed
          : permanent.length
            ? permanent
            : group;

        const keeper = [...candidates].sort(
          (a, b) =>
            (b.expiresAt ?? 0) - (a.expiresAt ?? 0) ||
            b.updatedAt - a.updatedAt ||
            a.id.localeCompare(b.id),
        )[0]!;

        const evidence = group.flatMap(
          (memory) => memory.evidence,
        );

        const uniqueEvidence = [
          ...new Map(
            evidence.map((item) => [
              JSON.stringify(item),
              item,
            ]),
          ).values(),
        ].slice(0, 32);

        this.db.prepare(`
          UPDATE memories
          SET fact = ?, evidence = ?
          WHERE id = ? AND profile_id = ?
        `).run(
          normalizedMemoryValue(keeper.topic, keeper.fact),
          JSON.stringify(uniqueEvidence),
          keeper.id,
          profileId,
        );

        for (const memory of group) {
          if (memory.id === keeper.id) continue;

          this.db.prepare(`
            DELETE FROM memories
            WHERE id = ? AND profile_id = ?
          `).run(memory.id, profileId);

          deleted.push(memory.id);
        }
      }

      if (deleted.length)
        this.bump(profileId);

      return deleted;
    });

    // Nettoyage des sauvegardes apres validation SQLite.
    for (const id of removed)
      this.onExpired?.(profileId, id);

    return removed.length;
  }

  list(profileId: string): MemoryFact[] {
    const rows = this.db
      .prepare(
        `SELECT ${factColumns} FROM memories WHERE profile_id = ?
      AND (expires_at IS NULL OR expires_at > ?) ORDER BY updated_at DESC, id`,
      )
      .all(profileId, this.now());
    return rows.map((row) => ({
      ...row,
      evidence: JSON.parse(String(row.evidence)),
      renewOnRecall: Boolean(row.renewOnRecall),
    })) as unknown as MemoryFact[];
  }
  view(profileId: string): MemoryView {
    this.purgeExpired();
    const policy = this.policy(profileId);
    if (!policy) throw new MemoryError('Profil introuvable.', 404);
    const batches = this.db
      .prepare(
        `SELECT ${batchColumns} FROM memory_batches WHERE profile_id = ?
      ORDER BY created_at DESC, id DESC LIMIT 20`,
      )
      .all(profileId) as unknown as MemoryBatch[];
    return {
      profileId,
      ...policy,
      inactivityDays: this.inactivityDays(profileId),
      memories: this.list(profileId),
      batches,
    };
  }
  setEnabled(profileId: string, enabled: boolean, version: number) {
    this.transaction(() => {
      const policy = this.requireVersion(profileId, version);
      if (policy.enabled === enabled) return;
      this.db
        .prepare(
          'UPDATE memory_policies SET enabled = ?, version = version + 1 WHERE profile_id = ?',
        )
        .run(Number(enabled), profileId);
    });
  }
  edit(profileId: string, id: string, edit: MemoryEdit) {
    this.transaction(() => {
      this.requireVersion(profileId, edit.version);
      this.validateFact(edit);
      const result = this.db
        .prepare(
          `UPDATE memories SET topic = ?, fact = ?, scope = ?, expires_at = ?,
        updated_at = ?, evidence = '[]', origin = 'admin', renew_on_recall = 0 WHERE id = ? AND profile_id = ?`,
        )
        .run(
          edit.topic.trim(),
          edit.fact.trim(),
          edit.scope,
          edit.expiresAt ? Date.parse(edit.expiresAt) : null,
          this.now(),
          id,
          profileId,
        );
      if (!result.changes) throw new MemoryError('Souvenir introuvable.', 404);
      this.bump(profileId);
    });
  }
  forget(profileId: string, id: string | null, version: number) {
    this.transaction(() => {
      this.requireVersion(profileId, version);
      if (id) {
        const result = this.db
          .prepare('DELETE FROM memories WHERE id = ? AND profile_id = ?')
          .run(id, profileId);
        if (!result.changes) throw new MemoryError('Souvenir introuvable.', 404);
      } else this.db.prepare('DELETE FROM memories WHERE profile_id = ?').run(profileId);
      this.bump(profileId);
    });
  }
  /** Enregistrement explicite, sans attendre la fin de conversation. */
  /**
   * Modifie uniquement la conservation d'un souvenir existant.
   * Le contenu, le sujet et l'identifiant restent inchanges.
   */
  changeRetention(
    profileId: string,
    memoryId: string,
    version: number,
    durationMs: number | null,
    permanent: boolean,
  ): MemoryFact {
    return this.transaction(() => {
      const policy = this.requireVersion(profileId, version);

      if (!policy.enabled)
        throw new MemoryError('Memoire non autorisee.', 403);

      const memory = this.list(profileId).find(
        (item) => item.id === memoryId,
      );

      if (!memory)
        throw new MemoryError('Souvenir introuvable.', 404);

      if (permanent && durationMs !== null)
        throw new MemoryError('Duree incompatible.');

      if (
        durationMs !== null &&
        (
          !Number.isSafeInteger(durationMs) ||
          durationMs <= 0
        )
      )
        throw new MemoryError('Duree invalide.');

      const now = this.now();

      const scope = permanent
        ? 'durable'
        : 'temporary';

      const renew = !permanent && durationMs === null;

      const expiresAt = permanent
        ? null
        : now + (
            durationMs ??
            this.inactivityDays(profileId) * 86400000
          );

      if (
        expiresAt !== null &&
        (
          !Number.isSafeInteger(expiresAt) ||
          expiresAt > 8640000000000000
        )
      )
        throw new MemoryError('Expiration invalide.');

      this.db.prepare(`
        UPDATE memories
        SET scope = ?,
            expires_at = ?,
            renew_on_recall = ?,
            updated_at = ?
        WHERE id = ? AND profile_id = ?
      `).run(
        scope,
        expiresAt,
        Number(renew),
        now,
        memoryId,
        profileId,
      );

      this.bump(profileId);

      return this.list(profileId).find(
        (item) => item.id === memoryId,
      )!;
    });
  }

  updateExplicit(
    profileId: string,
    memoryId: string,
    version: number,
    fact: string,
    durationMs: number | null = null,
    permanent = false,
  ): MemoryFact {
    return this.transaction(() => {
      const policy = this.requireVersion(profileId, version);

      if (!policy.enabled)
        throw new MemoryError('Memoire non autorisee.', 403);

      const memories = this.list(profileId);

      const existing = memories.find(
        (memory) => memory.id === memoryId,
      );

      if (!existing)
        throw new MemoryError('Souvenir introuvable.', 404);

      if (permanent && durationMs !== null)
        throw new MemoryError('Duree incompatible.');

      if (
        durationMs !== null &&
        (!Number.isSafeInteger(durationMs) || durationMs <= 0)
      )
        throw new MemoryError('Duree invalide.');

      fact = normalizedMemoryValue(existing.topic, fact).trim();

      if (
        memories.some(
          (memory) =>
            memory.id !== memoryId &&
            equivalentMemory(memory, {
              topic: existing.topic,
              fact,
            }),
        )
      )
        throw new MemoryError(
          'Cette valeur existe deja dans un autre souvenir.',
        );

      const now = this.now();

      let scope = existing.scope;
      let expiresAt = existing.expiresAt;
      let renew = Boolean(existing.renewOnRecall);

      if (permanent) {
        scope = 'durable';
        expiresAt = null;
        renew = false;
      } else if (durationMs !== null) {
        scope = 'temporary';
        expiresAt = now + durationMs;
        renew = false;
      }

      if (
        expiresAt !== null &&
        (
          !Number.isSafeInteger(expiresAt) ||
          expiresAt > 8640000000000000
        )
      )
        throw new MemoryError('Expiration invalide.');

      this.validateFact({
        topic: existing.topic,
        fact,
        scope,
        expiresAt: expiresAt === null
          ? null
          : new Date(expiresAt).toISOString(),
      });

      this.db.prepare(`
        UPDATE memories
        SET fact = ?,
            scope = ?,
            expires_at = ?,
            renew_on_recall = ?,
            updated_at = ?,
            evidence = '[]',
            origin = 'conversation'
        WHERE id = ? AND profile_id = ?
      `).run(
        fact,
        scope,
        expiresAt,
        Number(renew),
        now,
        memoryId,
        profileId,
      );

      this.bump(profileId);

      return this.list(profileId).find(
        (memory) => memory.id === memoryId,
      )!;
    });
  }

  rememberExplicit(
    profileId: string,
    topic: string,
    fact: string,
    durationMs: number | null = null,
    permanent = false,
  ): MemoryFact {
    return this.transaction(() => {
      const policy = this.policy(profileId);

      if (!policy?.enabled)
        throw new MemoryError('Memoire non autorisee.', 403);

      if (permanent && durationMs !== null)
        throw new MemoryError('Duree incompatible avec un souvenir permanent.');

      if (durationMs !== null &&
          (!Number.isSafeInteger(durationMs) || durationMs <= 0))
        throw new MemoryError('Duree invalide.');

      const now = this.now();

      fact = normalizedMemoryValue(topic, fact);

      const memories = this.list(profileId);

      const matches = memories.filter(
        (m) => equivalentMemory(m, { topic, fact }),
      );

      if (matches.length > 1)
        throw new MemoryError(
          'Plusieurs souvenirs identiques. Une clarification est necessaire.',
        );

      const existing = matches[0];

      let scope: 'durable' | 'temporary' =
        permanent ? 'durable' : 'temporary';

      let renew = !permanent && durationMs === null;

      let expiresAt: number | null = permanent
        ? null
        : now + (durationMs ?? this.inactivityDays(profileId) * 86400000);

      // Sans nouvelle duree explicite, conserver la politique existante.
      if (existing && !permanent && durationMs === null) {
        scope = existing.scope;
        renew = Boolean(existing.renewOnRecall);

        expiresAt = renew
          ? now + this.inactivityDays(profileId) * 86400000
          : existing.expiresAt;
      }

      if (expiresAt !== null &&
          (!Number.isFinite(expiresAt) || expiresAt > 8640000000000000))
        throw new MemoryError('Expiration invalide.');

      this.validateFact({
        topic,
        fact,
        scope,
        expiresAt: expiresAt === null
          ? null
          : new Date(expiresAt).toISOString(),
      });

      if (!existing && memories.length >= 256)
        throw new MemoryError('Limite de 256 souvenirs atteinte.');

      const id = existing?.id ?? randomUUID();

      this.db.prepare(`
        INSERT INTO memories (
          id, profile_id, topic, fact, scope, expires_at,
          created_at, updated_at, evidence, origin, renew_on_recall
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, '[]', 'conversation', ?)
        ON CONFLICT(id) DO UPDATE SET
          scope = excluded.scope,
          expires_at = excluded.expires_at,
          updated_at = excluded.updated_at,
          renew_on_recall = excluded.renew_on_recall
      `).run(
        id,
        profileId,
        topic.trim(),
        fact.trim(),
        scope,
        expiresAt,
        existing?.createdAt ?? now,
        now,
        Number(renew),
      );

      this.bump(profileId);

      return this.list(profileId).find((m) => m.id === id)!;
    });
  }

  /** Renouvelle uniquement les souvenirs effectivement consultes. */
  renewRecalled(profileId: string, ids: string[]): void {
    this.transaction(() => {
      if (!this.policy(profileId)?.enabled) return;

      const now = this.now();
      const expiresAt =
        now + this.inactivityDays(profileId) * 86400000;

      const statement = this.db.prepare(`
        UPDATE memories
        SET expires_at = ?
        WHERE id = ?
          AND profile_id = ?
          AND scope = 'temporary'
          AND renew_on_recall = 1
          AND expires_at > ?
          AND expires_at < ?
      `);

      for (const id of new Set(ids)) {
        statement.run(
          expiresAt, id, profileId, now, expiresAt
        );
      }
    });
  }

  private validateFact(value: {
    topic: string;
    fact: string | null;
    scope: string;
    expiresAt: string | null;
  }) {
    if (
      !value.topic.trim() ||
      value.topic.length > 80 ||
      !value.fact?.trim() ||
      value.fact.length > 500
    )
      throw new MemoryError('Sujet ou souvenir invalide.');
    if (
      value.scope === 'durable'
        ? value.expiresAt !== null
        : value.scope !== 'temporary' ||
          !value.expiresAt ||
          !Number.isFinite(Date.parse(value.expiresAt)) ||
          Date.parse(value.expiresAt) <= this.now()
    )
      throw new MemoryError(
        'Un souvenir temporaire exige une expiration future ; un souvenir durable n’en a pas.',
      );
  }
  begin(interactionId: string, profileId: string, version: number): MemoryBatch | null {
    const policy = this.policy(profileId);
    if (!policy?.enabled || policy.version !== version) return null;
    const batch: MemoryBatch = {
      id: randomUUID(),
      interactionId,
      profileId,
      version,
      status: 'extracting',
      reason: null,
      createdAt: this.now(),
    };
    const result = this.db
      .prepare(
        `INSERT OR IGNORE INTO memory_batches
      (id, interaction_id, profile_id, version, status, created_at) VALUES (?, ?, ?, ?, 'extracting', ?)`,
      )
      .run(batch.id, interactionId, profileId, version, batch.createdAt);
    return result.changes ? batch : null;
  }
  finish(id: string, status: MemoryBatch['status'], reason: string | null = null) {
    this.db
      .prepare(
        "UPDATE memory_batches SET status = ?, reason = ? WHERE id = ? AND status = 'extracting'",
      )
      .run(status, reason, id);
  }
  recover() {
    this.db
      .prepare(
        "UPDATE memory_batches SET status = 'cancelled', reason = 'Serveur redémarré ; transcription purgée.' WHERE status = 'extracting'",
      )
      .run();
  }
  private extractionRetention(
    profileId: string,
    previous: MemoryFact | undefined,
    turns: MemoryTurn[],
  ): {
    scope: 'durable' | 'temporary';
    expiresAt: number | null;
    renewOnRecall: boolean;
  } {
    const now = this.now();

    const defaultExpiration =
      now + this.inactivityDays(profileId) * 86400000;

    const numbers: Record<string, number> = {
      un: 1, une: 1, deux: 2, trois: 3,
      quatre: 4, cinq: 5, six: 6, sept: 7,
      huit: 8, neuf: 9, dix: 10, onze: 11,
      douze: 12, treize: 13, quatorze: 14,
      quinze: 15, seize: 16, vingt: 20,
      trente: 30,
    };

    const directives = new Set<number | 'permanent' | 'unsupported'>();

    for (const turn of turns) {
      const text = turn.text
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLocaleLowerCase('fr')
        .replace(/[^a-z0-9 ]/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim()
        .replace(
          /^(?:(?:syrius|sirius|cornelius|alors|bon|dis moi|s il te plait) )+/u,
          '',
        );

      const lead = text.match(
        /^(?:retiens|memorise|enregistre|sauvegarde|note|garde|souviens toi|rappelle toi|(?:est ce que tu peux|peux tu|pourrais tu|tu peux) (?:retenir|memoriser|enregistrer|sauvegarder|garder|noter)|(?:je veux|je voudrais|j aimerais|je souhaiterais) que tu (?:retiennes|memorises|enregistres|sauvegardes|gardes|notes))\b/u,
      );

      if (!lead) continue;

      const rest = text.slice(lead[0].length).trim();

      if (/^(?:ne|pas|jamais)\b/u.test(rest))
        continue;

      if (
        /^(?:en memoire )?(?:definitivement|indefiniment|pour toujours|de facon permanente|de maniere permanente)\b/u.test(rest) ||
        /\ben memoire (?:definitivement|indefiniment|pour toujours)\b/u.test(rest)
      ) {
        directives.add('permanent');
        continue;
      }

      const clause =
        rest.match(
          /^(?:en memoire )?(?:(?:ca|cela|cette information|ce souvenir) )?((?:pendant|pour|durant|jusqu)\b.*)$/u,
        )?.[1] ??
        rest.match(
          /\ben memoire ((?:pendant|pour|durant|jusqu)\b.*)$/u,
        )?.[1] ??
        (
          !/\bque\b/u.test(rest)
            ? rest.match(/\b((?:pendant|pour|durant|jusqu)\b.*)$/u)?.[1]
            : undefined
        );

      if (!clause) continue;

      const match = clause.match(
        /^(?:pendant|pour|durant) (\d+|[a-z]+) (minutes?|heures?|jours?|semaines?)\b/u,
      );

      if (!match) {
        directives.add('unsupported');
        continue;
      }

      const amount = /^\d+$/u.test(match[1]!)
        ? Number(match[1])
        : numbers[match[1]!];

      if (
        typeof amount !== 'number' ||
        !Number.isSafeInteger(amount) ||
        amount <= 0
      ) {
        directives.add('unsupported');
        continue;
      }

      const unit = match[2]!;

      const multiplier =
        unit.startsWith('minute') ? 60000 :
        unit.startsWith('heure') ? 3600000 :
        unit.startsWith('jour') ? 86400000 :
        604800000;

      const duration = amount * multiplier;

      if (
        !Number.isSafeInteger(duration) ||
        now + duration > 8640000000000000
      )
        directives.add('unsupported');
      else
        directives.add(duration);
    }

    if (
      directives.has('unsupported') ||
      directives.size > 1
    )
      throw new MemoryError(
        'Duree demandee ambigue ou non prise en charge.',
      );

    const directive = [...directives][0];

    if (directive === 'permanent')
      return {
        scope: 'durable',
        expiresAt: null,
        renewOnRecall: false,
      };

    if (typeof directive === 'number')
      return {
        scope: 'temporary',
        expiresAt: now + directive,
        renewOnRecall: false,
      };

    if (previous?.scope === 'durable')
      return {
        scope: 'durable',
        expiresAt: null,
        renewOnRecall: false,
      };

    if (previous && !previous.renewOnRecall)
      return {
        scope: 'temporary',
        expiresAt: previous.expiresAt,
        renewOnRecall: false,
      };

    return {
      scope: 'temporary',
      expiresAt: defaultExpiration,
      renewOnRecall: true,
    };
  }

  apply(batch: MemoryBatch, proposal: unknown, turns: MemoryTurn[]): boolean {
    return this.transaction(() => {
      const stored = this.db
        .prepare(`SELECT ${batchColumns} FROM memory_batches WHERE id = ?`)
        .get(batch.id) as unknown as MemoryBatch | undefined;
      if (!stored || stored.status !== 'extracting') return false;
      const policy = this.policy(stored.profileId);
      const reject = (reason: string) => {
        this.finish(stored.id, 'rejected', reason);
        return false;
      };
      if (!policy?.enabled || policy.version !== stored.version)
        return reject('Politique ou version mémoire modifiée.');
      if (!validators.memoryChanges(proposal)) return reject('Proposition hors contrat.');
      const evidence = new Map(
        turns
          .filter(
            (turn) =>
              turn.profileId === stored.profileId &&
              turn.version === stored.version &&
              turn.text.trim(),
          )
          .map((turn) => [turn.id, turn]),
      );
      const existing = new Map(this.list(stored.profileId).map((fact) => [fact.id, fact]));
      const anywhere = this.db.prepare('SELECT 1 FROM memories WHERE id = ?');
      // Les petits modèles locaux confondent souvent ajout et correction : un « update » vers un
      // identifiant inventé, ou un « add » qui en porte un. Un « add » reste un ajout. Un
      // « update » sans souvenir à viser devient un ajout seulement si le profil n'a aucun
      // souvenir du même sujet : sinon ce serait garder deux faits contradictoires (« Préfère le
      // thé. » et « Préfère le café. »), et le lot reste rejeté. Un « forget » sans souvenir reste
      // rejeté : la demande d'oubli ne doit pas disparaître sans trace. Un identifiant connu, de ce
      // profil ou d'un autre, garde la vérification stricte ci-dessous, et chaque fait reste soumis
      // à ses preuves. Les sujets ajoutés par le lot comptent aussi : deux « update » inventés sur
      // un même sujet nouveau ne deviennent pas deux ajouts contradictoires. Le sujet est comparé
      // sans casse ni espaces superflus ; un sujet reformulé (« boissons ») reste un autre sujet.
      const subject = (topic: string) =>
        topic.normalize('NFC').trim().replace(/\s+/gu, ' ').toLocaleLowerCase('fr');
      const subjects = new Set([...existing.values()].map((fact) => subject(fact.topic)));
      let ambiguousDuplicate = false;

      const changes = proposal.changes.map((original) => {
        const change = {
          ...original,
          fact: original.fact === null
            ? null
            : normalizedMemoryValue(original.topic, original.fact),
        };
        const known =
          change.memoryId !== null &&
          (existing.has(change.memoryId) || !!anywhere.get(change.memoryId));
        if (known) return change;
        if (change.operation === 'add') {
          subjects.add(subject(change.topic));

          const matches = change.fact === null
            ? []
            : [...existing.values()].filter(
                (memory) => equivalentMemory(memory, {
                  topic: change.topic,
                  fact: change.fact!,
                }),
              );

          if (matches.length > 1)
            ambiguousDuplicate = true;

          if (matches.length === 1)
            return {
              ...change,
              operation: 'update' as const,
              memoryId: matches[0]!.id,
            };

          return { ...change, memoryId: null };
        }
        if (change.operation === 'update' && !subjects.has(subject(change.topic))) {
          subjects.add(subject(change.topic));
          return { ...change, operation: 'add' as const, memoryId: null };
        }
        return change;
      });
      if (ambiguousDuplicate)
        return reject('Plusieurs souvenirs equivalents a rapprocher.');

      const touched = new Set<string>();

      const retentions = new Map<
        (typeof changes)[number],
        ReturnType<MemoryRepository['extractionRetention']>
      >();
      for (const change of changes) {
        if (change.evidenceTurnIds.some((id) => !evidence.has(id)))
          return reject('Preuve absente ou non attribuable.');
        if (
          change.operation === 'add'
            ? change.memoryId !== null
            : !change.memoryId || !existing.has(change.memoryId)
        )
          return reject('Souvenir absent ou propriétaire incompatible.');
        if (change.memoryId && touched.has(change.memoryId))
          return reject('Opérations contradictoires dans un même lot.');
        if (change.memoryId) touched.add(change.memoryId);
        if (change.operation === 'forget') {
          if (change.fact !== null || !change.topic.trim()) return reject('Oubli invalide.');
        } else {
          try {
            this.validateFact(change);

            const previous = change.memoryId
              ? existing.get(change.memoryId)
              : undefined;

            const retention = this.extractionRetention(
              stored.profileId,
              previous,
              change.evidenceTurnIds.map(
                (id) => evidence.get(id)!,
              ),
            );

            this.validateFact({
              ...change,
              scope: retention.scope,
              expiresAt: retention.expiresAt === null
                ? null
                : new Date(retention.expiresAt).toISOString(),
            });

            retentions.set(change, retention);
          } catch {
            return reject('Fait ou expiration invalide.');
          }
        }
      }
      if (
        existing.size +
          changes.filter((c) => c.operation === 'add').length -
          changes.filter((c) => c.operation === 'forget').length >
        256
      )
        return reject('Limite de 256 souvenirs par profil atteinte.');
      let written = 0;
      for (const change of changes) {
        if (change.operation === 'forget') {
          this.db
            .prepare('DELETE FROM memories WHERE id = ? AND profile_id = ?')
            .run(change.memoryId!, stored.profileId);
          written++;
          continue;
        }
        const proof = change.evidenceTurnIds.map((id) => {
          const turn = evidence.get(id)!;
          return {
            turnId: id,
            interactionId: stored.interactionId,
            startMs: turn.startMs,
            endMs: turn.endMs,
          };
        });
        const retention = retentions.get(change)!;

        if (
          change.operation === 'add' &&
          this.list(stored.profileId).some(
            (m) =>
              equivalentMemory(m, {
                topic: change.topic,
                fact: change.fact!,
              }) &&
              m.scope === retention.scope &&
              m.expiresAt === retention.expiresAt &&
              m.renewOnRecall === retention.renewOnRecall,
          )
        )
          continue;
        this.db
          .prepare(
            `INSERT INTO memories (id, profile_id, topic, fact, scope, expires_at, created_at, updated_at, evidence, origin, renew_on_recall)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'conversation', ?)
          ON CONFLICT(id) DO UPDATE SET topic = excluded.topic, fact = excluded.fact, scope = excluded.scope,
            expires_at = excluded.expires_at, updated_at = excluded.updated_at, evidence = excluded.evidence, origin = 'conversation',
          renew_on_recall = excluded.renew_on_recall`,
          )
          .run(
            change.memoryId ?? randomUUID(),
            stored.profileId,
            change.topic.trim(),
            change.fact!.trim(),
            retention.scope,
            retention.expiresAt,
            this.now(),
            this.now(),
            JSON.stringify(proof),
            Number(retention.renewOnRecall),
          );
        written++;
      }
      if (changes.length) this.bump(stored.profileId);
      // L’administration distingue une conversation sans fait utile d’une écriture réelle.
      this.finish(
        stored.id,
        'applied',
        written
          ? `${written} changement${written > 1 ? 's' : ''} enregistré${written > 1 ? 's' : ''}.`
          : 'Aucun fait à retenir dans cette conversation.',
      );
      return true;
    });
  }
}
