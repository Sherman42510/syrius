import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { createNotesTodo, NotesTodoBindings, todoMigration } from '../server/notes-todo.js';
import { NotesListsRepository, notesListsMigration } from '../server/notes-lists-store.js';
import { NotesListsTools } from '../server/notes-lists-tools.js';
import { toolResult, type AddonHttpClient, type AddonHttpRequest } from '../shared/addons.js';

type Item={uid:string;summary:string;status:'needs_action'|'completed'};
function fixture(t:TestContext){
  const db=new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE profiles(id TEXT PRIMARY KEY); INSERT INTO profiles VALUES('a'),('b');"+notesListsMigration+todoMigration);
  t.after(()=>db.close());
  const store=new NotesListsRepository(db), bindings=new NotesTodoBindings(db);
  store.saveSettings({enabled:true,recipients:[{name:'Alice',service:'notify.alice',profileId:'a'}]});
  const items:Item[]=[]; const houseItems:Item[]=[]; const requests:AddonHttpRequest[]=[]; const sent:string[]=[];
  let counter=0,offline=false;
  const http:AddonHttpClient={async fetch(r){
    requests.push(r); if(offline) throw new Error('offline');
    const u=new URL(r.url); let data:unknown=[];
    if(u.pathname==='/api/config') data={version:'2026.11.3'};
    else if(u.pathname==='/api/services') data=[{domain:'todo',services:{get_items:{},add_item:{},update_item:{},remove_item:{}}}];
    else if(u.pathname==='/api/states') data=[{entity_id:'todo.shopping_list',state:'0',attributes:{friendly_name:'Courses'}},{entity_id:'todo.maison',state:'0',attributes:{friendly_name:'Maison'}},{entity_id:'light.room'}];
    else {
      const body=JSON.parse(String(r.body));
      assert.ok(['todo.shopping_list','todo.maison'].includes(body.entity_id));
      const target=body.entity_id==='todo.maison'?houseItems:items;
      if(u.pathname.endsWith('/get_items')) {assert.equal(u.search,'?return_response');assert.deepEqual(body.status,['needs_action','completed']);data={changed_states:[],service_response:{[body.entity_id]:{items:target.map(i=>({...i}))}}};}
      else if(u.pathname.endsWith('/add_item')) target.push({uid:String(++counter),summary:body.item,status:'needs_action'});
      else {
        const i=target.findIndex(i=>i.uid===body.item);assert.notEqual(i,-1);
        if(u.pathname.endsWith('/remove_item')) target.splice(i,1);
        else if(u.pathname.endsWith('/update_item')) {if(body.rename!==undefined)target[i]!.summary=body.rename;if(body.status!==undefined)target[i]!.status=body.status;}
        else throw new Error('unexpected action');
      }
    }
    return {status:200,headers:{},text:()=>JSON.stringify(data),json:()=>data,bytes:()=>new TextEncoder().encode(JSON.stringify(data)),truncated:false,url:r.url};
  }};
  const todo=createNotesTodo(http,()=>({enabled:true,url:'http://ha.local:8123',token:'test'}),bindings);
  const tools=new NotesListsTools(store,async(_r,_title,message)=>{sent.push(message);return 'succeeded';},async()=>toolResult('succeeded','Email'),Date.now,todo);
  const alice={profileId:'a',profileName:'Alice',interactionId:'i',callId:'c'};
  const run=(action:string,extra:Record<string,unknown>={},input=alice)=>tools.run(input,'notes_listes__manage',{action,owner:'foyer',name:null,text:null,quantity:null,...extra});
  return {store,todo,bindings,items,houseItems,requests,tools,run,alice,sent,setOffline:()=>{offline=true;}};
}
test('découverte et import explicite des articles sans effacer la copie locale',async t=>{
  const f=fixture(t);const list=f.store.createList(null,'Courses');
  f.store.addItem(list.id,'Lait','2 L');f.store.addItem(list.id,'Pain','');
  f.store.checkItem(f.store.lists()[0]!.items[1]!.id,true);
  const d=await f.todo.discover();assert.equal(d.version,'2026.11.3');assert.equal(d.actions.length,4);assert.equal(d.entities.length,2);
  await assert.rejects(f.todo.link(f.store.lists()[0]!,'todo.shopping_list',false));
  await f.todo.link(f.store.lists()[0]!,'todo.shopping_list',true);
  assert.equal(f.bindings.get(list.id),'todo.shopping_list');assert.equal(f.store.lists()[0]!.items.length,2);
  assert.deepEqual(f.items.map(i=>[i.summary,i.status]),[['Lait — 2 L','needs_action'],['Pain','completed']]);
  await assert.rejects(f.todo.link(f.store.createList(null,'Autre'),'todo.shopping_list',true));
});
test('lecture en direct, validation, dévalidation, modification, notification et suppression par UID',async t=>{
  const f=fixture(t);const list=f.store.createList(null,'Courses');await f.todo.link(list,'todo.shopping_list',true);
  assert.equal((await f.run('add_item',{text:'Lait',quantity:'2 L'})).tool.status,'succeeded');
  await f.run('add_item',{text:'lait',quantity:'3 L'});assert.equal(f.items.length,1);assert.equal(f.items[0]!.summary,'Lait — 3 L');
  f.items[0]!.status='completed'; // validation depuis un autre client Home Assistant
  assert.deepEqual((await f.run('read_list')).tool.result?.items,[]);
  assert.deepEqual((await f.run('read_completed')).tool.result?.items,[{text:'Lait',quantity:'3 L'}]);
  assert.equal((await f.run('uncheck_item',{text:'Lait'})).tool.status,'succeeded');
  assert.equal(f.items[0]!.status,'needs_action');
  await f.tools.run(f.alice,'notes_listes__send',{kind:'list',owner:'foyer',name:'Courses',recipient:'moi',channel:'push'});
  assert.deepEqual(f.sent,['Lait — 3 L']);
  await f.todo.check(list.id,f.items[0]!.uid,true);assert.equal(f.items[0]!.status,'completed');
  assert.equal((await f.run('remove_item',{text:'Lait'})).tool.status,'succeeded');
  assert.equal(f.items.length,0);assert.equal(f.store.lists()[0]!.items.length,0);
});
test('panne HA : aucune lecture ancienne ni écriture de repli dans SQLite',async t=>{
  const f=fixture(t);const list=f.store.createList(null,'Courses');f.store.addItem(list.id,'Ancien','');
  await f.todo.link(f.store.lists()[0]!,'todo.shopping_list',true);f.setOffline();
  assert.equal((await f.run('read_list')).tool.status,'failed');
  assert.notEqual((await f.run('add_item',{text:'Nouveau'})).tool.status,'succeeded');
  assert.equal(f.store.lists()[0]!.items.length,1);
});
test('profil privé et conflit d’import : aucune mutation inattendue',async t=>{
  const f=fixture(t);const list=f.store.createList('a','Perso');f.store.addItem(list.id,'Lait','2 L');
  f.items.push({uid:'remote',summary:'Lait — 3 L',status:'needs_action'});
  await assert.rejects(f.todo.link(f.store.lists()[0]!,'todo.shopping_list',true),/Conflit/);
  assert.equal(f.bindings.get(list.id),null);assert.equal(f.items[0]!.summary,'Lait — 3 L');
  f.items.length=0;await f.todo.link(f.store.lists()[0]!,'todo.shopping_list',true);
  const before=f.requests.length;
  assert.equal((await f.run('read_list',{owner:'moi',name:'Perso'},{...f.alice,profileId:'b'})).tool.status,'failed');
  assert.equal(f.requests.length,before);
});

