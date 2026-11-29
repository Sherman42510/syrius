import { registerOrbTheme } from './registry';

import { energyTheme } from './energy';
import { jarvisTheme } from './jarvis';
import { galaxyTheme } from './galaxy';
import { waveTheme } from './wave';
import { starTheme } from './star';
import { crystalTheme } from './crystal';

registerOrbTheme(energyTheme);
registerOrbTheme(jarvisTheme);
registerOrbTheme(galaxyTheme);
registerOrbTheme(waveTheme);
registerOrbTheme(starTheme);
registerOrbTheme(crystalTheme);

export {
  getOrbTheme,
  getRegisteredOrbThemes,
} from './registry';
