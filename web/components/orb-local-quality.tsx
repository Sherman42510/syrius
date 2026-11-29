import { useEffect, useState } from 'react';
import type { OrbThemeSettings } from '../../shared/orb-themes';

const KEY='cornelius.orb.localQuality.v1';
const EVENT='cornelius:orb-local-quality';
const profiles=[['server','Suivre le serveur'],['eco','Performance'],['normal','Équilibré'],['high','Élevé'],['ultra','Ultra'],['2d','2D économique']] as const;
type LocalProfile=typeof profiles[number][0];
function isProfile(value: unknown): value is LocalProfile {
  return profiles.some(([id])=>id===value);
}
function readProfile(): LocalProfile {
  try { const value=localStorage.getItem(KEY); return isProfile(value)?value:'server'; }
  catch { return 'server'; }
}
function writeProfile(value:LocalProfile) {
  try { localStorage.setItem(KEY,value); } catch { /* session only */ }
  window.dispatchEvent(new CustomEvent(EVENT,{detail:value}));
}
export function useLocalOrbQuality(mirror=false) {
  const [profile,setProfile]=useState<LocalProfile>(readProfile);
  useEffect(()=>{
    const storage=(event:StorageEvent)=>{if(event.key===KEY||event.key===null)setProfile(readProfile());};
    const change=(event:Event)=>{const value=(event as CustomEvent<unknown>).detail;if(isProfile(value))setProfile(value);};
    window.addEventListener('storage',storage);
    window.addEventListener(EVENT,change);
    if(mirror) {
      const url=new URL(window.location.href);
      const requested=url.searchParams.get('orb-quality');
      if(isProfile(requested)) {
        writeProfile(requested);
        setProfile(requested);
        url.searchParams.delete('orb-quality');
        try {window.history.replaceState(window.history.state,'',url);} catch { /* keep URL */ }
      }
    }
    return ()=>{window.removeEventListener('storage',storage);window.removeEventListener(EVENT,change);};
  },[mirror]);
  return profile;
}
export function applyLocalOrbQuality(settings:OrbThemeSettings,profile:LocalProfile):OrbThemeSettings {
  if(profile==='server') return settings;
  if(profile==='2d') return {...settings,renderMode:'2d',quality:'eco'};
  // Retain the server's selected mode; presets affect graphics quality only.
  return {...settings,quality:profile};
}
export function LocalOrbQualitySettings() {
  const value=useLocalOrbQuality();
  return <details className="rounded-lg border p-3">
    <summary className="cursor-pointer select-none font-medium text-sm">Qualité propre à cet appareil — {profiles.find(([id])=>id===value)?.[1]}</summary>
    <div className="space-y-2 pt-3">
      <label className="block space-y-2"><span>Profil du miroir de ce navigateur</span>
        <select className="w-full rounded-md border bg-background p-2" value={value}
          onChange={event=>{const next=event.target.value;if(isProfile(next))writeProfile(next);}}>
          {profiles.map(([id,label])=><option key={id} value={id}>{label}</option>)}
        </select>
      </label>
      <p className="text-xs text-muted-foreground">Enregistrement local immédiat, sans modifier le serveur. Même navigateur et même adresse que le miroir. Les aperçus de l’administration utilisent les paramètres globaux.</p>
      <p className="text-xs text-muted-foreground">La qualité peut remonter progressivement en 3D après une période stable. Un secours 2D déclenché par manque de performances reste actif jusqu’au rechargement ou à un changement de configuration.</p>
    </div>
  </details>;
}
