import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { notesListsMigration, NotesListsRepository } from '../server/notes-lists-store.js';
import { NotesListsTools } from '../server/notes-lists-tools.js';
import { toolResult } from '../shared/addons.js';

const alice: import('../server/notes-lists-tools.js').NotesRunInput={profileId:'a',profileName:'Alice',interactionId:'i',callId:'c'};
const bob={...alice,profileId:'b',profileName:'Bob'};
const anonymous={...alice,profileId:null,profileName:null};
function fixture(t:TestContext) {
  const db=new DatabaseSync(':memory:');
  db.exec("PRAGMA foreign_keys=ON; CREATE TABLE profiles(id TEXT PRIMARY KEY); INSERT INTO profiles VALUES('a'),('b');"+notesListsMigration);
  t.after(()=>db.close());
  const store=new NotesListsRepository(db);
  const sent:{service:string;message:string}[]=[];
  const tools=new NotesListsTools(store,async(r,_title,message)=>{sent.push({service:r.service,message});return 'succeeded';},async()=>toolResult('succeeded','Email accepté.'));
  const enable=()=>store.saveSettings({enabled:true,recipients:[{name:'Alice',service:'notify.mobile_app_alice',profileId:'a'},{name:'Bob',service:'notify.mobile_app_bob',profileId:'b'}]});
  const run=(action:string,extra:Record<string,unknown>={},input=alice)=>tools.run(input,'notes_listes__manage',{action,owner:'foyer',name:null,text:null,quantity:null,...extra});
  return {db,store,tools,run,enable,sent};
}

test('disabled by default, list creation and accent-insensitive duplicate, check and re-add',async t=>{
  const f=fixture(t);
  assert.equal(f.tools.tools('a').length,0);
  assert.equal((await f.run('add_item',{text:'Lait'})).tool.status,'failed');
  f.enable();
  assert.equal(f.tools.tools('a').length,2);
  assert.equal(f.tools.tools(null).length,1);
  await f.run('add_item',{text:'Pâté',quantity:'2'});
  await f.run('add_item',{text:'pate',quantity:'3'});
  assert.equal(f.store.lists()[0]!.items.length,1);
  assert.equal(f.store.lists()[0]!.items[0]!.quantity,'3');
  await f.run('check_item',{text:'pâté'});
  assert.deepEqual((await f.run('read_list')).tool.result?.items,[]);
  await f.run('add_item',{text:'pâté'});
  assert.equal(f.store.lists()[0]!.items[0]!.checked,false);
  assert.equal(f.store.lists()[0]!.items[0]!.quantity,'3');
  await f.run('remove_item',{text:'pâté'});
  assert.equal(f.store.lists()[0]!.items.length,0);
});
test('private notes and lists are scoped, profile deletion cascades',async t=>{
  const f=fixture(t);f.enable();
  assert.equal((await f.run('add_note',{owner:'moi',name:'Secret',text:'privé'})).tool.status,'succeeded');
  assert.equal((await f.run('read_note',{owner:'moi',name:'Secret'},bob)).tool.status,'failed');
  assert.equal((await f.run('read_note',{owner:'moi',name:'Secret'},anonymous)).tool.status,'failed');
  assert.equal((await f.run('read_note',{owner:'foyer',name:'Secret'})).tool.status,'failed');
  await f.run('update_note',{owner:'moi',name:'Secret',text:'nouveau'});
  assert.equal((await f.run('read_note',{owner:'moi',name:'Secret'})).tool.result?.text,'nouveau');
  await f.run('create_list',{owner:'moi',name:'Perso'});
  f.db.exec("DELETE FROM profiles WHERE id='a'");
  assert.equal(f.store.notes().length,0);assert.equal(f.store.lists().length,0);
});
test('push sends only unchecked persisted items, exact recipients, no anonymous sends',async t=>{
  const f=fixture(t);f.enable();
  await f.run('add_item',{text:'Lait',quantity:'2 L'});await f.run('add_item',{text:'Pain'});await f.run('check_item',{text:'Pain'});
  const args={kind:'list',owner:'foyer',name:'Courses',recipient:'moi',channel:'push'};
  assert.equal((await f.tools.run(anonymous,'notes_listes__send',args)).tool.status,'failed');
  assert.equal((await f.tools.run(alice,'notes_listes__send',{...args,recipient:'inconnu'})).tool.status,'failed');
  assert.equal((await f.tools.run(alice,'notes_listes__send',args)).tool.status,'succeeded');
  assert.deepEqual(f.sent,[{service:'notify.mobile_app_alice',message:'Lait — 2 L'}]);
  await f.tools.run(alice,'notes_listes__send',{...args,recipient:'tous'});
  assert.equal(f.sent.length,3);
});
test('SQLite persists after reopen and migration is idempotent',()=>{
  const dir=mkdtempSync(join(tmpdir(),'notes-lists-'));const path=join(dir,'test.sqlite');
  try {const db=new DatabaseSync(path);db.exec('CREATE TABLE profiles(id TEXT PRIMARY KEY);'+notesListsMigration);const s=new NotesListsRepository(db);s.createNote(null,'Test','texte');const l=s.createList(null,'Courses');s.addItem(l.id,'Lait','1 L');db.close();const next=new DatabaseSync(path);next.exec(notesListsMigration);const reopened=new NotesListsRepository(next);assert.equal(reopened.notes()[0]!.text,'texte');assert.equal(reopened.lists()[0]!.items[0]!.quantity,'1 L');next.close();} finally {rmSync(dir,{recursive:true,force:true});}
});
