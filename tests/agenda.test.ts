import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { agendaMigration, AgendaRepository, AgendaTools, AgendaReminders, createAgendaClient, dateTime, agendaRange } from '../server/agenda.js';
import type { AddonHttpClient, AddonHttpRequest } from '../shared/addons.js';
const zone = 'Europe/Paris';
const start = '2026-12-03T14:00:00+01:00', end = '2026-12-03T15:00:00+01:00';
const evt = { summary: 'Garage', start: { dateTime: start }, end: { dateTime: end }, uid: 'uid1', description: 'Détails', location: 'Roanne' };
function fixture(t: TestContext) { const db = new DatabaseSync(':memory:'); db.exec(agendaMigration); t.after(() => db.close()); const repo = new AgendaRepository(db); repo.save({ enabled: true, revision: 0, calendars: [{ entityId: 'calendar.famille', name: 'Famille', profileId: null, writable: true }, { entityId: 'calendar.perso', name: 'Personnel', profileId: 'a', writable: true }, { entityId: 'calendar.readonly', name: 'Lecture', profileId: 'b', writable: false }] }); const requests: AddonHttpRequest[] = []; const wsCalls: unknown[] = []; let events: Record<string, unknown>[] = []; let offline = false; const http: AddonHttpClient = { async fetch(r) { requests.push(r); if (offline)
        throw new Error('offline'); const u = new URL(r.url); let data: unknown; if (u.pathname === '/api/states')
        data = ['famille', 'perso', 'readonly'].map(name => ({ entity_id: 'calendar.' + name, state: 'off', attributes: { friendly_name: name, supported_features: name === 'readonly' ? 0 : 7 } }));
    else if (u.pathname.startsWith('/api/states/calendar.')) {
        const entity_id = u.pathname.split('/').at(-1);
        data = { entity_id, state: 'off', attributes: { supported_features: entity_id === 'calendar.readonly' ? 0 : 7 } };
    }
    else if (u.pathname.startsWith('/api/calendars/'))
        data = events;
    else if (u.pathname === '/api/services/calendar/create_event')
        data = [];
    else
        throw new Error('Unexpected request'); return { status: 200, headers: {}, text: () => JSON.stringify(data), json: () => data, bytes: () => new TextEncoder().encode(JSON.stringify(data)), truncated: false, url: r.url }; } }; const client = createAgendaClient(http, () => ({ enabled: true, url: 'http://ha.local:8123', token: 'test' }), async (type, fields) => { wsCalls.push({ type, fields }); }, zone); const tools = new AgendaTools(repo, client, zone); const run = (action: string, extra: Record<string, unknown> = {}, profileId: string | null = null) => tools.run({ profileId, profileName: null, interactionId: null, callId: null }, 'agenda__manage', { action, calendar: 'Famille', start, end, summary: 'Garage', description: null, location: null, new_start: null, new_end: null, new_summary: null, confirmed: false, ...extra }); return { repo, client, tools, run, requests, wsCalls, setEvents: (e: Record<string, unknown>[]) => { events = e; }, offline: () => { offline = true; } }; }
