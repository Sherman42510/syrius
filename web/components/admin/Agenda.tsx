import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { CalendarDays } from 'lucide-react';
import type { AgendaCalendar, AgendaEvent, AgendaSettings } from '../../../shared/agenda';
import type { NotesRecipient } from '../../../shared/notes-lists';
import type { Profile } from '../../../shared/types';
import { request } from '../../api';
import { ModulePanel, ResourceState } from './shared';
import { useAdminResource } from './useAdminResource';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import type { RunAction } from './types';
const localDate=()=>new Intl.DateTimeFormat('sv-SE',{year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
const plusDays=(date:string,n:number)=>new Date(Date.parse(date)+n*86400000).toISOString().slice(0,10);
export function Agenda({profiles,run,hidden,action}:{profiles:readonly Profile[];run:RunAction;hidden?:boolean;action?:ReactNode}){
 const load=useCallback(()=>request<AgendaSettings>('/api/admin/agenda'),[]);const resource=useAdminResource(load);
 const [recipients,setRecipients]=useState<NotesRecipient[]>([]);
 const [draft,setDraft]=useState<AgendaSettings|null>(null),[catalog,setCatalog]=useState<AgendaCalendar[]>([]),[target,setTarget]=useState(''),[events,setEvents]=useState<AgendaEvent[]|null>(null),[start,setStart]=useState(localDate),[end,setEnd]=useState(()=>plusDays(localDate(),7)),[saving,setSaving]=useState(false);
 useEffect(()=>{if(!hidden){void request<AgendaCalendar[]>('/api/admin/agenda/calendars').then(setCatalog).catch(()=>{});void request<NotesRecipient[]>('/api/admin/agenda/recipients').then(setRecipients).catch(()=>{});}},[hidden]);
 return <ModulePanel id="module-agenda" icon={CalendarDays} title="Agenda & Planning" subtitle="Rendez-vous Home Assistant et calendriers par profil" hidden={hidden} action={action}>
 <ResourceState resource={resource} loadingLabel="Lecture des réglages Agenda…">{stored=>{const s=draft??stored;return <div className="space-y-4">
 <label className="flex gap-2 items-center"><input type="checkbox" checked={s.enabled} onChange={e=>setDraft({...s,enabled:e.target.checked})}/> Activer l’agenda vocal</label>
 <p>Les événements restent dans Home Assistant. Ne partagez pas un calendrier privé avec le foyer. Les droits Home Assistant restent indépendants.</p>
 <Button variant="outline" onClick={()=>void run('Calendriers actualisés.',async()=>{setCatalog(await request<AgendaCalendar[]>('/api/admin/agenda/calendars'));})}>Détecter les calendriers</Button>
 {s.calendars.map((c,i)=><div className="space-y-2 border rounded p-3" key={i}>
 <label>Calendrier Home Assistant<select className="w-full border rounded p-2" value={c.entityId} onChange={e=>setDraft({...s,calendars:s.calendars.map((a,j)=>j===i?{...a,entityId:e.target.value,writable:false,reminderRecipient:null,reminderMinutes:null}:a)})}><option value={c.entityId}>{c.entityId}</option>{catalog.filter(x=>x.entityId!==c.entityId&&!s.calendars.some(a=>a.entityId===x.entityId)).map(x=><option key={x.entityId} value={x.entityId} disabled={!x.available}>{x.name} ({x.entityId})</option>)}</select></label>
 <label>Nom vocal<Input value={c.name} maxLength={80} onChange={e=>setDraft({...s,calendars:s.calendars.map((a,j)=>j===i?{...a,name:e.target.value}:a)})}/></label>
 <label>Propriétaire<select className="w-full border rounded p-2" value={c.profileId??''} onChange={e=>setDraft({...s,calendars:s.calendars.map((a,j)=>j===i?{...a,profileId:e.target.value||null,reminderRecipient:null,reminderMinutes:null}:a)})}><option value="">Foyer</option>{profiles.map(p=><option key={p.id} value={p.id}>{p.name}</option>)}</select></label>
 <label className="flex gap-2"><input type="checkbox" checked={c.writable} onChange={e=>setDraft({...s,calendars:s.calendars.map((a,j)=>j===i?{...a,writable:e.target.checked}:a)})}/> Autoriser les modifications vocales</label>
 <label>Rappel automatique (téléphone)<select className="w-full border rounded p-2" value={c.reminderRecipient??''} onChange={e=>setDraft({...s,calendars:s.calendars.map((a,j)=>j===i?{...a,reminderRecipient:e.target.value||null,reminderMinutes:e.target.value?(a.reminderMinutes??60):null}:a)})}><option value="">Désactivé</option>{recipients.filter(r=>c.profileId===null||r.profileId===c.profileId).map(r=><option key={r.service} value={r.service}>{r.name}</option>)}</select></label>
 {c.reminderRecipient&&<label>Prévenir avant le rendez-vous (minutes)<Input type="number" min={5} max={1440} value={c.reminderMinutes??60} onChange={e=>setDraft({...s,calendars:s.calendars.map((a,j)=>j===i?{...a,reminderMinutes:Number(e.target.value)}:a)})}/></label>}
 <Button variant="outline" onClick={()=>setDraft({...s,calendars:s.calendars.filter((_,j)=>i!==j)})}>Retirer l’association</Button></div>)}
 <Button variant="outline" disabled={!catalog.some(x=>x.available&&!s.calendars.some(c=>c.entityId===x.entityId))} onClick={()=>{const x=catalog.find(x=>x.available&&!s.calendars.some(c=>c.entityId===x.entityId));if(x)setDraft({...s,calendars:[...s.calendars,{entityId:x.entityId,name:x.name,profileId:null,writable:false}]});}}>Ajouter une association</Button>
 <Button disabled={!draft||saving} onClick={()=>{setSaving(true);void run('Agenda enregistré.',async()=>{await request('/api/admin/agenda',{method:'PUT',body:JSON.stringify(s)});await resource.reload();setDraft(null);setEvents(null);}).finally(()=>setSaving(false));}}>Enregistrer</Button>
 <h3 className="font-semibold">Consulter le planning (administrateur)</h3><select className="w-full border rounded p-2" value={target} onChange={e=>{setTarget(e.target.value);setEvents(null);}}><option value="">Choisir un calendrier</option>{stored.calendars.map(c=><option key={c.entityId} value={c.entityId}>{c.name}</option>)}</select>
 <div className="flex gap-2"><Button variant="outline" onClick={()=>{setStart(localDate());setEnd(plusDays(localDate(),1));setEvents(null);}}>Jour</Button><Button variant="outline" onClick={()=>{setStart(localDate());setEnd(plusDays(localDate(),7));setEvents(null);}}>7 jours</Button><Button variant="outline" onClick={()=>{setStart(localDate());setEnd(plusDays(localDate(),30));setEvents(null);}}>30 jours</Button></div>
 <label>Début<Input type="date" value={start} onChange={e=>{setStart(e.target.value);setEvents(null);}}/></label><label>Fin (exclusive)<Input type="date" value={end} onChange={e=>{setEnd(e.target.value);setEvents(null);}}/></label>
 <Button disabled={!target||!start||!end||start>=end} onClick={()=>{setEvents(null);void run('Planning actualisé.',async()=>{setEvents(await request<AgendaEvent[]>('/api/admin/agenda/events?'+new URLSearchParams({entityId:target,start,end})));});}}>Afficher les rendez-vous</Button>
 {events&&<div>{events.length===0?'Aucun rendez-vous':events.map((e,i)=><div className="border rounded p-2" key={i}><strong>{e.summary}</strong><p>{e.start} → {e.end}</p>{e.location&&<p>{e.location}</p>}</div>)}</div>}
 </div>;}}</ResourceState></ModulePanel>;
}
