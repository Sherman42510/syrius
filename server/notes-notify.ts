import type { AddonHttpClient } from '../shared/addons.js';
import type { NotesNotifyDiscovery } from '../shared/notes-lists.js';

type Config = { enabled: boolean; url?: string | null; token?: string | null };
export type NotifyStatus = 'succeeded' | 'failed' | 'unknown';
export const validNotifyEntity = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 255 && /^notify\.[a-z0-9_]+$/u.test(value);
const record = (value: unknown): Record<string, unknown> | null =>
  value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;

export function createNotesNotifier(http: AddonHttpClient, getConfig: () => Config) {
  function connection() {
    const ha = getConfig();
    if (!ha.enabled || !ha.url || !ha.token) throw new Error('Home Assistant non configuré ou désactivé.');
    return { url: ha.url.replace(/\/+$/u, ''), headers: { Authorization: 'Bearer ' + ha.token, 'Content-Type': 'application/json' } };
  }
  async function discover(): Promise<NotesNotifyDiscovery> {
    const ha = connection();
    async function read(path: string) {
      const response = await http.fetch({url: ha.url + path, headers: ha.headers, timeoutMs: 8000, maxBytes: 16 * 1024 * 1024});
      if (response.status !== 200 || response.truncated) throw new Error('Lecture Home Assistant impossible.');
      return response.json();
    }
    const [config, services, states] = await Promise.all([read('/api/config'), read('/api/services'), read('/api/states')]);
    if (!Array.isArray(services) || !Array.isArray(states)) throw new Error('Réponse Home Assistant invalide.');
    const notify = services.map(record).find(s => s?.domain === 'notify');
    const available = !!record(notify?.services)?.send_message;
    const version = record(config)?.version;
    const entities: NotesNotifyDiscovery['entities'] = [];
    for (const raw of states) {
      const state = record(raw);
      if (!state || !validNotifyEntity(state.entity_id)) continue;
      const name = record(state.attributes)?.friendly_name;
      entities.push({id: state.entity_id, name: typeof name === 'string' ? name : state.entity_id, available: state.state !== 'unavailable'});
    }
    entities.sort((a,b) => a.name.localeCompare(b.name, 'fr'));
    return {version: typeof version === 'string' ? version : null, available, entities};
  }
  async function send(entityId: string, title: string, message: string): Promise<NotifyStatus> {
    if (!validNotifyEntity(entityId)) return 'failed';
    let ha: ReturnType<typeof connection>;
    try { ha = connection(); } catch { return 'failed'; }
    try {
      const response = await http.fetch({url: ha.url + '/api/services/notify/send_message', method: 'POST', headers: ha.headers,
        // Le préfixe empêche les commandes spéciales de l'application Companion.
        body: JSON.stringify({entity_id: entityId, title, message: 'Cornelius — ' + title + '\n' + message}), timeoutMs: 4000, maxBytes: 64 * 1024});
      return response.status >= 200 && response.status < 300 ? 'succeeded' : response.status >= 500 ? 'unknown' : 'failed';
    } catch { return 'unknown'; }
  }
  return {discover, send};
}
export type NotesNotifier = ReturnType<typeof createNotesNotifier>;
