import { useCallback, useState, type ReactNode } from 'react';
import { ShoppingCart } from 'lucide-react';
import type { Profile } from '../../../shared/types';
import type { NotesSettings, NotesView } from '../../../shared/notes-lists';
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
  return <ModulePanel id="module-notes-lists" icon={ShoppingCart} title="Notes & Listes" subtitle="Notes vocales, listes de courses et envoi sur téléphone" hidden={hidden} action={action}>
    <ResourceState resource={resource} loadingLabel="Lecture des notes et listes…">{view=>{
      const settings=draft??view.settings;
      return <div className="space-y-4">
        <label className="flex items-center gap-2"><input type="checkbox" checked={settings.enabled} onChange={e=>setDraft({...settings,enabled:e.target.checked})}/> Activer les commandes vocales</label>
        <p>Notifications : configurez les services notify.mobile_app_* de Home Assistant. Associez un profil pour la commande « mon téléphone ». L’envoi par e-mail utilise le module E-mail.</p>
        {settings.recipients.map((r,i)=><div key={i} className="grid gap-2 sm:grid-cols-2">
          <Input aria-label="Alias du téléphone" placeholder="Alias du téléphone" value={r.name} onChange={e=>setDraft({...settings,recipients:settings.recipients.map((v,j)=>j===i?{...v,name:e.target.value}:v)})}/>
          <Input aria-label="Service Home Assistant" placeholder="notify.mobile_app_iphone" value={r.service} onChange={e=>setDraft({...settings,recipients:settings.recipients.map((v,j)=>j===i?{...v,service:e.target.value}:v)})}/>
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
