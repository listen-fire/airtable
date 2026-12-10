#!/usr/bin/env node
// Prints one field of a module's package.json, for the shell scripts and
// publish.yml. The folder reaches it as an argument, never inside code text,
// and it refuses a folder name or a component path that a shell or a
// workflow could misread.
//
//   node scripts/read-module.mjs <module folder> <field>
//
// The fields:
//   name        lf.name, such as @lf/airtable
//   version     version
//   package     name, the npm package's name
//   component   lf.component, a .wasm file directly in dist/
//   private     true when package.json says "private": true, else false
//   npm-tag     publishConfig.tag, else latest
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const fail = (message) => {
  console.error(message);
  process.exit(1);
};

const [given, field] = process.argv.slice(2);
if (given === undefined || field === undefined) {
  console.error('usage: node scripts/read-module.mjs <module folder> <name|version|package|component|private|npm-tag>');
  process.exit(2);
}
// Both sides as real paths: a shell's path can pass through a link, as macOS's /var does to /private/var.
const folder = existsSync(given) ? realpathSync(given) : resolve(given);
const name = basename(folder);
if (!/^[a-z0-9][a-z0-9-]*$/.test(name)) {
  fail(`Expected a module folder named with lower case letters, digits and -, starting with a letter or digit; found ${JSON.stringify(name)}.`);
}
if (dirname(folder) !== join(root, 'modules') || !existsSync(join(folder, 'package.json'))) {
  fail(`Expected a module folder with a package.json in ${join(root, 'modules')}; found ${given}.`);
}
const manifest = JSON.parse(readFileSync(join(folder, 'package.json'), 'utf8'));
const where = `modules/${name}/package.json`;
const text = (value, path) => {
  if (typeof value !== 'string' || value === '' || /[\r\n]/.test(value)) {
    fail(`Expected ${where} to give ${path} as one line of text; found ${JSON.stringify(value)}.`);
  }
  return value;
};

switch (field) {
  case 'name':
    console.log(text(manifest.lf?.name, 'lf.name'));
    break;
  case 'version':
    console.log(text(manifest.version, 'version'));
    break;
  case 'package':
    console.log(text(manifest.name, 'name'));
    break;
  case 'component': {
    const component = text(manifest.lf?.component, 'lf.component');
    if (!/^dist\/[A-Za-z0-9_][A-Za-z0-9._-]*\.wasm$/.test(component)) {
      fail(`Expected ${where} to give lf.component as a .wasm file directly in dist/, such as dist/${name}.wasm; found ${JSON.stringify(component)}.`);
    }
    console.log(component);
    break;
  }
  case 'private':
    console.log(manifest.private === true ? 'true' : 'false');
    break;
  case 'npm-tag':
    console.log(text(manifest.publishConfig?.tag ?? 'latest', 'publishConfig.tag'));
    break;
  default:
    fail(`Expected a field: name, version, package, component, private or npm-tag; found ${JSON.stringify(field)}.`);
}
