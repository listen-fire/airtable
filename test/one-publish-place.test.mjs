// node --test 'test/*.test.mjs'
// Every route to npm goes through scripts/publish-module.sh, and every push to a registry through
// scripts/push-component.sh: no other file of this repository, and no package.json script, names a command that
// publishes or stages.

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
// npm publish, npm stage (publish), pnpm publish and yarn (npm) publish.
const STAGES_ON_NPM = /\b(?:npm\s+(?:stage\b|publish\b)|pnpm\b[^\n]*\spublish\b|yarn\s+(?:npm\s+)?publish\b)/;
// listen-fire's push to a registry, unless it is a dry run.
const PUSHES_TO_A_REGISTRY = /\bmodules\s+publish\s+\S*modules\/(?![^\n]*--dry-run)/;
const PUBLISHES = new RegExp(`${STAGES_ON_NPM.source}|${PUSHES_TO_A_REGISTRY.source}`);
// A comment line names commands it does not run.
const code = (text) => text.split('\n').filter((line) => !/^\s*(#|\/\/|\*)/.test(line)).join('\n');
// Pages say how a release works, and these tests name the commands they look for.
const notCode = (file) => file.endsWith('.md') || file.startsWith('test/');

export function filesThatPublish(folder, publishes = PUBLISHES) {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: folder }).toString('utf8').split('\0').filter(Boolean);
  return tracked.filter((file) => !notCode(file) && fs.existsSync(path.join(folder, file)) && publishes.test(code(fs.readFileSync(path.join(folder, file), 'utf8'))));
}

/** Each package.json script entry that names a publish, itself or through a file of this repository it runs. */
export function scriptsThatPublish(folder) {
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: folder }).toString('utf8').split('\0').filter(Boolean);
  const found = [];
  for (const file of tracked.filter((name) => path.basename(name) === 'package.json')) {
    const scripts = JSON.parse(fs.readFileSync(path.join(folder, file), 'utf8')).scripts ?? {};
    for (const [name, command] of Object.entries(scripts)) {
      if (PUBLISHES.test(command)) found.push(`${file} scripts.${name}`);
      for (const word of command.split(/\s+/)) {
        const named = path.resolve(folder, path.dirname(file), word);
        if (!named.startsWith(`${folder}${path.sep}`) || !fs.existsSync(named) || !fs.statSync(named).isFile()) continue;
        const relative = path.relative(folder, named);
        if (relative !== 'scripts/publish-module.sh' && PUBLISHES.test(code(fs.readFileSync(named, 'utf8')))) found.push(`${file} scripts.${name} (through ${relative})`);
      }
    }
  }
  return found;
}

test('scripts/publish-module.sh is the one file that stages on npm, and scripts/push-component.sh the one that pushes to a registry', () => {
  assert.deepEqual(filesThatPublish(root, STAGES_ON_NPM), ['scripts/publish-module.sh']);
  assert.deepEqual(filesThatPublish(root, PUSHES_TO_A_REGISTRY), ['scripts/push-component.sh']);
  assert.deepEqual(filesThatPublish(root), ['scripts/publish-module.sh', 'scripts/push-component.sh']);
});

test('the root package.json releases through scripts/publish-module.sh, and no package.json script publishes any other way', () => {
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).scripts.release, 'scripts/publish-module.sh');
  assert.deepEqual(scriptsThatPublish(root), []);
});

test('the reader finds a publish planted in a script entry, in a file an entry runs, and in a workflow', () => {
  for (const planted of ['npm publish', 'npm stage publish x.tgz', 'pnpm --filter x publish', 'yarn npm publish', 'listen-fire modules publish modules/x --to y']) assert.match(planted, PUBLISHES, planted);
  for (const harmless of ['listen-fire modules publish modules/x --dry-run --to y', 'npm publishing guide', 'scripts/publish-module.sh']) assert.doesNotMatch(harmless, PUBLISHES, harmless);
});
