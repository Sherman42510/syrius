import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { ShoppingCart } from 'lucide-react';
import type { Profile } from '../../../shared/types';
import type { NotesSettings, NotesView, NotesNotifyDiscovery } from '../../../shared/notes-lists';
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
        <h4>Listes enregistrées</h4>
        {view.lists.length===0&&<p>Aucune liste.</p>}
        {view.lists.map(l=><div key={l.id} className="space-y-1 border rounded p-3"><strong>{l.name} · {profiles.find(p=>p.id===l.profileId)?.name??(l.profileId?'Profil':'Foyer')}</strong>{l.items.map(i=><label key={i.id} className="flex gap-2 items-center"><input type="checkbox" checked={i.checked} onChange={e=>{const checked=e.target.checked;void run('Article actualisé.',async()=>{await request<NotesView>('/api/admin/notes-lists/items/'+encodeURIComponent(i.id),{method:'PUT',body:JSON.stringify({checked})});await resource.reload();});}}/><span className={i.checked?'line-through':''}>{i.text}{i.quantity?' — '+i.quantity:''}</span></label>)}</div>)}
        <h4>Notes enregistrées</h4>{view.notes.length===0&&<p>Aucune note.</p>}{view.notes.map(n=><div key={n.id} className="border rounded p-3"><strong>{n.name} · {profiles.find(p=>p.id===n.profileId)?.name??(n.profileId?'Profil':'Foyer')}</strong><p className="whitespace-pre-wrap">{n.text}</p></div>)}
      </div>;
    }}</ResourceState>
  </ModulePanel>;
}
