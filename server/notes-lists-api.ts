import type { FastifyInstance, FastifyRequest, FastifyReply } from 'fastify';
import type { NotesSettings } from '../shared/notes-lists.js';
import { notesKey, type NotesListsRepository } from './notes-lists-store.js';
import type { ProfileRepository } from './storage.js';
import { validNotifyEntity, type NotesNotifier } from './notes-notify.js';
import { validTodoEntity, type NotesTodo } from './notes-todo.js';

export function registerNotesLists(app:FastifyInstance,store:NotesListsRepository,profiles:ProfileRepository,requireAdmin:(request:FastifyRequest,reply:FastifyReply)=>Promise<void>,changed:()=>void,notifier:NotesNotifier,todo:NotesTodo) {
  const admin={preHandler:requireAdmin};
  async function view() {
    const local=store.view();
    const lists=await Promise.all(local.lists.map(async list=>{
      const entity=todo.entity(list.id);
      if(!entity) return list;
      try { return await todo.hydrate(list); }
      catch { return {...list,todoEntity:entity,todoError:'Liste Home Assistant inaccessible. Aucun affichage de données anciennes.',items:[]}; }
    }));
    return {...local,lists};
  }
  app.get('/api/admin/notes-lists',admin,view);
  app.get('/api/admin/notes-lists/todo',admin,async(_request,reply)=>{
    try { return await todo.discover(); }
    catch { return reply.code(502).send({error:'Impossible de récupérer les listes Home Assistant.'}); }
  });
  app.post<{Body:{listId:string;entityId:string;importExisting:boolean;shareConfirmed:boolean}}>('/api/admin/notes-lists/todo/link',admin,async(request,reply)=>{
    const b=request.body;
    if(!b||typeof b.listId!=='string'||!validTodoEntity(b.entityId)||typeof b.importExisting!=='boolean'||b.shareConfirmed!==true) return reply.code(400).send({error:'Association invalide ou non confirmée.'});
    const list=store.lists().find(l=>l.id===b.listId);
    if(!list) return reply.code(404).send({error:'Liste inconnue.'});
    try { await todo.link(list,b.entityId,b.importExisting); changed(); return await view(); }
    catch(error) { return reply.code(409).send({error:error instanceof Error?error.message:'Association impossible. Les données locales sont conservées.'}); }
  });
  app.post<{Body:{listId:string;expectedEntityId:string;entityId:string;confirmed:boolean}}>('/api/admin/notes-lists/todo/rebind',admin,async(request,reply)=>{
    const b=request.body;
    if(!b||typeof b.listId!=='string'||!validTodoEntity(b.expectedEntityId)||!validTodoEntity(b.entityId)||b.confirmed!==true) return reply.code(400).send({error:'Modification invalide ou non confirmée.'});
    if(!store.lists().some(l=>l.id===b.listId)) return reply.code(404).send({error:'Liste inconnue.'});
    try { await todo.rebind(b.listId,b.expectedEntityId,b.entityId); changed(); return await view(); }
    catch(error) { return reply.code(409).send({error:error instanceof Error?error.message:'Modification impossible.'}); }
  });
  app.put<{Params:{listId:string;id:string};Body:{checked:boolean;entityId:string}}>('/api/admin/notes-lists/todo/:listId/items/:id',admin,async(request,reply)=>{
    if(typeof request.body?.checked!=='boolean') return reply.code(400).send({error:'État invalide.'});
    if(!todo.entity(request.params.listId)) return reply.code(404).send({error:'Liste non associée.'});
    if(!validTodoEntity(request.body.entityId)||request.body.entityId!==todo.entity(request.params.listId)||todo.linking(request.params.listId)) return reply.code(409).send({error:'Association modifiée ou en cours. Actualisez la liste.'});
    try { await todo.check(request.params.listId,request.params.id,request.body.checked,request.body.entityId); return await view(); }
    catch { return reply.code(502).send({error:'Validation non confirmée. Actualisez la liste avant de recommencer.'}); }
  });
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
    store.saveSettings({enabled:s.enabled,recipients:s.recipients.map(r=>({name:r.name.trim(),service:r.service,profileId:r.profileId}))}); changed();return view();
  });
  app.put<{Params:{id:string};Body:{checked:boolean}}>('/api/admin/notes-lists/items/:id',admin,async(request,reply)=>{
    if(typeof request.body?.checked!=='boolean') return reply.code(400).send({error:'État invalide.'});
    const list=store.lists().find(l=>l.items.some(i=>i.id===request.params.id));
    if(list&&(todo.entity(list.id)||todo.linking(list.id))) return reply.code(409).send({error:'Liste associée à Home Assistant ou transfert en cours.'});
    if(!store.checkItem(request.params.id,request.body.checked)) return reply.code(404).send({error:'Article introuvable.'});return view();
  });
}
