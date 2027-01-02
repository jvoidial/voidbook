// One place for the version the UI shows. Reading it from app.json means the
// Settings row cannot drift from the build, which it did while it hardcoded
// "sqawk v1.0.0" across every release.
import { expo } from '../../app.json';

export const APP_VERSION = expo?.version || '0.0.0';
export const BUILD_NUMBER = String(
  expo?.android?.versionCode ?? expo?.ios?.buildNumber ?? '0',
);