test('date locale et passage à l’heure d’été', () => { assert.equal(new Date(dateTime('2026-12-03', zone)).toISOString(), '2026-12-02T23:00:00.000Z'); const r = agendaRange('2026-03-29', '2026-03-30', zone); assert.equal(r.b - r.a, 23 * 3600000); assert.throws(() => dateTime('2026-02-30', zone)); assert.throws(() => dateTime('2026-12-03T14:00', zone)); });
test('agenda désactivé par défaut et révision atomique', () => { const db = new DatabaseSync(':memory:'); try {
    db.exec(agendaMigration);
    const r = new AgendaRepository(db);
    assert.equal(r.get().enabled, false);
    r.save({ ...r.get(), enabled: true });
    assert.throws(() => r.save({ enabled: false, revision: 0, calendars: [] }));
}
finally {
    db.close();
} });
test('découverte des capacités', async (t) => { const f = fixture(t); assert.equal((await f.client.discover()).find(c => c.entityId === 'calendar.readonly')?.features, 0); });
test('lecture en temps réel avec dates HA et carte foyer', async (t) => { const f = fixture(t); f.setEvents([evt]); const r = await f.run('read'); assert.equal(r.tool.status, 'succeeded'); assert.ok(r.card); assert.equal(r.tool.result?.total, 1); const q = new URL(f.requests.find(r => r.url.includes('/api/calendars/'))!.url); assert.equal(q.searchParams.get('start'), '2026-12-03T13:00:00.000Z'); });
test('cloisonnement profil et absence de carte privée', async (t) => { const f = fixture(t); assert.equal((await f.run('read', { calendar: 'Personnel' })).tool.status, 'failed'); assert.equal((await f.run('read', { calendar: 'Personnel' }, 'b')).tool.status, 'failed'); assert.equal(f.requests.length, 0); f.setEvents([evt]); const r = await f.run('read', { calendar: 'Personnel' }, 'a'); assert.equal(r.tool.status, 'succeeded'); assert.equal(r.card, null); });
test('création REST avec horaires et titre', async (t) => { const f = fixture(t); const r = await f.run('create'); assert.equal(r.tool.status, 'succeeded'); const body = JSON.parse(String(f.requests.at(-1)?.body)); assert.equal(body.entity_id, 'calendar.famille'); assert.equal(body.start_date_time, start); });
test('détection de doublon et conflit', async (t) => { const f = fixture(t); f.setEvents([evt]); assert.equal((await f.run('create')).tool.status, 'succeeded'); assert.equal((await f.run('create', { summary: 'Autre' })).tool.status, 'failed'); assert.ok(f.requests.every(r => r.method !== 'POST')); });
test('création journée entière', async (t) => { const f = fixture(t); assert.equal((await f.run('create', { start: '2026-12-03', end: '2026-12-04' })).tool.status, 'succeeded'); const b = JSON.parse(String(f.requests.at(-1)?.body)); assert.equal(b.start_date, '2026-12-03'); assert.equal(b.end_date, '2026-12-04'); });
test('suppression confirmée via uid et websocket', async (t) => { const f = fixture(t); f.setEvents([evt]); assert.equal((await f.run('delete')).tool.status, 'failed'); assert.equal(f.wsCalls.length, 0); assert.equal((await f.run('delete', { confirmed: true })).tool.status, 'succeeded'); assert.deepEqual(f.wsCalls, [{ type: 'calendar/event/delete', fields: { entity_id: 'calendar.famille', uid: 'uid1' } }]); });
test('modification conserve les détails', async (t) => { const f = fixture(t); f.setEvents([evt]); assert.equal((await f.run('update', { confirmed: true, new_start: '2026-12-03T16:00:00+01:00', new_end: '2026-12-03T17:00:00+01:00' })).tool.status, 'succeeded'); assert.deepEqual(f.wsCalls, [{ type: 'calendar/event/update', fields: { entity_id: 'calendar.famille', uid: 'uid1', event: { summary: 'Garage', dtstart: '2026-12-03T15:00:00.000Z', dtend: '2026-12-03T16:00:00.000Z', description: 'Détails', location: 'Roanne' } } }]); });
test('récurrence, ambiguïté et lecture seule bloquent les mutations', async (t) => { const f = fixture(t); f.setEvents([{ ...evt, recurrence_id: '20261203' }]); assert.equal((await f.run('delete', { confirmed: true })).tool.status, 'failed'); f.setEvents([evt, { ...evt, uid: 'uid2' }]); assert.equal((await f.run('delete', { confirmed: true })).tool.status, 'failed'); assert.equal((await f.run('create', { calendar: 'Lecture' }, 'b')).tool.status, 'failed'); assert.equal(f.wsCalls.length, 0); });
test('pas de faux succès si HA indisponible', async (t) => { const f = fixture(t); f.offline(); assert.equal((await f.run('read')).tool.status, 'failed'); assert.equal((await f.run('create')).tool.status, 'failed'); });
test('création série hebdomadaire confirmée', async (t) => { const f = fixture(t); assert.equal((await f.run('create', { repeat: 'WEEKLY' })).tool.status, 'failed'); assert.equal((await f.run('create', { repeat: 'WEEKLY', confirmed: true })).tool.status, 'succeeded'); assert.deepEqual(f.wsCalls, [{ type: 'calendar/event/create', fields: { entity_id: 'calendar.famille', event: { summary: 'Garage', dtstart: start, dtend: end, description: '', location: '', rrule: 'FREQ=WEEKLY' } } }]); });
test('rappels persistants sans doublon et sans fuite vers autre profil', async (t) => { const f = fixture(t); const s = f.repo.get(); f.repo.save({ ...s, calendars: s.calendars.map(c => ({ ...c, reminderMinutes: 60, reminderRecipient: 'notify.alice' })) }); f.setEvents([evt]); const sent: string[] = []; const recipients = () => [{ name: 'Alice', service: 'notify.alice', profileId: 'a' }]; const now = () => Date.parse(start) - 3600000; const make = () => new AgendaReminders(f.repo, f.client, recipients, async (e, _title, message) => { sent.push(e + ':' + message); }, zone, now); await make().tick(); assert.equal(sent.length, 2); await make().tick(); assert.equal(sent.length, 2); assert.ok(sent.every(x => x.startsWith('notify.alice:Garage'))); assert.ok(!f.requests.some(r => r.url.includes('calendar.readonly'))); });
test('rappel après échéance non envoyé', async (t) => { const f = fixture(t); const s = f.repo.get(); f.repo.save({ ...s, calendars: [{ ...s.calendars[0]!, reminderMinutes: 60, reminderRecipient: 'notify.alice' }] }); f.setEvents([evt]); let sent = 0; const r = new AgendaReminders(f.repo, f.client, () => [{ name: 'Alice', service: 'notify.alice', profileId: 'a' }], async () => { sent++; }, zone, () => Date.parse(start) - 3600000 + 121000); await r.tick(); assert.equal(sent, 0); });

