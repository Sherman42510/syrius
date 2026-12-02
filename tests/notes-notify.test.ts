import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { AddonHttpClient, AddonHttpRequest } from '../shared/addons.js';
import { createNotesNotifier, validNotifyEntity } from '../server/notes-notify.js';

function fixture(status=200, modern=true) {
  const requests: AddonHttpRequest[]=[];
  const http: AddonHttpClient={async fetch(request) {
    requests.push(request);
    const path=new URL(request.url).pathname;
    const data=path==='/api/config'?{version:'2026.11.3'}:path==='/api/services'?[{domain:'notify',services:modern?{send_message:{}}:{}}]:path==='/api/states'?[{entity_id:'notify.example_phone',attributes:{friendly_name:'Téléphone'},state:'unknown'},{entity_id:'notify.offline',state:'unavailable'},{entity_id:'light.room',state:'on'}]:[];
    return {status: request.method==='POST'?status:200, headers:{},text:()=>JSON.stringify(data),json:()=>data,bytes:()=>new TextEncoder().encode(JSON.stringify(data)),truncated:false,url:request.url};
  }};
  return {requests,notifier:createNotesNotifier(http,()=>({enabled:true,url:'http://ha.local:8123',token:'test-token'}))};
}

test('découverte des entités notify et de la capacité moderne',async()=>{
  const f=fixture(); const result=await f.notifier.discover();
  assert.equal(result.version,'2026.11.3'); assert.equal(result.available,true);
  assert.equal(result.entities.length,2);
  assert.equal(result.entities.find(e=>e.id==='notify.example_phone')?.available,true);
  assert.equal(result.entities.find(e=>e.id==='notify.offline')?.available,false);
  assert.equal((await fixture(200,false).notifier.discover()).available,false);
});
test('envoi moderne avec cible explicite et préfixe de sécurité',async()=>{
  const f=fixture(); assert.equal(await f.notifier.send('notify.example_phone','Courses','Lait'),'succeeded');
  assert.equal(f.requests.length,1); const r=f.requests[0]!;
  assert.equal(new URL(r.url).pathname,'/api/services/notify/send_message');
  assert.equal(r.method,'POST'); assert.deepEqual(JSON.parse(String(r.body)),{entity_id:'notify.example_phone',title:'Courses',message:'Cornelius — Courses\nLait'});
  assert.equal(validNotifyEntity('notify.mobile_app_iphone'),true);
  assert.equal(await f.notifier.send('light.room','Test','Test'),'failed'); assert.equal(f.requests.length,1);
});
test('aucun repli vers une ancienne action en cas de refus ou d’incertitude',async()=>{
  for(const [code,expected] of [[404,'failed'],[500,'unknown']] as const){
    const f=fixture(code); assert.equal(await f.notifier.send('notify.example_phone','Test','Test'),expected); assert.equal(f.requests.length,1);
  }
});
