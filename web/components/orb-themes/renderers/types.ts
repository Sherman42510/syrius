import type { Group } from 'three';
import type { OrbThemeSettings } from '../../../../shared/orb-themes';

export interface OrbRenderFrame {
  time: number;
  delta: number;

  primaryColor: string;
  secondaryColor: string;

  energy: number;
  speech: number;
  microphone: number;

  awake: number;
  offline: number;

  listening: number;
  thinking: number;
  speaking: number;

  webSearchActive: boolean;
  reducedMotion: boolean;

  settings: OrbThemeSettings;
}

export interface OrbRenderer3D {
  group: Group;
  update(frame: OrbRenderFrame): void;
  dispose(): void;
}

export interface OrbRenderer2D {
  render(
    context: CanvasRenderingContext2D,
    width: number,
    height: number,
    frame: OrbRenderFrame,
  ): void;

  dispose(): void;
}