const wholeDay = { summary: 'Congés', start: { date: '2026-12-03' }, end: { date: '2026-12-04' }, uid: 'day1' };
test('ajout horaire pendant un événement journée entière', async (t) => {
    const f = fixture(t); f.setEvents([wholeDay]);
    assert.equal((await f.run('create')).tool.status, 'succeeded');
    assert.equal(f.requests.filter(r => r.method === 'POST').length, 1);
});
test('ajout journée entière avec rendez-vous horaire et autre journée entière', async (t) => {
    const f = fixture(t); f.setEvents([evt, wholeDay]);
    assert.equal((await f.run('create', { summary: 'Anniversaire', start: '2026-12-03', end: '2026-12-04' })).tool.status, 'succeeded');
    assert.equal(f.requests.filter(r => r.method === 'POST').length, 1);
});
test('doublon exact journée entière toujours détecté', async (t) => {
    const f = fixture(t); f.setEvents([wholeDay]);
    assert.equal((await f.run('create', { summary: 'Congés', start: '2026-12-03', end: '2026-12-04' })).tool.status, 'succeeded');
    assert.ok(f.requests.every(r => r.method !== 'POST'));
});
test('déplacement horaire pendant une journée entière autorisé', async (t) => {
    const f = fixture(t); f.setEvents([evt, wholeDay]);
    assert.equal((await f.run('update', { confirmed: true, new_start: '2026-12-03T16:00:00+01:00', new_end: '2026-12-03T17:00:00+01:00' })).tool.status, 'succeeded');
    assert.equal(f.wsCalls.length, 1);
});
test('déplacement horaire en conflit avec un autre horaire toujours refusé', async (t) => {
    const f = fixture(t); f.setEvents([evt, wholeDay, { ...evt, uid: 'uid2', summary: 'Autre', start: { dateTime: '2026-12-03T16:00:00+01:00' }, end: { dateTime: '2026-12-03T17:00:00+01:00' } }]);
    assert.equal((await f.run('update', { confirmed: true, new_start: '2026-12-03T16:00:00+01:00', new_end: '2026-12-03T17:00:00+01:00' })).tool.status, 'failed');
    assert.equal(f.wsCalls.length, 0);
});
test('disponibilité signale une journée entière sans créneau horaire occupé', async (t) => {
    const f = fixture(t); f.setEvents([wholeDay]);
    const r = await f.run('availability');
    assert.equal(r.tool.status, 'succeeded');
    assert.equal(r.tool.result?.total, 1);
    assert.match(JSON.stringify(r.tool), /sans rendez-vous horaire/);
});
