import { useEffect, useState } from 'react';

import type { OrbGlbInfo } from '../../../server/orb-glb';

import { api } from '../../api';
import { Button } from '../ui/button';

export function OrbGlbImport({
  onImported,
  selectedFile,
}: {
  onImported: () => Promise<void>;
  selectedFile?: File | null;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [info, setInfo] = useState<OrbGlbInfo | null>(null);
  const [name, setName] = useState('');
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  async function inspect(selected: File) {
    setBusy(true);
    setError('');
    setMessage('');
    setInfo(null);
    setFile(null);

    try {
      const header = new Uint8Array(
        await selected.slice(0, 4).arrayBuffer()
      );

      if (
        header[0] !== 103 ||
        header[1] !== 108 ||
        header[2] !== 84 ||
        header[3] !== 70
      ) {
        throw new Error('Signature GLB invalide.');
      }

      if (selected.size > 20 * 1024 * 1024) {
        throw new Error('Taille maximale : 20 Mo.');
      }

      const result =
        await api.inspectOrbGlb(selected);

      const title =
        selected.name.replace(/\.glb$/i, '');

      const identifier = title
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 60);

      setName(title.slice(0, 80));

      setId(
        'orb-' + (identifier || 'modele')
      );

      setFile(selected);
      setInfo(result);

    } catch (e) {
      setError(
        e instanceof Error ? e.message : String(e)
      );
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    if (selectedFile) {
      void inspect(selectedFile);
    } else {
      setFile(null);
      setInfo(null);
    }
  }, [selectedFile]);

  async function install() {
    if (!file || !info) return;

    setBusy(true);
    setError('');
    setMessage('');

    try {
      await api.importOrbGlb(file, id, name);

      setFile(null);
      setInfo(null);
      setName('');
      setId('');

      await onImported();

      setMessage(
        'Modele GLB importe dans la bibliotheque.'
      );

    } catch (e) {
      setError(
        e instanceof Error ? e.message : String(e)
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="rounded-lg border p-4 space-y-4">

      <div className="font-medium">
        Importer un modèle 3D
      </div>

      <p className="text-xs text-muted-foreground">
        Format GLB 2.0 autonome, 20 Mo maximum.
      </p>



      {busy && (
        <p className="text-sm">
          Traitement en cours…
        </p>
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

      {info && file && (
        <div className="space-y-4">

          <div className="font-medium">
            {file.name}
          </div>

          <div className="grid grid-cols-2 gap-2 text-sm">

            <span>Format</span>
            <span>GLB {info.version}.0</span>

            <span>Taille</span>
            <span>
              {(info.bytes / 1024 / 1024).toFixed(2)} Mo
            </span>

            <span>Maillages</span>
            <span>{info.meshes}</span>

            <span>Matériaux</span>
            <span>{info.materials}</span>

            <span>Textures</span>
            <span>{info.textures}</span>

            <span>Animations</span>
            <span>{info.animations.length}</span>

          </div>

          {info.animations.length > 0 && (
            <div className="space-y-2">

              <div className="text-sm font-medium">
                Animations détectées
              </div>

              {info.animations.map((animation, index) => (
                <div
                  key={index}
                  className="rounded border p-2 text-sm"
                >
                  {animation}
                </div>
              ))}

            </div>
          )}

          <label className="block space-y-2">
            <span className="text-sm">
              Nom de l’orbe
            </span>

            <input
              className="w-full rounded border bg-background p-2"
              value={name}
              maxLength={80}
              disabled={busy}
              onChange={event => setName(
                event.target.value
              )}
            />
          </label>

          <label className="block space-y-2">
            <span className="text-sm">
              Identifiant du pack
            </span>

            <input
              className="w-full rounded border bg-background p-2"
              value={id}
              maxLength={64}
              disabled={busy}
              onChange={event => setId(
                event.target.value
              )}
            />
          </label>

          <div className="flex flex-wrap gap-2">

            <Button
              disabled={
                busy ||
                !name.trim() ||
                !/^[a-z0-9][a-z0-9-]{2,63}$/.test(id) ||
                id === 'original'
              }
              onClick={() => void install()}
            >
              Installer le modèle
            </Button>

            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                setFile(null);
                setInfo(null);
              }}
            >
              Annuler
            </Button>

          </div>

        </div>
      )}

    </div>
  );
}
