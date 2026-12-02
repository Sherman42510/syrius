import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { NotesSettings } from '../shared/notes-lists.js';
import { notesKey, type NotesListsRepository } from './notes-lists-store.js';
import type { ProfileRepository } from './storage.js';
import { validNotifyEntity, type NotesNotifier } from './notes-notify.js';

export function registerNotesLists(app:FastifyInstance,store:NotesListsRepository,profiles:ProfileRepository,requireAdmin:(request:FastifyRequest,reply:FastifyReply)=>Promise<void>,changed:()=>void,notifier:NotesNotifier) {
  const admin={preHandler:requireAdmin};
  app.get('/api/admin/notes-lists',admin,async()=>store.view());
  app.get('/api/admin/notes-lists/notifications',admin,async(_request,reply)=>{
    try { return await notifier.discover(); }
    catch { return reply.code(502).send({error:'Impossible de récupérer les notifications Home Assistant. Vérifiez la connexion et les droits.'}); }
  });
  app.post<{Body:{entityId:string}}>('/api/admin/notes-lists/notifications/test',admin,async(request,reply)=>{
    const entityId=request.body?.entityId;
    if(!validNotifyEntity(entityId)) return reply.code(400).send({error:'Entité de notification invalide.'});
    let discovery;
    try { discovery=await notifier.discover(); }
    catch { return reply.code(502).send({error:'Impossible de vérifier les notifications Home Assistant.'}); }
    if(!discovery.available) return reply.code(409).send({error:'Action notify.send_message indisponible.'});
    if(!discovery.entities.some(e=>e.id===entityId&&e.available)) return reply.code(400).send({error:'Entité absente ou indisponible dans Home Assistant.'});
    const status=await notifier.send(entityId,'Test de notification','Test depuis Notes & Listes.');
    if(status==='unknown') return reply.code(504).send({error:'Envoi incertain. Vérifiez le téléphone avant de recommencer.'});
    if(status==='failed') return reply.code(502).send({error:'Notification refusée par Home Assistant.'});
    return {status};
  });
  app.put<{Body:NotesSettings}>('/api/admin/notes-lists/settings',admin,async(request,reply)=>{
    const s=request.body;
    if(!s||typeof s.enabled!=='boolean'||!Array.isArray(s.recipients)||s.recipients.length>10) return reply.code(400).send({error:'Réglages invalides.'});
    const names=new Set<string>(),services=new Set<string>();
    for(const r of s.recipients) {
      if(!r||typeof r.name!=='string'||!r.name.trim()||r.name.length>80||/[\u0000-\u001f\u007f]/u.test(r.name)) return reply.code(400).send({error:'Alias vide ou invalide.'});
      if(['moi','tous'].includes(notesKey(r.name))||names.has(notesKey(r.name))) return reply.code(400).send({error:'Alias réservé ou en double : '+r.name});
      if(!validNotifyEntity(r.service)) return reply.code(400).send({error:'Entité notify.* invalide pour '+r.name});
      if(services.has(r.service)) return reply.code(400).send({error:'Entité de notification en double : '+r.service});
      if(r.profileId!==null&&(typeof r.profileId!=='string'||!profiles.get(r.profileId))) return reply.code(400).send({error:'Profil invalide pour '+r.name});
      names.add(notesKey(r.name));services.add(r.service);
    }
    store.saveSettings({enabled:s.enabled,recipients:s.recipients.map(r=>({name:r.name.trim(),service:r.service,profileId:r.profileId}))}); changed();return store.view();
  });
  app.put<{Params:{id:string};Body:{checked:boolean}}>('/api/admin/notes-lists/items/:id',admin,async(request,reply)=>{
    if(typeof request.body?.checked!=='boolean') return reply.code(400).send({error:'État invalide.'});
    if(!store.checkItem(request.params.id,request.body.checked)) return reply.code(404).send({error:'Article introuvable.'});return store.view();
  });
}
