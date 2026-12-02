import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ShoppingCart } from 'lucide-react';
import type { Profile } from '../../../shared/types';
import type { NotesSettings, NotesView, NotesNotifyDiscovery, NotesTodoDiscovery } from '../../../shared/notes-lists';
import { request } from '../../api';
import { ModulePanel, ResourceState } from './shared';
import { useAdminResource } from './useAdminResource';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import type { RunAction } from './types';

export function NotesLists({profiles,run,hidden,action}:{profiles:readonly Profile[];run:RunAction;hidden?:boolean;action?:ReactNode}) {
  const load=useCallback(()=>request<NotesView>('/api/admin/notes-lists'),[]);
  const resource=useAdminResource(load);
  const [draft,setDraft]=useState<NotesSettings|null>(null);
  const [todo,setTodo]=useState<NotesTodoDiscovery|null>(null);
  const [todoError,setTodoError]=useState('');
  const [loadingTodo,setLoadingTodo]=useState(false);
  const [listId,setListId]=useState('');
  const [todoId,setTodoId]=useState('');
  const [confirmed,setConfirmed]=useState(false);
  const [linking,setLinking]=useState(false);
  const refreshTodo=useCallback(async()=>{
    setLoadingTodo(true);setTodoError('');setTodo(null);
    try {setTodo(await request<NotesTodoDiscovery>('/api/admin/notes-lists/todo'));}
    catch {setTodoError('Découverte des listes Home Assistant impossible.');}
    finally {setLoadingTodo(false);}
  },[]);
  useEffect(()=>{if(!hidden) void refreshTodo();},[hidden,refreshTodo]);
  const [notifications,setNotifications]=useState<NotesNotifyDiscovery|null>(null);
  const [notifyError,setNotifyError]=useState('');
  const [loadingNotify,setLoadingNotify]=useState(false);
  const [testing,setTesting]=useState<string|null>(null);
  const refreshNotifications=useCallback(async()=>{
    setLoadingNotify(true); setNotifyError(''); setNotifications(null);
    try { setNotifications(await request<NotesNotifyDiscovery>('/api/admin/notes-lists/notifications')); }
    catch { setNotifyError('Découverte des notifications impossible. Vérifiez la connexion Home Assistant.'); }
    finally { setLoadingNotify(false); }
  },[]);
  useEffect(()=>{ if(!hidden) void refreshNotifications(); },[hidden,refreshNotifications]);
  return <ModulePanel id="module-notes-lists" icon={ShoppingCart} title="Notes & Listes" subtitle="Notes vocales, listes de courses et envoi sur téléphone" hidden={hidden} action={action}>
    <ResourceState resource={resource} loadingLabel="Lecture des notes et listes…">{view=>{
      const settings=draft??view.settings;
      return <div className="space-y-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={settings.enabled} onChange={e=>setDraft({...settings,enabled:e.target.checked})}/> Activer les commandes vocales</label>
        <p>Notifications : sélectionnez une entité de Home Assistant. Associez un profil pour « mon téléphone ». L’envoi utilise notify.send_message.</p>
        <div className="space-y-2">
          <Button variant="outline" disabled={loadingNotify} onClick={()=>void refreshNotifications()}>{loadingNotify?'Recherche…':'Actualiser les notifications Home Assistant'}</Button>
          {notifyError&&<p role="alert">{notifyError}</p>}
          {notifications&&<p>Home Assistant {notifications.version??'—'} · {notifications.available?'notify.send_message disponible':'notify.send_message indisponible'} · {notifications.entities.length} entité(s)</p>}
          {notifications?.available&&notifications.entities.length===0&&<p>Aucune entité de notification détectée.</p>}
        </div>
        {settings.recipients.map((r,i)=><div key={i} className="grid gap-2 sm:grid-cols-2">
          <Input aria-label="Alias du téléphone" placeholder="Alias du téléphone" value={r.name} onChange={e=>setDraft({...settings,recipients:settings.recipients.map((v,j)=>j===i?{...v,name:e.target.value}:v)})}/>
          <select aria-label="Entité de notification" value={r.service} disabled={!notifications?.available||loadingNotify} onChange={e=>setDraft({...settings,recipients:settings.recipients.map((v,j)=>j===i?{...v,service:e.target.value}:v)})}>
            <option value="">Sélectionner une entité</option>
            {r.service&&!notifications?.entities.some(e=>e.id===r.service)&&<option value={r.service}>{r.service} (non détectée)</option>}
            {notifications?.entities.map(e=><option key={e.id} value={e.id} disabled={!e.available}>{e.name} — {e.id}{e.available?'':' (indisponible)'}</option>)}
          </select>
          <Button variant="outline" disabled={testing!==null||!notifications?.available||!notifications?.entities.some(e=>e.id===r.service&&e.available)} onClick={()=>{setTesting(r.service);void run('Notification acceptée par Home Assistant.',async()=>{await request('/api/admin/notes-lists/notifications/test',{method:'POST',body:JSON.stringify({entityId:r.service})});}).finally(()=>setTesting(null));}}>Tester la notification</Button>
          <select aria-label="Profil associé" value={r.profileId??''} onChange={e=>setDraft({...settings,recipients:settings.recipients.map((v,j)=>j===i?{...v,profileId:e.target.value||null}:v)})}><option value="">Aucun profil</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select>
          <Button variant="outline" onClick={()=>setDraft({...settings,recipients:settings.recipients.filter((_,j)=>i!==j)})}>Retirer</Button>
        </div>)}
        <div className="flex flex-wrap gap-2"><Button variant="outline" disabled={settings.recipients.length>=10} onClick={()=>setDraft({...settings,recipients:[...settings.recipients,{name:'',service:'',profileId:null}]})}>Ajouter un téléphone</Button>
          <Button disabled={!draft} onClick={()=>void run('Réglages enregistrés.',async()=>{await request<NotesView>('/api/admin/notes-lists/settings',{method:'PUT',body:JSON.stringify(settings)});await resource.reload();setDraft(null);})}>Enregistrer</Button>
          <Button variant="outline" onClick={()=>void resource.reload()}>Actualiser les données</Button></div>
        <h4>Listes Home Assistant</h4>
        <p>Associez une liste Cornelius existante à une entité todo. Les articles sont ensuite gérés uniquement dans Home Assistant. Pour une nouvelle liste, créez-la d'abord dans Home Assistant et créez une liste vide du même usage dans Cornelius.</p>
        <Button variant="outline" disabled={loadingTodo} onClick={()=>void refreshTodo()}>{loadingTodo?'Recherche…':'Actualiser les listes Home Assistant'}</Button>
        {todoError&&<p role="alert">{todoError}</p>}
        {todo&&<p>Home Assistant {todo.version??'—'} · {todo.actions.length}/4 actions todo · {todo.entities.length} liste(s)</p>}
        <div className="space-y-2 border rounded p-3">
          <select aria-label="Liste Cornelius à associer" value={listId} onChange={e=>{setListId(e.target.value);setTodoId('');setConfirmed(false);}}>
            <option value="">Sélectionner une liste Cornelius</option>
            {view.lists.map(l=><option key={l.id} value={l.id}>{l.name} — {profiles.find(p=>p.id===l.profileId)?.name??(l.profileId?'Profil':'Foyer')}{l.todoEntity?' — '+l.todoEntity:''}</option>)}
          </select>
          <select aria-label="Liste Home Assistant" value={todoId} onChange={e=>{setTodoId(e.target.value);setConfirmed(false);}}>
            <option value="">Sélectionner une entité todo</option>
            {todo?.entities.filter(e=>!view.lists.some(l=>l.todoEntity===e.id)).map(e=><option key={e.id} value={e.id} disabled={!e.available}>{e.name} — {e.id}</option>)}
          </select>
          {view.lists.find(l=>l.id===listId)?.todoEntity&&<p>Association actuelle : {view.lists.find(l=>l.id===listId)?.todoEntity}. Les articles restent dans leur liste Home Assistant d'origine. Aucun transfert automatique.</p>}
          <label className="flex gap-2 items-center"><input type="checkbox" checked={confirmed} onChange={e=>setConfirmed(e.target.checked)}/> {view.lists.find(l=>l.id===listId)?.todoEntity?"Je confirme le changement sans transfert des articles et l'accès selon les droits Home Assistant.":"Je confirme le transfert des articles et l'accès selon les droits de Home Assistant, y compris pour une liste personnelle."}</label>
          <Button disabled={linking||!confirmed||!listId||!todoId||todo?.actions.length!==4||!view.lists.some(l=>l.id===listId)||!todo.entities.some(e=>e.id===todoId&&e.available)||view.lists.some(l=>l.todoEntity===todoId)} onClick={()=>{const expectedEntityId=view.lists.find(l=>l.id===listId)?.todoEntity;setLinking(true);void run(expectedEntityId?'Association modifiée.':'Liste associée à Home Assistant.',async()=>{await request(expectedEntityId?'/api/admin/notes-lists/todo/rebind':'/api/admin/notes-lists/todo/link',{method:'POST',body:JSON.stringify(expectedEntityId?{listId,expectedEntityId,entityId:todoId,confirmed:true}:{listId,entityId:todoId,importExisting:true,shareConfirmed:true})});await resource.reload();setListId('');setTodoId('');setConfirmed(false);}).finally(()=>setLinking(false));}}>{view.lists.find(l=>l.id===listId)?.todoEntity?'Modifier l’association':'Associer et transférer'}</Button>
        </div>
        <h4>Listes enregistrées</h4>
        {view.lists.length===0&&<p>Aucune liste.</p>}
        {view.lists.map(l=><div key={l.id} className="space-y-1 border rounded p-3"><strong>{l.name} · {profiles.find(p=>p.id===l.profileId)?.name??(l.profileId?'Profil':'Foyer')}</strong>{l.todoEntity&&<p>Home Assistant : {l.todoEntity}</p>}{l.todoError&&<p role="alert">{l.todoError}</p>}{l.items.map(i=><label key={i.id} className="flex gap-2 items-center"><input type="checkbox" checked={i.checked} onChange={e=>{const checked=e.target.checked;void run('Article actualisé.',async()=>{await request<NotesView>((l.todoEntity?'/api/admin/notes-lists/todo/'+encodeURIComponent(l.id)+'/items/':'/api/admin/notes-lists/items/')+encodeURIComponent(i.id),{method:'PUT',body:JSON.stringify({checked,...(l.todoEntity?{entityId:l.todoEntity}:{})})});await resource.reload();});}}/><span className={i.checked?'line-through':''}>{i.text}{i.quantity?' — '+i.quantity:''}</span></label>)}</div>)}
        <h4>Notes enregistrées</h4>{view.notes.length===0&&<p>Aucune note.</p>}{view.notes.map(n=><div key={n.id} className="border rounded p-3"><strong>{n.name} · {profiles.find(p=>p.id===n.profileId)?.name??(n.profileId?'Profil':'Foyer')}</strong><p className="whitespace-pre-wrap">{n.text}</p></div>)}
      </div>;
    }}</ResourceState>
  </ModulePanel>;
}