test('réassociation sans transfert ni perte des articles et protection contre une page obsolète',async t=>{
  const f=fixture(t);const list=f.store.createList(null,'Courses');
  await f.todo.link(list,'todo.shopping_list',true);
  f.items.push({uid:'same',summary:'Ancien',status:'completed'});
  f.houseItems.push({uid:'same',summary:'Maison',status:'needs_action'});
  const before=f.requests.length;
  await f.todo.rebind(list.id,'todo.shopping_list','todo.maison');
  assert.equal(f.bindings.get(list.id),'todo.maison');
  assert.equal(f.items[0]!.summary,'Ancien');assert.equal(f.houseItems[0]!.summary,'Maison');
  assert.ok(f.requests.slice(before).every(r=>!r.url.includes('/api/services/todo/')||r.url.includes('/get_items')));
  assert.deepEqual((await f.run('read_list')).tool.result?.items,[{text:'Maison',quantity:''}]);
  await assert.rejects(f.todo.check(list.id,'same',true,'todo.shopping_list'),/modifiée/);
  assert.equal(f.houseItems[0]!.status,'needs_action');
  assert.equal((await f.run('check_item',{text:'Maison'})).tool.status,'succeeded');
  assert.equal(f.houseItems[0]!.status,'completed');
  await assert.rejects(f.todo.rebind(list.id,'todo.shopping_list','todo.maison'));
  const other=f.store.createList('a','Autre');await f.todo.link(other,'todo.shopping_list',true);
  await assert.rejects(f.todo.rebind(list.id,'todo.maison','todo.shopping_list'),/déjà associée/);
  assert.equal(f.bindings.get(other.id),'todo.shopping_list');
  assert.equal(f.bindings.get(list.id),'todo.maison');
});
test('réassociation indisponible : conservation de la référence initiale',async t=>{
  const f=fixture(t);const list=f.store.createList(null,'Courses');
  await f.todo.link(list,'todo.shopping_list',true);f.setOffline();
  await assert.rejects(f.todo.rebind(list.id,'todo.shopping_list','todo.maison'));
  assert.equal(f.bindings.get(list.id),'todo.shopping_list');
  assert.equal(f.todo.linking(list.id),false);
});
