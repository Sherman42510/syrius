import { OrbGlbImport } from './OrbGlbImport';
import { useEffect, useRef, useState } from 'react';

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

export function OrbPacks() {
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

  async function exportPack(pack: InstalledOrbPack) {
    await execute(async () => {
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

        <OrbGlbImport onImported={refresh} />

        <input
          ref={inputRef}
          type="file"
          accept=".json,application/json"
          className="hidden"
          onChange={event => {
            const file = event.target.files?.[0];
            if (file) void importFile(file);
          }}
        />

        <Button
          disabled={busy || !loaded}
          onClick={() => inputRef.current?.click()}
        >
          Importer une orbe
        </Button>

        <p className="text-xs text-muted-foreground">
          Import de configurations JSON. Archives ZIP prochainement.
        </p>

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
              <div className="font-medium">
                {manifest.name}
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
                  Exporter
                </Button>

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
            </div>
          );
        })}

        {loaded && view.packs.length === 0 && (
          <p className="text-sm text-muted-foreground">
            Aucun pack personnalisé installé.
          </p>
        )}

        <p className="text-xs text-muted-foreground">
          Version de développement : la sélection des
          packs est enregistrée, mais leur rendu graphique
          n’est pas encore raccordé.
        </p>

      </CardContent>
    </Card>
  );
}
