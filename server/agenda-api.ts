import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { NotesRecipient } from '../shared/notes-lists.js';
import type { AgendaSettings } from '../shared/agenda.js';
import type { ProfileRepository } from './storage.js';
import { validCalendar, type AgendaClient, type AgendaRepository } from './agenda.js';
import { notesKey } from './notes-lists-store.js';
export function registerAgenda(app: FastifyInstance, store: AgendaRepository, client: AgendaClient, profiles: ProfileRepository, requireAdmin: (request: FastifyRequest, reply: FastifyReply) => Promise<void>, changed: () => void, recipients: () => NotesRecipient[]) {
    const admin = { preHandler: requireAdmin };
    app.get('/api/admin/agenda', admin, () => store.get());
    app.get('/api/admin/agenda/recipients', admin, () => recipients());
    app.get('/api/admin/agenda/calendars', admin, async (_r, reply) => { try {
        return await client.discover();
    }
    catch {
        return reply.code(502).send({ error: 'Calendriers Home Assistant inaccessibles.' });
    } });
    app.put<{
        Body: AgendaSettings;
    }>('/api/admin/agenda', admin, async (r, reply) => { const s = r.body; if (!s || typeof s.enabled !== 'boolean' || !Number.isInteger(s.revision) || !Array.isArray(s.calendars) || s.calendars.length > 20)
        return reply.code(400).send({ error: 'Réglages invalides.' }); const ids = new Set<string>(), names = new Set<string>(); for (const c of s.calendars) {
        if (!c || !validCalendar(c.entityId) || typeof c.name !== 'string' || !c.name.trim() || c.name.length > 80 || /[\u0000-\u001f\u007f]/u.test(c.name) || typeof c.writable !== 'boolean' || (c.profileId !== null && (typeof c.profileId !== 'string' || !profiles.get(c.profileId))) || ids.has(c.entityId) || names.has(notesKey(c.name)))
            return reply.code(400).send({ error: 'Association invalide ou en double.' });
        if (c.reminderMinutes != null || c.reminderRecipient != null) {
            if (typeof c.reminderMinutes !== 'number' || !Number.isInteger(c.reminderMinutes) || c.reminderMinutes < 5 || c.reminderMinutes > 1440 || !recipients().some(r => r.service === c.reminderRecipient && (c.profileId === null || r.profileId === c.profileId)))
                return reply.code(400).send({ error: 'Rappel invalide ou destinataire non autorisé.' });
        }
        ids.add(c.entityId);
        names.add(notesKey(c.name));
    } try {
        if (s.enabled) {
            const available = await client.discover();
            if (s.calendars.some(c => !available.some(a => a.entityId === c.entityId && a.available && (!c.writable || (a.features & 7) !== 0))))
                return reply.code(400).send({ error: 'Calendrier indisponible ou droits d’écriture absents.' });
        }
        const result = store.save({ ...s, calendars: s.calendars.map(c => ({ entityId: c.entityId, name: c.name.trim(), profileId: c.profileId, writable: c.writable, reminderMinutes: c.reminderMinutes ?? null, reminderRecipient: c.reminderRecipient ?? null })) });
        changed();
        return result;
    }
    catch {
        return reply.code(409).send({ error: 'Enregistrement impossible. Actualisez les réglages.' });
    } });
    app.get<{
        Querystring: {
            entityId: string;
            start: string;
            end: string;
        };
    }>('/api/admin/agenda/events', admin, async (r, reply) => { const { entityId, start, end } = r.query; if (!store.get().calendars.some(c => c.entityId === entityId) || typeof start !== 'string' || typeof end !== 'string')
        return reply.code(400).send({ error: 'Calendrier ou dates invalides.' }); try {
        return await client.read(entityId, start, end);
    }
    catch {
        return reply.code(502).send({ error: 'Planning inaccessible.' });
    } });
}
