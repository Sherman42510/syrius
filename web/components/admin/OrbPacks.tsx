import { Orb } from '../Orb';
import type { OrbThemeSettings } from '../../../shared/orb-themes';
import { OrbGlbImport } from './OrbGlbImport';
import { useCallback, useEffect, useRef, useState } from 'react';

import {
  isOrbPackManifest,
  type OrbPacksView,
  type InstalledOrbPack,
} from '../../../shared/orb-packs';

import { api } from '../../api';
import { Button } from '../ui/button';

import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '../ui/card';

// A single live preview, without selecting the pack on the mirror.
function LibraryOrbPreview({pack,settings}:{pack:InstalledOrbPack;settings:OrbThemeSettings}) {
  const [voice,setVoice]=useState<'idle'|'listening'|'thinking'|'speaking'>('idle');
  const [test2d,setTest2d]=useState(false);
  const [startedAt,setStartedAt]=useState(Date.now);
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    const timer=window.setInterval(()=>setNow(Date.now()),250);
    return ()=>window.clearInterval(timer);
  },[]);
  return (
    <div className="space-y-2">
      <div className="orb-theme-preview relative overflow-hidden rounded-xl bg-black">
        <Orb phase="ready" presence="aware" now={now}
          activity={voice==='idle'?null:{phase:voice,startedAt,endsAt:null}}
          orbPack={pack}
          orbTheme={{...settings,renderMode:pack.manifest.engine==='texture'||test2d?'2d':'3d',quality:'normal'}} />
      </div>
      <div className="flex flex-wrap gap-2">
        {([['idle','Repos'],['listening','Écoute'],['thinking','Réflexion'],['speaking','Parole']] as const).map(([id,label])=>(
          <Button key={id} size="sm" variant={voice===id?'default':'outline'}
            onClick={()=>{const time=Date.now();setStartedAt(time);setNow(time);setVoice(id);}}>{label}</Button>
        ))}
      </div>
      {pack.manifest.engine==='model3d' && <Button size="sm" variant="outline" onClick={()=>setTest2d(v=>!v)}>{test2d?'Revenir au rendu 3D':'Tester le secours 2D'}</Button>}
      <p className="text-xs text-muted-foreground">Aperçu local en qualité Équilibré. Fermez-le pour mesurer les FPS de l’orbe principale.</p>
    </div>
  );
}

// Only one short-lived WebGL canvas is used for automatic thumbnails.
function thumbnailKey(pack: InstalledOrbPack) {
  return 'cornelius.orb.thumbnail.v1.' + pack.manifest.id + '.' + String(pack.installedAt);
}

function LibraryThumbnail({pack,settings,onResult}:{
  pack:InstalledOrbPack;
  settings:OrbThemeSettings;
  onResult:(key:string,image:string|null)=>void;
}) {
  const key=thumbnailKey(pack);
  const finish=useCallback((image:string)=>onResult(key,image),[key,onResult]);
  const [now]=useState(Date.now);
  useEffect(()=>{
    const timer=window.setTimeout(()=>onResult(key,null),15000);
    return ()=>window.clearTimeout(timer);
  },[key,onResult]);
  return (
    <div aria-hidden="true" style={{position:'fixed',left:-10000,top:0,width:192,height:192,pointerEvents:'none'}}>
      <div className="orb-theme-preview relative overflow-hidden rounded-xl bg-black" style={{width:192,height:192}}>
        <Orb phase="ready" presence="aware" now={now} orbPack={pack}
          orbTheme={{...settings,renderMode:'3d',quality:'normal',autoFallback:false}}
          onThumbnail={finish}/>
      </div>
    </div>
  );
}

