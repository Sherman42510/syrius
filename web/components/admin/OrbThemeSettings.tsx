import { useEffect, useState } from 'react';

import type { MirrorState } from '../../../shared/types';

import {
  ORB_THEMES,
  ORB_THEME_LABELS,
  DEFAULT_ORB_THEME,
  type OrbThemeSettings as Settings,
  type OrbThemeId,
  type OrbQuality,
} from '../../../shared/orb-themes';

import { api } from '../../api';
import type { RunAction } from './types';
import { Button } from '../ui/button';
import { Orb } from '../Orb';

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
}: {
  state: MirrorState;
  run: RunAction;
}) {
  const saved = state.orbTheme ?? DEFAULT_ORB_THEME;

  const [settings, setSettings] = useState<Settings>(
    { ...saved },
  );

  const [preview, setPreview] = useState<
    'idle' | 'listening' | 'thinking' | 'speaking'
  >('idle');

  const [now, setNow] = useState(Date.now());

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

  const dirty =
    JSON.stringify(settings) !== savedKey;

  const save = () => {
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
    <Card>
      <CardHeader>
        <CardTitle>Personnalisation de l’orbe</CardTitle>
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
                    startedAt: now - 1000,
                    endsAt: null,
                  }
            }
            now={now}
            presence="aware"
            orbTheme={settings}
          />
        </div>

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
              onClick={() => setPreview(id)}
            >
              {label}
            </Button>
          ))}
        </div>

        <label className="block space-y-2">
          <span>Style de l’orbe</span>
          <select
            className="w-full rounded-md border bg-background p-2"
            value={settings.theme}
            onChange={event => update(
              'theme',
              event.target.value as OrbThemeId,
            )}
          >
            {ORB_THEMES.map(theme => (
              <option key={theme} value={theme}>
                {ORB_THEME_LABELS[theme]}
              </option>
            ))}
          </select>
        </label>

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
            <option value="2d">
              2D — Économique
            </option>
            <option value="3d">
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
          Basculement automatique en 2D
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
              Économique — 15 FPS
            </option>
            <option value="normal">
              Normale — 30 FPS
            </option>
            <option value="high">
              Haute — jusqu’à 60 FPS
            </option>
          </select>
        </label>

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
            onClick={() => setSettings({
              ...DEFAULT_ORB_THEME,
            })}
          >
            Réinitialiser
          </Button>
        </div>

      </CardContent>
    </Card>
  );
}
