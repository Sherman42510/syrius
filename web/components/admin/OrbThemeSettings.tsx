import type { InstalledOrbPack } from '../../../shared/orb-packs';
import { LocalOrbQualitySettings } from '../orb-local-quality';
import { OrbPacks } from './OrbPacks';
import { useEffect, useState } from 'react';

import type { MirrorState } from '../../../shared/types';

import {
  DEFAULT_ORB_THEME,
  type OrbThemeSettings as Settings,
  type OrbQuality,
  resolveOrbGraphics,
  resolveNebulaEffects,
  DEFAULT_NEBULA_EFFECTS,
  type NebulaEffectsSettings,
  defaultNebulaState,
  resolveNebulaStates,
  type NebulaStateSettings,
} from '../../../shared/orb-themes';

import { api } from '../../api';
import type { RunAction } from './types';
import { Button } from '../ui/button';
import { Orb, type OrbGraphicsStats } from '../Orb';

import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from '../ui/card';

export function OrbThemeSettings({
  state,
  run,
  personal,
}: {
  state?: MirrorState;
  run: RunAction;
  personal?: {
    pack: InstalledOrbPack;
    settings: Settings;
    save: (settings: Settings) => Promise<void>;
    reset: () => Promise<void>;
  };
}) {
  const saved = personal?.settings ?? state?.orbTheme ?? DEFAULT_ORB_THEME;

  const [settings, setSettings] = useState<Settings>(
    { ...saved },
  );

  const [preview, setPreview] = useState<
    'idle' | 'listening' | 'thinking' | 'speaking'
  >('idle');

  const [now, setNow] = useState(Date.now());
  const [graphicsStats, setGraphicsStats] = useState<OrbGraphicsStats | null>(null);
  const qualityLabels = {
    eco: 'Performance', normal: 'Équilibré', high: 'Élevé',
    ultra: 'Ultra', custom: 'Personnalisé',
  } as const;
  const [previewStartedAt, setPreviewStartedAt] = useState(Date.now());

  const savedKey = JSON.stringify(saved);

  useEffect(() => {
    setSettings(JSON.parse(savedKey));
  }, [savedKey]);

  useEffect(() => {
    const timer = setInterval(
      () => setNow(Date.now()), 250,
    );
    return () => clearInterval(timer);
  }, []);

  function update<K extends keyof Settings>(
    key: K,
    value: Settings[K],
  ) {
    setSettings(previous => ({
      ...previous,
      [key]: value,
    }));
  }

  const activePack = personal?.pack ?? state?.activeOrbPack;
  const nebulaId = activePack?.manifest.engine === 'model3d'
    ? activePack.manifest.id : null;
  const nebulaSettings = nebulaId ? resolveNebulaEffects(settings, nebulaId) : null;

  function updateNebula(key: keyof NebulaEffectsSettings, value: number) {
    if (!nebulaId) return;
    setSettings(previous => ({
      ...previous,
      nebulaByPack: {
        ...previous.nebulaByPack,
        [nebulaId]: { ...resolveNebulaEffects(previous, nebulaId), [key]: value },
      },
    }));
  }

  const statePackId = activePack?.manifest.engine==='texture' ? activePack.manifest.id : nebulaId;
  const stateSettings = statePackId ? resolveNebulaStates(settings, statePackId)[preview] : null;
  function updateStateProfile(patch: Partial<NebulaStateSettings>) {
    if (!statePackId) return;
    setSettings(previous => {
      const profiles = resolveNebulaStates(previous, statePackId);
      return {
        ...previous,
        nebulaStatesByPack: {
          ...previous.nebulaStatesByPack,
          [statePackId]: { ...profiles, [preview]: { ...profiles[preview], ...patch } },
        },
      };
    });
  }
  const dirty =
    JSON.stringify(settings) !== savedKey;

  const save = () => {
    if (personal) {
      void personal.save(settings);
      return;
    }

    void run(
      'Personnalisation de l’orbe enregistrée.',
      () => api.orbTheme(settings),
      {
        key: 'orb-theme',
        payload: settings,
      },
    );
  };

  const sliders = [
    {
      key: 'depth',
      label: 'Profondeur 3D',
      min: 0,
      max: 100,
    },
    {
      key: 'brightness',
      label: 'Luminosité',
      min: 10,
      max: 100,
    },
    {
      key: 'speed',
      label: 'Vitesse d’animation',
      min: 25,
      max: 200,
    },
    {
      key: 'reactivity',
      label: 'Réactivité vocale',
      min: 0,
      max: 200,
    },
  ] as const;

  return (
    <>
    <Card>
      <CardHeader>
        <CardTitle>
            {personal
              ? 'Personnalisation de mon orbe'
              : 'Personnalisation de l’orbe'}
          </CardTitle>
        <CardDescription>
          Choisissez l’apparence de Cornelius
          et prévisualisez les animations.
        </CardDescription>
      </CardHeader>

      <CardContent className="space-y-5">

        <div
          className="orb-theme-preview relative overflow-hidden rounded-xl bg-black"
        >
          <Orb
            phase="ready"
            activity={
              preview === 'idle'
                ? null
                : {
                    phase: preview,
                    startedAt: previewStartedAt,
                    endsAt: null,
                  }
            }
            now={now}
            presence="aware"
            orbTheme={settings}
            onGraphicsStats={setGraphicsStats}
            orbPack={activePack}
          />
        </div>

        <details data-orb-settings-section="monitor" className="rounded-lg border p-3">
          <summary className="cursor-pointer select-none font-medium text-sm">
            Moniteur graphique local {graphicsStats ? `— ${graphicsStats.fps.toFixed(1)} FPS` : ''}
          </summary>
          <div className="space-y-3 pt-3">
          {graphicsStats ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <p className="text-xs text-muted-foreground">Cadence mesurée</p>
                  <p className="text-xl font-semibold tabular-nums">
                    {graphicsStats.fps.toFixed(1)} FPS
                  </p>
                </div>
                <div>
                  <p className="text-xs text-muted-foreground">Intervalle entre images</p>
                  <p className="text-xl font-semibold tabular-nums">
                    {graphicsStats.frameIntervalMs.toFixed(1)} ms
                  </p>
                </div>
              </div>
              <p className="text-sm">
                Profil demandé : {qualityLabels[graphicsStats.requested]}
              </p>
              <p className="text-sm">
                Profil effectif : {qualityLabels[graphicsStats.effective]}
                {graphicsStats.adapted && graphicsStats.effective === 'custom'
                  ? ` (plafond ${qualityLabels[graphicsStats.tier]})` : ''}
                {' — '}{graphicsStats.mode.toUpperCase()}
                {graphicsStats.adapted ? ' — adaptation active' : ''}
              </p>
              <p className="text-xs text-muted-foreground">
                Cible {graphicsStats.targetFps} FPS · résolution demandée au moteur
                {' '}{graphicsStats.resolution} % · bloom configuré {graphicsStats.bloom} %
                {graphicsStats.reducedMotion ? ' · mouvements réduits' : ''}
              </p>
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Mesure en cours ou indisponible…</p>
          )}
          <p className="text-xs text-muted-foreground">
            Mesure du navigateur actuel, pas celle du serveur ni du miroir distant.
            Les FPS correspondent aux images soumises au moteur.
          </p>
          </div>
        </details>

        <div className="flex flex-wrap gap-2">
          {([
            ['idle', 'Repos'],
            ['listening', 'Écoute'],
            ['thinking', 'Réflexion'],
            ['speaking', 'Parole'],
          ] as const).map(([id, label]) => (
            <Button
              key={id}
              size="sm"
              variant={
                preview === id ? 'default' : 'outline'
              }
              onClick={() => {
                setPreviewStartedAt(Date.now());
                setPreview(id);
              }}
            >
              {label}
            </Button>
          ))}
        </div>

        <div className="rounded-lg border p-3">
          <p className="text-sm font-medium">
            Orbe installée
          </p>
          <p className="text-sm">
            {activePack?.manifest.name ?? 'Cornelius original'}
          </p>
          <p className="text-xs text-muted-foreground">
            {activePack ? 'Pack personnalisé — restauration de l’original disponible' : 'Orbe intégrée — restauration permanente'}
          </p>
        </div>

        <details data-orb-settings-section="general" className="rounded-lg border p-3">
          <summary className="cursor-pointer select-none font-medium text-sm">Réglages généraux de l’orbe</summary>
          <div className="space-y-5 pt-4">
        <label className="block space-y-2">
          <span>Mode de rendu</span>
          <select
            className="w-full rounded-md border bg-background p-2"
            value={settings.renderMode}
            onChange={event => update(
              'renderMode',
              event.target.value as '2d' | '3d',
            )}
          >
            <option value="2d" disabled={!!personal && !activePack?.manifest.modes.includes("2d")}>
              2D — Économique
            </option>
            <option value="3d" disabled={!!personal && !activePack?.manifest.modes.includes("3d")}>
              3D — Relief léger
            </option>
          </select>
        </label>

        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={settings.autoFallback}
            disabled={settings.renderMode === '2d'}
            onChange={event => update(
              'autoFallback',
              event.target.checked,
            )}
          />
          Adaptation automatique de la qualité puis secours 2D
        </label>

        <label className="flex items-center gap-3">
          <input
            type="checkbox"
            checked={settings.dynamicColors}
            onChange={event => update(
              'dynamicColors',
              event.target.checked,
            )}
          />
          Couleurs automatiques selon l’activité
        </label>

        <div className="grid grid-cols-2 gap-4">
          <label className="space-y-2">
            <span>Couleur principale</span>
            <input
              type="color"
              className="block h-10 w-full"
              disabled={settings.dynamicColors}
              value={settings.primaryColor}
              onChange={event => update(
                'primaryColor',
                event.target.value,
              )}
            />
          </label>

          <label className="space-y-2">
            <span>Couleur secondaire</span>
            <input
              type="color"
              className="block h-10 w-full"
              disabled={settings.dynamicColors}
              value={settings.secondaryColor}
              onChange={event => update(
                'secondaryColor',
                event.target.value,
              )}
            />
          </label>
        </div>

        {sliders.map(slider => (
          <label
            key={slider.key}
            className="block space-y-2"
          >
            <div className="flex justify-between">
              <span>{slider.label}</span>
              <span>{settings[slider.key]} %</span>
            </div>

            <input
              type="range"
              className="w-full accent-primary"
              disabled={
                slider.key === 'depth' &&
                settings.renderMode === '2d'
              }
              min={slider.min}
              max={slider.max}
              step={5}
              value={settings[slider.key]}
              onChange={event => update(
                slider.key,
                Number(event.target.value),
              )}
            />
          </label>
        ))}
          </div>
        </details>

        {!personal && <>
        <LocalOrbQualitySettings />
        <label className="block space-y-2">
          <span>Qualité graphique</span>
          <select
            className="w-full rounded-md border bg-background p-2"
            value={settings.quality}
            onChange={event => update(
              'quality',
              event.target.value as OrbQuality,
            )}
          >
            <option value="eco">
              Performance — 30 FPS
            </option>
            <option value="normal">
              Équilibré — 30 FPS
            </option>
            <option value="high">
              Élevé — jusqu’à 60 FPS
            </option>
            <option value="ultra">
              Ultra — qualité maximale
            </option>
            <option value="custom">
              Personnalisé
            </option>
          </select>
        </label>

        <details data-orb-settings-section="graphics" className="rounded-lg border p-3">
          <summary className="cursor-pointer select-none font-medium text-sm">
            Paramètres graphiques
          </summary>
          <div className="space-y-3 pt-3">

          {([
            {
              key: 'fps',
              label: 'FPS cibles',
              min: 15,
              max: 60,
              step: 5,
              unit: ' FPS',
            },
            {
              key: 'resolution',
              label: 'Résolution du rendu',
              min: 40,
              max: 100,
              step: 5,
              unit: ' %',
            },
            {
              key: 'bloom',
              label: 'Intensité du bloom',
              min: 0,
              max: 200,
              step: 5,
              unit: ' %',
            },
            {
              key: 'bloomSize',
              label: 'Résolution maximale du bloom',
              min: 320,
              max: 1280,
              step: 160,
              unit: ' px',
            },
          ] as const).map(item => (
            <label
              key={item.key}
              className="block space-y-2"
            >
              <div className="flex justify-between text-sm">
                <span>{item.label}</span>
                <span>
                  {resolveOrbGraphics(settings)[item.key]}
                  {item.unit}
                </span>
              </div>

              <input
                type="range"
                className="w-full accent-primary"
                min={item.min}
                max={item.max}
                step={item.step}
                disabled={settings.quality !== 'custom'}
                value={resolveOrbGraphics(settings)[item.key]}
                onChange={event => update(
                  'graphics',
                  {
                    ...resolveOrbGraphics(settings),
                    [item.key]: Number(event.target.value),
                  },
                )}
              />
            </label>
          ))}

          <p className="text-xs text-muted-foreground">
            Sélectionnez Personnalisé pour modifier
            les paramètres indépendamment.
            Le bloom concerne les modèles GLB en 3D.
          </p>
          </div>
        </details>

        </>}

        {nebulaId && nebulaSettings && (
          <details data-orb-settings-section="effects" className="rounded-lg border p-3">
            <summary className="cursor-pointer select-none font-medium text-sm">
              Effets avancés — {activePack?.manifest.name}
            </summary>
            <div className="space-y-3 pt-3">
            <p className="text-xs text-muted-foreground">
              Pour les modèles compatibles Nebula (Nebula V4, Aurore).
              Les valeurs sont relatives au rendu V3.1 : 100 % = rendu initial.
              Les autres GLB ne sont pas modifiés. Les effets sont mémorisés par orbe.
            </p>
            {([
              ['plasma', 'Intensité du plasma'],
              ['turbulence', 'Turbulences du plasma'],
              ['coreSize', 'Taille du noyau'],
              ['coreLight', 'Luminosité du noyau'],
              ['veilOpacity', 'Opacité des voiles'],
              ['fresnel', 'Intensité des contours Fresnel'],
              ['filamentLight', 'Luminosité des filaments'],
              ['particles', 'Visibilité des particules'],
              ['orbitFlow', 'Vitesse des flux lumineux orbitaux'],
              ['vocalPulse', 'Amplitude des pulsations vocales'],
            ] as const).map(([key, label]) => (
              <label key={key} className="block space-y-2">
                <div className="flex justify-between text-sm">
                  <span>{label}</span><span>{nebulaSettings[key]} %</span>
                </div>
                <input type="range" className="w-full accent-primary"
                  min={0} max={200} step={5} value={nebulaSettings[key]}
                  disabled={settings.renderMode !== '3d'}
                  onChange={event => updateNebula(key, Number(event.target.value))} />
              </label>
            ))}
            <Button variant="outline" size="sm" onClick={() => {
              setSettings(previous => ({
                ...previous,
                nebulaByPack: { ...previous.nebulaByPack, [nebulaId]: { ...DEFAULT_NEBULA_EFFECTS } },
              }));
            }}>Réinitialiser les effets de cette orbe</Button>
            </div>
          </details>
        )}

        {statePackId && stateSettings && (
          <details data-orb-settings-section="states" className="rounded-lg border p-3">
            <summary className="cursor-pointer select-none font-medium text-sm">
              Animations et couleurs par état — {activePack?.manifest.name}
            </summary>
            <div className="space-y-3 pt-3">
            <p className="text-xs text-muted-foreground">
              Pour les images 2D : halo coloré, oscillation, luminosité et pulsations. Pour Nebula 3D : valeurs relatives aux effets généraux.
              Chaque état est enregistré séparément pour cette orbe.
            </p>
            <label className="block space-y-2">
              <span>État à modifier et prévisualiser</span>
              <select className="w-full rounded-md border bg-background p-2" value={preview}
                onChange={event => {
                  setPreviewStartedAt(Date.now());
                  setPreview(event.target.value as typeof preview);
                }}>
                <option value="idle">Repos</option>
                <option value="listening">Écoute</option>
                <option value="thinking">Réflexion</option>
                <option value="speaking">Parole</option>
              </select>
            </label>
            <label className="flex items-center gap-3">
              <input type="checkbox" checked={stateSettings.customColors}
                onChange={event => updateStateProfile({customColors: event.target.checked})} />
              Remplacer les couleurs originales de cet état
            </label>
            <div className="grid grid-cols-2 gap-3">
              {(['primary', 'secondary'] as const).map(key => (
                <label key={key} className="space-y-2 text-sm">
                  <span>{key === 'primary' ? 'Couleur principale' : 'Couleur secondaire'}</span>
                  <input type="color" className="block h-10 w-full" value={stateSettings[key]}
                    disabled={!stateSettings.customColors}
                    onChange={event => updateStateProfile({[key]:event.target.value})} />
                </label>
              ))}
            </div>
            {([
              ['speed','Vitesse de l’animation'],
              ['intensity','Intensité lumineuse'],
              ['movement','Amplitude du mouvement'],
              ['pulse','Pulsations vocales'],
            ] as const).map(([key,label]) => (
              <label key={key} className="block space-y-2">
                <div className="flex justify-between text-sm"><span>{label}</span><span>{stateSettings[key]} %</span></div>
                <input type="range" className="w-full accent-primary" min={0} max={200} step={5}
                  value={stateSettings[key]} onChange={event => updateStateProfile({[key]:Number(event.target.value)})} />
              </label>
            ))}
            <Button variant="outline" size="sm" onClick={() => updateStateProfile(defaultNebulaState(preview))}>
              Réinitialiser cet état
            </Button>
            </div>
          </details>
        )}

        <div className="flex flex-wrap gap-2">
          <Button
            disabled={!dirty}
            onClick={save}
          >
            Enregistrer
          </Button>

          <Button
            variant="outline"
            disabled={!dirty}
            onClick={() => setSettings({ ...saved })}
          >
            Annuler
          </Button>

          <Button
            variant="outline"
            onClick={() => {
              if (personal) {
                void personal.reset();
                return;
              }
              setSettings({
              ...DEFAULT_ORB_THEME,
              ...(settings.nebulaByPack ? { nebulaByPack: settings.nebulaByPack } : {}),
              ...(settings.nebulaStatesByPack ? { nebulaStatesByPack: settings.nebulaStatesByPack } : {}),
            });
            }}
          >
            Réinitialiser
          </Button>
        </div>

      </CardContent>
    </Card>
    {!personal && <OrbPacks settings={saved} />}
    </>
  );
}