function FallbackEditor({pack,packs}:{pack:InstalledOrbPack;packs:InstalledOrbPack[]}) {
  const id=pack.manifest.id;
  const sources=packs.filter(p=>p.manifest.engine==='texture');
  const [source,setSource]=useState('');
  const [available,setAvailable]=useState<boolean|null>(null);
  const [busy,setBusy]=useState(false);
  const [error,setError]=useState('');
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    let live=true;
    void api.orbFallback(id).then(r=>{if(live)setAvailable(r.available);}).catch(e=>{if(live)setError(String(e));});
    return ()=>{live=false;};
  },[id]);
  async function change(remove:boolean) {
    if(!remove&&!sources.some(p=>p.manifest.id===source))return;
    if(remove&&!window.confirm('Retirer le secours 2D de cette orbe ?'))return;
    if(!remove&&available&&!window.confirm('Remplacer son image de secours actuelle ?'))return;
    setBusy(true);setError('');
    try {
      const result=remove?await api.removeOrbFallback(id):await api.setOrbFallback(id,source);
      setAvailable(result.available);setRevision(n=>n+1);
    } catch(e) {setError(e instanceof Error?e.message:String(e));}
    finally {setBusy(false);}
  }
  return <div className="rounded-lg border p-3 space-y-3">
    <div className="text-sm font-medium">Secours 2D personnalisé</div>
    <p className="text-xs text-muted-foreground">{available===null?'Vérification…':available?'Image de secours enregistrée.':'Pas de secours personnalisé : rendu procédural habituel.'}</p>
    {available&&<img src={'/api/orb-packs/'+encodeURIComponent(id)+'/fallback.png?v='+revision} alt="Image de secours" width={96} height={96} className="h-24 w-24 rounded-lg bg-black object-contain"/>}
    {sources.length>0?<>
      <label className="block text-sm">Orbe 2D source
        <select className="block w-full rounded-md border bg-background p-2" value={source} disabled={busy} onChange={e=>setSource(e.target.value)}>
          <option value="">Choisir une orbe 2D</option>
          {sources.map(p=><option key={p.manifest.id} value={p.manifest.id}>{p.manifest.name}</option>)}
        </select>
      </label>
      <Button size="sm" variant="outline" disabled={busy||!source||available===null} onClick={()=>void change(false)}>Associer cette image</Button>
    </>:<p className="text-xs">Importez d’abord une orbe PNG ou WebP.</p>}
    {available&&<Button size="sm" variant="outline" disabled={busy} onClick={()=>void change(true)}>Retirer le secours 2D</Button>}
    {error&&<p role="alert" className="text-sm text-red-500">{error}</p>}
    <p className="text-xs text-muted-foreground">Image copiée dans le pack GLB, indépendante de la source. Actualisez les miroirs déjà en mode 2D après modification. Le secours n’est pas encore inclus dans les ZIP.</p>
  </div>;
}

