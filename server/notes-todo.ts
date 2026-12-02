import type { DatabaseSync } from 'node:sqlite';
import type { AddonHttpClient } from '../shared/addons.js';
import type { NotesList, NotesItem, NotesTodoDiscovery } from '../shared/notes-lists.js';
import { notesKey } from './notes-lists-store.js';

type Config = { enabled: boolean; url?: string | null; token?: string | null };
const record = (v: unknown): Record<string, unknown> | null => v && typeof v === 'object' && !Array.isArray(v) ? v as Record<string, unknown> : null;
export const validTodoEntity = (v: unknown): v is string => typeof v === 'string' && v.length <= 255 && /^todo\.[a-z0-9_]+$/u.test(v);
const actions = ['get_items','add_item','update_item','remove_item'] as const;
type Action = typeof actions[number];
export const todoMigration = `CREATE TABLE IF NOT EXISTS notes_todo_bindings (
  list_id TEXT PRIMARY KEY REFERENCES notes_lists(id) ON DELETE CASCADE,
  entity_id TEXT NOT NULL UNIQUE
) STRICT;`;
export class NotesTodoBindings {
  constructor(private readonly db: DatabaseSync) {}
  get(listId:string): string | null {
    const row=this.db.prepare('SELECT entity_id FROM notes_todo_bindings WHERE list_id=?').get(listId);
    return row?String(row.entity_id):null;
  }
  bind(listId:string,entityId:string) {
    if(!validTodoEntity(entityId)) throw new Error('Entité todo invalide.');
    this.db.prepare('INSERT INTO notes_todo_bindings(list_id,entity_id) VALUES(?,?)').run(listId,entityId);
  }
  rebind(listId:string,expected:string,entityId:string) {
    if(!validTodoEntity(expected)||!validTodoEntity(entityId)||expected===entityId) throw new Error('Nouvelle entité todo invalide.');
    const result=this.db.prepare('UPDATE notes_todo_bindings SET entity_id=? WHERE list_id=? AND entity_id=?').run(entityId,listId,expected);
    if(Number(result.changes)!==1) throw new Error('Association modifiée entre-temps. Actualisez la page.');
  }
  used(entityId:string):boolean { return !!this.db.prepare('SELECT list_id FROM notes_todo_bindings WHERE entity_id=?').get(entityId); }
}
export function createNotesTodo(http:AddonHttpClient,getConfig:()=>Config,bindings:NotesTodoBindings) {
  function connection() {
    const c=getConfig();
    if(!c.enabled||!c.url||!c.token) throw new Error('Home Assistant non configuré ou désactivé.');
    return {url:c.url.replace(/\/+$/u,''),headers:{Authorization:'Bearer '+c.token,'Content-Type':'application/json'}};
  }
  async function discover():Promise<NotesTodoDiscovery> {
    const c=connection();
    async function read(path:string) {
      const r=await http.fetch({url:c.url+path,headers:c.headers,timeoutMs:8000,maxBytes:16*1024*1024});
      if(r.status!==200||r.truncated) throw new Error('Lecture Home Assistant impossible.');
      return r.json();
    }
    const [config,services,states]=await Promise.all([read('/api/config'),read('/api/services'),read('/api/states')]);
    if(!Array.isArray(services)||!Array.isArray(states)) throw new Error('Réponse Home Assistant invalide.');
    const domain=services.map(record).find(s=>s?.domain==='todo');
    const availableActions=actions.filter(a=>!!record(domain?.services)?.[a]);
    const entities:NotesTodoDiscovery['entities']=[];
    for(const raw of states){
      const s=record(raw); if(!s||!validTodoEntity(s.entity_id)) continue;
      const name=record(s.attributes)?.friendly_name;
      entities.push({id:s.entity_id,name:typeof name==='string'?name:s.entity_id,available:s.state!=='unavailable'});
    }
    const version=record(config)?.version;
    return {version:typeof version==='string'?version:null,actions:availableActions,entities:entities.sort((a,b)=>a.name.localeCompare(b.name,'fr'))};
  }
  async function call(entityId:string,action:Action,data:Record<string,unknown>) {
    if(!validTodoEntity(entityId)) throw new Error('Entité todo invalide.');
    const c=connection();
    const read=action==='get_items';
    const r=await http.fetch({url:c.url+'/api/services/todo/'+action+(read?'?return_response':''),method:'POST',headers:c.headers,body:JSON.stringify({...data,entity_id:entityId}),timeoutMs:8000,maxBytes:2*1024*1024});
    if(r.status<200||r.status>=300||r.truncated) throw new Error(read?'Lecture de la liste refusée.':'Modification non confirmée. Vérifiez la liste avant de recommencer.');
    return read?r.json():null;
  }
  async function read(entityId:string):Promise<NotesItem[]> {
    const raw=record(await call(entityId,'get_items',{status:['needs_action','completed']}));
    const items=record(record(raw?.service_response)?.[entityId])?.items;
    if(!Array.isArray(items)) throw new Error('Réponse de liste invalide.');
    const seen=new Set<string>();
    return items.map(rawItem=>{
      const i=record(rawItem);
      if(!i||typeof i.uid!=='string'||!i.uid||seen.has(i.uid)||typeof i.summary!=='string'||(i.status!=='needs_action'&&i.status!=='completed')) throw new Error('Article Home Assistant invalide.');
      seen.add(i.uid);
      // Les quantités sont dans le libellé, compatible avec Shopping List qui ne possède pas de champ quantité.
      const sep=i.summary.lastIndexOf(' — ');
      return {id:i.uid,text:sep<0?i.summary:i.summary.slice(0,sep),quantity:sep<0?'':i.summary.slice(sep+3),checked:i.status==='completed'};
    });
  }
  const summary=(item:Pick<NotesItem,'text'|'quantity'>)=>item.text+(item.quantity?' — '+item.quantity:'');
  function find(items:NotesItem[],text:string) {
    const matches=items.filter(i=>notesKey(i.text)===notesKey(text)||notesKey(summary(i))===notesKey(text));
    if(matches.length>1) throw new Error('Plusieurs articles correspondent. Précisez le nom complet ou utilisez Home Assistant.');
    return matches[0];
  }
  const linking=new Set<string>();
  let queue:Promise<unknown>=Promise.resolve();
  function serial<T>(fn:()=>Promise<T>):Promise<T> {
    const next=queue.then(fn,fn); queue=next.catch(()=>{}); return next;
  }
  async function hydrate(list:NotesList):Promise<NotesList> {
    const entityId=bindings.get(list.id);
    if(!entityId) return list;
    return {...list,items:await read(entityId),todoEntity:entityId};
  }
  async function mutate(list:NotesList,action:'add_item'|'remove_item'|'check_item'|'uncheck_item',text:string,quantity:string) {
    return serial(async()=>{
      const entity=bindings.get(list.id); if(!entity) throw new Error('Liste non associée.');
      const items=await read(entity); const existing=find(items,text);
      if(action==='add_item') {
        if(existing){
          const rename=summary({text:existing.text,quantity:quantity||existing.quantity});
          if(existing.checked||rename!==summary(existing)) await call(entity,'update_item',{item:existing.id,rename,status:'needs_action'});
        } else await call(entity,'add_item',{item:summary({text,quantity})});
      } else {
        if(!existing) throw new Error('Article introuvable.');
        if(action==='remove_item') await call(entity,'remove_item',{item:existing.id});
        else if(existing.checked!==(action==='check_item')) await call(entity,'update_item',{item:existing.id,status:action==='check_item'?'completed':'needs_action'});
      }
      const result=await read(entity);
      const final=existing?result.find(i=>i.id===existing.id):find(result,text);
      if(action==='remove_item'?!!final:!final||final.checked!==(action==='check_item')||(action==='add_item'&&!!quantity&&final.quantity!==quantity)) throw new Error('Modification non confirmée. Vérifiez la liste avant de recommencer.');
      return result;
    });
  }
  async function check(listId:string,uid:string,checked:boolean,expected?:string) {
    return serial(async()=>{
      const entity=bindings.get(listId); if(!entity) throw new Error('Liste non associée.');
      if(expected!==undefined&&expected!==entity) throw new Error('Association modifiée. Actualisez la liste.');
      const i=(await read(entity)).find(i=>i.id===uid); if(!i) throw new Error('Article introuvable.');
      if(i.checked!==checked) await call(entity,'update_item',{item:uid,status:checked?'completed':'needs_action'});
      const result=await read(entity);
      if(!result.some(i=>i.id===uid&&i.checked===checked)) throw new Error('Validation non confirmée.');
      return result;
    });
  }
  async function link(list:NotesList,entity:string,importExisting:boolean) {
    if(linking.has(list.id)) throw new Error('Association en cours.');
    linking.add(list.id);
    try { await serial(async()=>{
      if(bindings.get(list.id)||bindings.used(entity)) throw new Error('Liste déjà associée.');
      const d=await discover();
      if(actions.some(a=>!d.actions.includes(a))||!d.entities.some(e=>e.id===entity&&e.available)) throw new Error('Liste ou actions todo indisponibles.');
      if(list.items.length&&!importExisting) throw new Error('Confirmez le transfert des articles existants.');
      let remote=await read(entity);
      // Précontrôle : aucun écrasement des données déjà présentes dans Home Assistant.
      for(const local of list.items){
        const existing=find(remote,local.text);
        if(existing&&(summary(existing)!==summary(local)||existing.checked!==local.checked)) throw new Error('Conflit avec un article existant dans Home Assistant : '+local.text);
      }
      for(const local of list.items){
        if(find(remote,local.text)) continue;
        await call(entity,'add_item',{item:summary(local)});
        remote=await read(entity);
        const added=find(remote,local.text);
        if(!added||summary(added)!==summary(local)) throw new Error('Import non confirmé. Les données locales sont conservées.');
        if(local.checked&&!added.checked){
          await call(entity,'update_item',{item:added.id,status:'completed'});
          remote=await read(entity);
          if(!remote.some(i=>i.id===added.id&&i.checked)) throw new Error('Validation importée non confirmée.');
        }
      }
      bindings.bind(list.id,entity);
    }); } finally { linking.delete(list.id); }
  }
  async function rebind(listId:string,expected:string,entity:string) {
    if(!validTodoEntity(expected)||!validTodoEntity(entity)||expected===entity) throw new Error('Nouvelle entité todo invalide.');
    if(linking.has(listId)) throw new Error('Association en cours.');
    linking.add(listId);
    try { await serial(async()=>{
      if(bindings.get(listId)!==expected) throw new Error('Association modifiée entre-temps. Actualisez la page.');
      if(bindings.used(entity)) throw new Error('Cette entité est déjà associée à une autre liste.');
      const d=await discover();
      if(actions.some(a=>!d.actions.includes(a))||!d.entities.some(e=>e.id===entity&&e.available)) throw new Error('Liste ou actions todo indisponibles.');
      await read(entity);
      // Changement de référence uniquement : aucun transfert, aucune suppression HA.
      bindings.rebind(listId,expected,entity);
    }); } finally { linking.delete(listId); }
  }
  return {discover,read,hydrate,mutate,check,link,rebind,linking:(id:string)=>linking.has(id),entity:(id:string)=>bindings.get(id)};
}
export type NotesTodo=ReturnType<typeof createNotesTodo>;
