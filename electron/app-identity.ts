import { ProfileCatalog, startupProfile } from './profiles/catalog';
import { app } from 'electron';
import * as fs from 'fs';
import * as path from 'path';

/** Keep settings and Chromium storage in the profile used before the rename. */
const explicitProfile = app.commandLine.getSwitchValue('user-data-dir');
const legacyNames = app.isPackaged ? ['Forge', 'forge'] : ['forge', 'Forge'];
const legacyProfiles = legacyNames.map((name) => path.join(app.getPath('appData'), name));
const root = explicitProfile
  ? path.resolve(explicitProfile)
  : legacyProfiles.find((candidate) => fs.existsSync(candidate)) ?? legacyProfiles[0];

fs.mkdirSync(root, { recursive: true });
export const profileCatalog = new ProfileCatalog(root);
function selectProfile() {
  try { return profileCatalog.select(startupProfile(process.argv.slice(1))); }
  catch (error) {
    console.error('Forge Code · Perfil inválido.', error instanceof Error ? error.message : 'No se pudo iniciar.');
    process.exit(1);
  }
}
export const activeProfile = selectProfile();
const profile = profileCatalog.directory(activeProfile.id);
if (activeProfile.id !== 'default') {
  app.commandLine.removeSwitch('user-data-dir');
  app.commandLine.appendSwitch('user-data-dir', profile);
}
app.setPath('userData', profile);
app.setPath('sessionData', profile);
app.setName('Forge Code');
