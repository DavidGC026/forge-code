import path from 'node:path';
import { app } from 'electron';
import { ProfileConfig } from './profile-config';

export const profileConfig = new ProfileConfig(() => path.join(app.getPath('userData'), 'forge-config.json'));
export const loadConfig = profileConfig.read;
export const saveConfig = profileConfig.write;
