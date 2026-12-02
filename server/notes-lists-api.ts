import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { NotesSettings } from '../shared/notes-lists.js';
import { notesKey, type NotesListsRepository } from './notes-lists-store.js';
import type { ProfileRepository } from './storage.js';

export function registerNotesLists(app:FastifyInstance,store:NotesListsRepository,profiles:ProfileRepository,requireAdmin:(request:FastifyRequest,reply:FastifyReply)=>Promise<void>,changed:()=>void) {
  const admin={preHandler:requireAdmin};
  app.get('/api/admin/notes-lists',admin,async()=>store.view());
  app.put<{Body:NotesSettings}>('/api/admin/notes-lists/settings',admin,async(request,reply)=>{
    const s=request.body;
    if(!s||typeof s.enabled!=='boolean'||!Array.isArray(s.recipients)||s.recipients.length>10) return reply.code(400).send({error:'Réglages invalides.'});
    const names=new Set<string>(),services=new Set<string>();
    for(const r of s.recipients) {
      if(!r||typeof r.name!=='string'||!r.name.trim()||r.name.length>80||/[\u0000-\u001f\u007f]/u.test(r.name)||['moi','tous'].includes(notesKey(r.name))||names.has(notesKey(r.name))||typeof r.service!=='string'||!/^notify\.mobile_app_[a-z0-9_]{1,120}$/u.test(r.service)||services.has(r.service)||(r.profileId!==null&&(typeof r.profileId!=='string'||!profiles.get(r.profileId)))) return reply.code(400).send({error:'Alias, service mobile_app ou profil invalide ou en double.'});
      names.add(notesKey(r.name));services.add(r.service);
    }
    store.saveSettings({enabled:s.enabled,recipients:s.recipients.map(r=>({name:r.name.trim(),service:r.service,profileId:r.profileId}))}); changed();return store.view();
  });
  app.put<{Params:{id:string};Body:{checked:boolean}}>('/api/admin/notes-lists/items/:id',admin,async(request,reply)=>{
    if(typeof request.body?.checked!=='boolean') return reply.code(400).send({error:'État invalide.'});
    if(!store.checkItem(request.params.id,request.body.checked)) return reply.code(404).send({error:'Article introuvable.'});return store.view();
  });
}
