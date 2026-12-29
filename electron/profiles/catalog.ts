import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

import type { Profile } from './protocol';

const primary: Profile = { id: 'default', name: 'Predeterminado' };
const pattern = /^p-[0-9a-f]{32}$/;
const marker = 'profile.json';

export function profileName(value: unknown) {
  const clean = typeof value === 'string' ? value.normalize('NFKC').trim() : '';
  if (!clean || clean.length > 48 || !/^[\p{L}\p{N}][\p{L}\p{M}\p{N} ._()-]*$/u.test(clean))
    throw new Error('Escribe un nombre de hasta 48 caracteres que comience con una letra o un número.');
  return clean.replace(/ +/g, ' ');
}

function identifier(name: string) {
  const folded = name.toLowerCase();
  if (folded === 'default' || folded === primary.name.toLowerCase()) return primary.id;
  return 'p-' + createHash('sha256').update(folded).digest('hex').slice(0, 32);
}

export function startupProfile(argv: string[]) {
  const i = argv.findIndex(arg => arg === '--profile' || arg.startsWith('--profile='));
  if (i < 0 || (argv.includes('--') && argv.indexOf('--') < i)) return;
  return profileName(argv[i] === '--profile' ? argv[i + 1] : argv[i].slice('--profile='.length));
}

/** Each directory owns a complete Electron profile. The legacy root is
 * always the default. A name is display data and never part of a path. */
export class ProfileCatalog {
  private parent: string;
  constructor(readonly root: string) {
    this.parent = path.join(root, 'forge-profiles');
  }

  private inPlace(directory: string) {
    return fs.lstatSync(directory).isDirectory() &&
      fs.realpathSync(directory) === path.join(fs.realpathSync(path.dirname(directory)), path.basename(directory));
  }

  private ensureParent() {
    if (!fs.existsSync(this.parent)) fs.mkdirSync(this.parent, { recursive: true, mode: 0o700 });
    if (!this.inPlace(this.parent)) throw new Error('No se puede usar la carpeta de perfiles.');
  }

  find(id: string): Profile {
    if (id === primary.id) return primary;
    try {
      if (typeof id === 'string' && pattern.test(id) && this.inPlace(this.parent)) {
        const directory = path.join(this.parent, id);
        if (this.inPlace(directory)) {
          const file = path.join(directory, marker);
          const stat = fs.lstatSync(file);
          if (stat.isFile() && stat.size < 2048) {
            const name = profileName(JSON.parse(fs.readFileSync(file, 'utf8')).name);
            if (identifier(name) === id) return { id, name };
          }
        }
      }
    } catch { /* invalid, missing or outside the profile root */ }
    throw new Error('El perfil no existe o su carpeta dejó de ser válida.');
  }

  list() {
    const result: Profile[] = [];
    if (fs.existsSync(this.parent) && this.inPlace(this.parent)) {
      for (const id of fs.readdirSync(this.parent).filter(name => pattern.test(name)).slice(0, 256)) {
        try { result.push(this.find(id)); } catch { /* skip incomplete profiles */ }
      }
    }
    return [primary, ...result.sort((a, b) => a.name.localeCompare(b.name, 'es'))];
  }

  create(value: string) {
    const name = profileName(value);
    const id = identifier(name);
    if (id === primary.id) throw new Error('El perfil predeterminado ya existe.');
    this.ensureParent();
    const directory = path.join(this.parent, id);
    if (fs.existsSync(directory)) throw new Error('Ya existe un perfil con ese nombre.');
    if (this.list().length >= 65) throw new Error('Se alcanzó el límite de 64 perfiles adicionales.');
    const temp = fs.mkdtempSync(path.join(this.parent, '.creating-'));
    try {
      fs.writeFileSync(path.join(temp, marker), JSON.stringify({ name }), { flag: 'wx', mode: 0o600 });
      fs.renameSync(temp, directory);
    } catch (err) {
      fs.rmSync(temp, { recursive: true, force: true });
      throw err;
    }
    return { id, name };
  }

  select(name?: string) {
    if (name === undefined) return primary;
    const id = identifier(profileName(name));
    if (id === primary.id) return primary;
    this.ensureParent();
    if (fs.existsSync(path.join(this.parent, id))) return this.find(id);
    return this.create(name);
  }

  directory(id: string) {
    const profile = this.find(id);
    return profile.id === primary.id ? this.root : path.join(this.parent, profile.id);
  }
}