export function OrbPacks({settings}:{settings:OrbThemeSettings}) {
  const [view, setView] =
    useState<OrbPacksView>({
      packs: [],
      activeId: null,
    });

  const [busy, setBusy] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');

  const inputRef = useRef<HTMLInputElement>(null);
  const replacementInput = useRef<HTMLInputElement>(null);
  const replacementTarget = useRef<InstalledOrbPack|null>(null);
  const [selectedGlb, setSelectedGlb] = useState<File | null>(null);
  const [previewId,setPreviewId]=useState<string|null>(null);
  const [fallbackEditorId,setFallbackEditorId]=useState<string|null>(null);
  const [thumbnails,setThumbnails]=useState<Record<string,string>>({});
  const [thumbnailAttempts,setThumbnailAttempts]=useState<string[]>([]);
  const [thumbnailList,setThumbnailList]=useState<InstalledOrbPack[]|null>(null);

  useEffect(()=>{
    const cached:Record<string,string>={};
    for (const pack of view.packs) {
      if(pack.manifest.engine!=='model3d') continue;
      try {
        const key=thumbnailKey(pack);
        const image=localStorage.getItem(key);
        if(image?.startsWith('data:image/jpeg;base64,') && image.length<100000) cached[key]=image;
      } catch { /* private browsing or quota restrictions */ }
    }
    setThumbnails(old=>({...old,...cached}));
    setThumbnailList(view.packs);
  },[view.packs]);

  const finishThumbnail=useCallback((key:string,image:string|null)=>{
    setThumbnailAttempts(old=>old.includes(key)?old:[...old,key]);
    if(image && image.length<100000) {
      setThumbnails(old=>({...old,[key]:image}));
      try {localStorage.setItem(key,image);} catch { /* memory-only thumbnail */ }
    }
  },[]);

  const pendingThumbnail = !busy && loaded && previewId===null && thumbnailList===view.packs
    ? view.packs.find(pack=>pack.manifest.engine==='model3d' && !thumbnails[thumbnailKey(pack)] && !thumbnailAttempts.includes(thumbnailKey(pack)))
    : undefined;

  function regenerateThumbnail(pack:InstalledOrbPack) {
    const key=thumbnailKey(pack);
    try {localStorage.removeItem(key);} catch { /* no persistent storage */ }
    setThumbnails(old=>{const next={...old};delete next[key];return next;});
    setThumbnailAttempts(old=>old.filter(k=>k!==key));
    setPreviewId(null);
  }
  const [localFiles,setLocalFiles]=useState<{name:string;bytes:number}[]|null>(null);
  const [localName,setLocalName]=useState('');


  async function refresh() {
    setView(await api.orbPacks());
    setLoaded(true);
  }

  useEffect(() => {
    void refresh().catch(e => {
      setError(String(e));
    });
  }, []);

  async function execute(
    action: () => Promise<unknown>,
    success: string,
  ) {
    setBusy(true);
    setError('');
    setMessage('');

    try {
      await action();
      await refresh();
      setMessage(success);
    } catch (e) {
      setError(
        e instanceof Error ? e.message : String(e)
      );
    } finally {
      setBusy(false);
    }
  }

  async function importFile(file: File) {
    await execute(async () => {
      if (file.size > 65536) {
        throw new Error(
          'Fichier JSON trop volumineux.'
        );
      }

      const manifest: unknown =
        JSON.parse(await file.text());

      if (!isOrbPackManifest(manifest)) {
        throw new Error(
          'Manifeste Orb Pack invalide.'
        );
      }

      const existing = view.packs.some(
        pack => pack.manifest.id === manifest.id
      );

      if (existing && !window.confirm(
        `Remplacer le pack "${manifest.name}" ?`
      )) {
        throw new Error('Import annulé.');
      }

      await api.importOrbPack(manifest, existing);
    }, 'Pack importé.');

    if (inputRef.current) {
      inputRef.current.value = '';
    }
  }

  async function importZip(file: File) {
    await execute(async () => {
      if (file.size > 21*1024*1024) throw new Error('Archive ZIP trop volumineuse (21 Mo maximum).');
      const {manifest,info} = await api.inspectOrbZip(file);
      let id=manifest.id, name=manifest.name;
      if (view.packs.some(pack=>pack.manifest.id===id)) {
        const suggested=id.slice(0,57)+'-copie';
        const answer=window.prompt('Cette orbe existe déjà. Identifiant de la copie :',suggested);
        if (answer===null) throw new Error('Import annulé.');
        id=answer.trim();
        const title=window.prompt('Nom de la copie :',name.slice(0,72)+' (copie)');
        if (title===null) throw new Error('Import annulé.');
        name=title.trim();
      }
      if (!/^[a-z0-9][a-z0-9-]{2,63}$/.test(id) || id==='original' || !name || name.length>80)
        throw new Error('Identifiant ou nom invalide.');
      if (view.packs.some(pack=>pack.manifest.id===id)) throw new Error('Identifiant déjà utilisé.');
      if (!window.confirm(`Installer ${name} (${(info.bytes/1024/1024).toFixed(2)} Mo) avec ses effets et états vocaux ?`))
        throw new Error('Import annulé.');
      await api.importOrbZip(file,id,name);
    }, 'Pack ZIP installé avec ses effets et états. Sélectionnez-le puis appliquez ses réglages graphiques si souhaité.');
  }

  async function importImage(file:File) {
    await execute(async()=>{
      if(file.size>8*1024*1024) throw new Error('Image trop volumineuse (8 Mo maximum).');
      const image=await createImageBitmap(file);
      let png:Blob;
      try {
        if(!image.width||!image.height||image.width>4096||image.height>4096)
          throw new Error('Image trop grande (4096 pixels maximum avant réduction).');
        const scale=Math.min(1,1024/Math.max(image.width,image.height));
        const canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));
        const ctx=canvas.getContext('2d');if(!ctx)throw new Error('Canvas indisponible.');
        ctx.drawImage(image,0,0,canvas.width,canvas.height);
        png=await new Promise<Blob>((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(new Error('Conversion PNG impossible.')),'image/png'));
      } finally {image.close();}
      const base=file.name.replace(/\.[^.]+$/,'');
      const suggested=base.toLowerCase().replace(/[^a-z0-9]+/g,'-').replace(/^-|-$/g,'').slice(0,60);
      const id=window.prompt('Identifiant de l’orbe 2D :',suggested.length>=3?suggested:'orbe-2d')?.trim();
      if(id===undefined) throw new Error('Import annulé.');
      const name=window.prompt('Nom de l’orbe 2D :',base.slice(0,80))?.trim();
      if(name===undefined) throw new Error('Import annulé.');
      if(!/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)||id==='original'||!name||name.length>80||view.packs.some(p=>p.manifest.id===id)) throw new Error('Identifiant ou nom invalide, ou déjà utilisé.');
      if(!window.confirm('Installer « '+name+' » en orbe 2D ?')) throw new Error('Import annulé.');
      await api.importOrbImage(png,id,name);
    },'Orbe 2D installée. Sélectionnez-la pour la rendre active.');
  }

  async function handleImport(file: File) {
  setError('');
  setMessage('');
  setSelectedGlb(null);

  try {
    const header = new Uint8Array(
      await file.slice(0, 12).arrayBuffer()
    );

    const isGlb =
      header[0] === 103 &&
      header[1] === 108 &&
      header[2] === 84 &&
      header[3] === 70;

    console.info('[Orb Import]', {
      name: file.name,
      size: file.size,
      type: file.type,
      signature: Array.from(header),
    });

    const isZip = header[0]===80 && header[1]===75 && header[2]===3 && header[3]===4;
    const isPng=header[0]===137&&header[1]===80&&header[2]===78&&header[3]===71;
    const isWebp=header[0]===82&&header[1]===73&&header[2]===70&&header[3]===70&&header[8]===87&&header[9]===69&&header[10]===66&&header[11]===80;
    if (isPng||isWebp) {await importImage(file);}
    else if (isGlb) {
      setSelectedGlb(file);
    } else if (isZip) {
      await importZip(file);
    } else if (
      file.name.toLowerCase().endsWith('.json')
    ) {
      await importFile(file);
    } else {
      setError(
        'Format non reconnu : ' +
        file.name + ' (' + file.size + ' octets)'
      );
    }
  } catch (error) {
    setError(String(error));
  }
  }

  async function refreshLocalFiles() {
    setBusy(true);setError('');setMessage('');
    try {
      const {files}=await api.listOrbImportFiles();
      setLocalFiles(files);
      setLocalName(old=>files.some(file=>file.name===old)?old:files[0]?.name??'');
    } catch(e) {setError(e instanceof Error?e.message:String(e));}
    finally {setBusy(false);}
  }

  async function importLocalFile() {
    if (!localName) return;
    setBusy(true);setError('');setMessage('');
    try {
      const response=await fetch('/api/admin/orb-import/file?name='+encodeURIComponent(localName),{
        credentials:'same-origin',cache:'no-store',
      });
      if(!response.ok) throw new Error(`Lecture impossible (HTTP ${response.status}).`);
      const blob=await response.blob();
      await handleImport(new File([blob],localName));
    } catch(e) {setError(e instanceof Error?e.message:String(e));}
    finally {setBusy(false);}
  }

  async function duplicatePack(pack:InstalledOrbPack) {
    const source=pack.manifest;
    let n=1, suggested=source.id.slice(0,57)+'-copie';
    while(view.packs.some(p=>p.manifest.id===suggested)) {
      const suffix='-copie-'+(++n);
      suggested=source.id.slice(0,64-suffix.length)+suffix;
    }
    const id=window.prompt('Identifiant de la copie :',suggested)?.trim();
    if(id===undefined) return;
    const name=window.prompt('Nom de la copie :',source.name.slice(0,72)+' (copie)')?.trim();
    if(name===undefined) return;
    if(!/^[a-z0-9][a-z0-9-]{2,63}$/.test(id)||id==='original'||!name||name.length>80||view.packs.some(p=>p.manifest.id===id)) {
      setError('Identifiant ou nom invalide, ou déjà utilisé.');return;
    }
    await execute(async()=>{
      const response=await fetch('/api/admin/orb-packs/'+encodeURIComponent(source.id)+'/archive.zip',{
        credentials:'same-origin',cache:'no-store',
      });
      if(!response.ok) throw new Error(`Copie impossible (HTTP ${response.status}).`);
      const blob=await response.blob();
      await api.importOrbZip(new File([blob],source.id+'.zip',{type:'application/zip'}),id,name);
    },'Orbe dupliquée avec ses effets et états vocaux.');
  }

  async function renamePack(pack:InstalledOrbPack) {
    const name=window.prompt('Nouveau nom de l’orbe :',pack.manifest.name)?.trim();
    if(name===undefined || name===pack.manifest.name) return;
    if(!name||name.length>80) {setError('Nom invalide (80 caractères maximum).');return;}
    await execute(()=>api.renameOrbPack(pack.manifest.id,name),'Orbe renommée. Identifiant et réglages conservés.');
  }

  function chooseReplacement(pack:InstalledOrbPack) {
    replacementTarget.current=pack;
    replacementInput.current?.click();
  }

  function invalidateReplacedOrb(pack:InstalledOrbPack) {
    regenerateThumbnail(pack);
  }

  async function replaceModel(pack:InstalledOrbPack,file:File) {
    await execute(async ()=>{
      if(file.size>20*1024*1024) throw new Error('Taille maximale : 20 Mo.');
      const info=await api.inspectOrbGlb(file);
      const backup=await api.orbModelBackup(pack.manifest.id);
      if(!window.confirm(
        'Remplacer le modèle de « '+pack.manifest.name+' » par '+file.name+' ?\n'+
        info.meshes+' maillages · '+info.materials+' matériaux · '+info.animations.length+' animations.\n'+
        'Le nom, les réglages et l’identifiant sont conservés. '+
        (backup.available?'La sauvegarde précédente sera remplacée. ':'')+
        'Le GLB actuel sera sauvegardé.')) throw new Error('Remplacement annulé.');
      await api.replaceOrbModel(pack.manifest.id,file);
      invalidateReplacedOrb(pack);
    },'Modèle remplacé. Actualisez les pages Cornelius ouvertes pour charger le nouveau GLB.');
  }

  async function restoreModel(pack:InstalledOrbPack) {
    await execute(async ()=>{
      const backup=await api.orbModelBackup(pack.manifest.id);
      if(!backup.available) throw new Error('Aucune version précédente disponible.');
      if(!window.confirm('Restaurer le GLB précédent de « '+pack.manifest.name+' » ?'))
        throw new Error('Restauration annulée.');
      await api.restoreOrbModel(pack.manifest.id);
      invalidateReplacedOrb(pack);
    },'Modèle précédent restauré. Actualisez les pages Cornelius ouvertes.');
  }

  async function exportPack(pack: InstalledOrbPack) {
    await execute(async () => {
      if (['model3d','texture'].includes(pack.manifest.engine)) {
        const response=await fetch('/api/admin/orb-packs/'+encodeURIComponent(pack.manifest.id)+'/archive.zip',{
          credentials:'same-origin',cache:'no-store',
        });
        if (!response.ok) throw new Error(`Export ZIP impossible (HTTP ${response.status}).`);
        const url=URL.createObjectURL(await response.blob());
        const link=document.createElement('a');
        link.href=url; link.download=pack.manifest.id+'.zip';
        document.body.appendChild(link); link.click(); link.remove();
        window.setTimeout(()=>URL.revokeObjectURL(url),1000);
        return;
      }
      const manifest =
        await api.exportOrbPack(pack.manifest.id);

      const blob = new Blob(
        [JSON.stringify(manifest, null, 2)],
        { type: 'application/json' },
      );

      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');

      link.href = url;
      link.download =
        `${manifest.id}-${manifest.version}.json`;

      document.body.appendChild(link);
      link.click();
      link.remove();

      window.setTimeout(
        () => URL.revokeObjectURL(url),
        1000,
      );
    }, 'Export effectué.');
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>Bibliothèque d’orbes</CardTitle>
        <CardDescription>
          Importez et gérez vos orbes personnalisées.
          L’orbe originale reste toujours disponible.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-4">

        {pendingThumbnail && (
          <>
            <LibraryThumbnail key={thumbnailKey(pendingThumbnail)} pack={pendingThumbnail} settings={settings} onResult={finishThumbnail}/>
            <p className="text-xs text-muted-foreground" role="status">Création de la miniature : {pendingThumbnail.manifest.name}…</p>
          </>
        )}
        <input ref={replacementInput} type="file" accept=".glb,model/gltf-binary" className="hidden"
          onChange={event=>{
            const file=event.target.files?.[0], pack=replacementTarget.current;
            event.target.value='';
            replacementTarget.current=null;
            if(file && pack) void replaceModel(pack,file);
          }}/>
        <OrbGlbImport
          onImported={refresh}
          selectedFile={selectedGlb}
        />

        <input
          ref={inputRef}
          type="file"
          accept=".json,.glb,.zip,.png,.webp,application/json,model/gltf-binary,application/zip,image/png,image/webp"
          className="hidden"
          onChange={event => {
            const file=event.target.files?.[0];
            event.target.value='';
            if(file) void handleImport(file);
          }}
        />

        <Button
          disabled={busy || !loaded}
          onClick={() => inputRef.current?.click()}
        >
          Importer une orbe
        </Button>

        <p className="text-xs text-muted-foreground">
          Formats acceptés : JSON, GLB, ZIP, PNG et WebP. Détection automatique.
        </p>
        <div className="rounded-lg border p-3 space-y-3">
          <Button size="sm" variant="outline" disabled={busy}
            onClick={()=>void refreshLocalFiles()}>Importer depuis Home Assistant</Button>
          {localFiles!==null && (
            <div className="space-y-2">
              <p className="text-xs text-muted-foreground">Dossier orb-import, à côté de la base Cornelius. Les fichiers sources sont conservés.</p>
              {localFiles.length===0 ? <p className="text-sm">Aucun fichier compatible.</p> : (
                <>
                  <select className="w-full rounded-md border bg-background p-2" value={localName}
                    disabled={busy} onChange={event=>setLocalName(event.target.value)}>
                    {localFiles.map(file=><option key={file.name} value={file.name}>{file.name} ({(file.bytes/1024/1024).toFixed(2)} Mo)</option>)}
                  </select>
                  <Button size="sm" disabled={busy||!localName} onClick={()=>void importLocalFile()}>Choisir ce fichier</Button>
                </>
              )}
              <Button size="sm" variant="outline" disabled={busy} onClick={()=>setLocalFiles(null)}>Fermer</Button>
            </div>
          )}
        </div>

        {!loaded && (
          <p>Chargement de la bibliothèque…</p>
        )}

        {error && (
          <p role="alert" className="text-sm text-red-500">
            {error}
          </p>
        )}

        {message && (
          <p role="status" className="text-sm text-green-500">
            {message}
          </p>
        )}

        <div className="rounded-lg border p-4 space-y-3">
          <div className="font-medium">
            Cornelius original
          </div>

          <p className="text-xs text-muted-foreground">
            Orbe intégrée et protégée
          </p>

          {loaded && view.activeId === null ? (
            <p className="text-sm text-green-500">
              Sélectionnée
            </p>
          ) : (
            <Button
              size="sm"
              variant="outline"
              disabled={busy || !loaded}
              onClick={() => void execute(
                () => api.activateOrbPack(null),
                'Orbe originale restaurée.',
              )}
            >
              Restaurer
            </Button>
          )}
        </div>

        {view.packs.map(pack => {
          const manifest = pack.manifest;
          const active = view.activeId === manifest.id;

          return (
            <div
              key={manifest.id}
              className="rounded-lg border p-4 space-y-3"
            >
              <div className="flex items-center gap-3">
                {manifest.engine==='model3d' && (
                  thumbnails[thumbnailKey(pack)] ? (
                    <img src={thumbnails[thumbnailKey(pack)]} alt={'Aperçu de '+manifest.name}
                      width={80} height={80} loading="lazy" className="h-20 w-20 shrink-0 rounded-lg bg-black object-contain"/>
                  ) : <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-lg border bg-black text-xs text-white/60">3D</div>
                )}
                {manifest.engine==='texture' && <img src={'/api/orb-packs/'+encodeURIComponent(manifest.id)+'/image.png'} alt={'Aperçu de '+manifest.name} width={80} height={80} loading="lazy" className="h-20 w-20 shrink-0 rounded-lg bg-black object-contain"/>}
                <div className="font-medium">{manifest.name}</div>
              </div>

              <div className="text-xs text-muted-foreground">
                Version {manifest.version}
                {' · '}
                {manifest.engine}
                {' · '}
                {manifest.modes.join(' / ')}
              </div>

              {manifest.author && (
                <p className="text-xs">
                  Auteur : {manifest.author}
                </p>
              )}

              {manifest.description && (
                <p className="text-sm">
                  {manifest.description}
                </p>
              )}

              <p className="text-sm">
                {active
                  ? 'Sélectionnée'
                  : pack.enabled
                    ? 'Disponible'
                    : 'Désactivée'}
              </p>

              <div className="flex flex-wrap gap-2">

                <Button
                  size="sm"
                  disabled={busy || active || !pack.enabled}
                  onClick={() => void execute(
                    () => api.activateOrbPack(manifest.id),
                    'Pack sélectionné.',
                  )}
                >
                  Sélectionner
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void execute(
                    () => api.enableOrbPack(
                      manifest.id,
                      !pack.enabled,
                    ),
                    'État du pack modifié.',
                  )}
                >
                  {pack.enabled ? 'Désactiver' : 'Activer'}
                </Button>

                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => void exportPack(pack)}
                >
                  {['model3d','texture'].includes(manifest.engine) ? 'Exporter ZIP' : 'Exporter JSON'}
                </Button>
                <Button size="sm" variant="outline" disabled={busy} onClick={()=>void renamePack(pack)}>Renommer</Button>
                {manifest.engine==='model3d' && (
                  <>
                    <Button size="sm" variant="outline" disabled={busy} onClick={()=>void duplicatePack(pack)}>Dupliquer</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={()=>chooseReplacement(pack)}>Remplacer le GLB</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={()=>{setPreviewId(null);setFallbackEditorId(old=>old===manifest.id?null:manifest.id);}}>{fallbackEditorId===manifest.id?'Fermer le secours 2D':'Configurer le secours 2D'}</Button>
                    <Button size="sm" variant="outline" disabled={busy} onClick={()=>void restoreModel(pack)}>Restaurer le GLB précédent</Button>
                    <Button size="sm" variant="outline" disabled={busy}
                      onClick={()=>setPreviewId(old=>old===manifest.id?null:manifest.id)}>
                      {previewId===manifest.id?'Fermer l’aperçu':'Prévisualiser'}
                    </Button>
                    <Button size="sm" variant="outline" disabled={busy}
                      onClick={()=>regenerateThumbnail(pack)}>Régénérer la miniature</Button>
                  </>
                )}

                {manifest.engine==='texture' && <>
                  <Button size="sm" variant="outline" disabled={busy} onClick={()=>void duplicatePack(pack)}>Dupliquer</Button>
                  <Button size="sm" variant="outline" disabled={busy} onClick={()=>setPreviewId(old=>old===manifest.id?null:manifest.id)}>{previewId===manifest.id?'Fermer l’aperçu':'Prévisualiser'}</Button>
                </>}
                {active && ['model3d','texture'].includes(manifest.engine) && (
                  <Button size="sm" variant="outline" disabled={busy}
                    onClick={() => {
                      if (!window.confirm('Appliquer les paramètres graphiques enregistrés dans le pack ? Les réglages graphiques globaux seront remplacés, mais les effets personnalisés des orbes seront conservés.')) return;
                      void execute(() => api.applyOrbPackGraphics(manifest.id), 'Paramètres graphiques du pack appliqués.');
                    }}>
                    Appliquer les réglages du pack
                  </Button>
                )}



                <Button
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    if (!window.confirm(
                      `Supprimer "${manifest.name}" ?`
                    )) return;

                    void execute(
                      () => api.deleteOrbPack(manifest.id),
                      'Pack supprimé.',
                    );
                  }}
                >
                  Supprimer
                </Button>

              </div>
              {fallbackEditorId===manifest.id && manifest.engine==='model3d' && <FallbackEditor key={manifest.id} pack={pack} packs={view.packs}/>}
              {previewId===manifest.id && ['model3d','texture'].includes(manifest.engine) && (
                <LibraryOrbPreview key={manifest.id} pack={pack} settings={settings}/>
              )}
            </div>
          );
        })}

        {loaded && view.packs.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Aucun pack personnalisé installé.
          </p>
        )}

        <p className="text-xs text-muted-foreground">
          Pour exporter les réglages graphiques actuels, sélectionnez
          l’orbe et enregistrez vos modifications avant l’export ZIP.
          Un pack inactif conserve les valeurs graphiques de son manifeste.
          Les effets et états vocaux enregistrés sont propres à chaque orbe.
        </p>

      </CardContent>
    </Card>
  );
}
