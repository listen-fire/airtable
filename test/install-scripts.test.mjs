// node --test 'test/*.test.mjs'
// The packages whose install scripts run are the ones the root package.json names in pnpm.onlyBuiltDependencies, and no install in this
// repository turns install scripts off for every package (that would stop a named package building).

import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const tracked = () => execFileSync('git', ['ls-files', '-z'], { cwd: root }).toString('utf8').split('\0').filter(Boolean);
const code = (text) => text.split('\n').filter((line) => !/^\s*(#|\/\/|\*)/.test(line)).join('\n');

test('the root package.json names the packages whose install scripts run, as a list (empty when none)', () => {
  const list = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).pnpm?.onlyBuiltDependencies;
  assert.ok(Array.isArray(list) && list.every((name) => typeof name === 'string'), 'pnpm.onlyBuiltDependencies is a list of package names');
});

test('no pnpm install of this repository passes --ignore-scripts', () => {
  const offenders = tracked().filter((file) => !file.startsWith('test/') && !file.endsWith('.md') && /pnpm install[^\n]*--ignore-scripts/.test(code(fs.readFileSync(path.join(root, file), 'utf8'))));
  assert.deepEqual(offenders, []);
});

// The move writes each package with the reason its install script runs: "name (reason); name (reason)." or "none.".
test('publish.yml says, on its one line for it, the packages the root package.json names (the move rewrites that line for each module)', () => {
  const list = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')).pnpm.onlyBuiltDependencies;
  const lines = fs.readFileSync(path.join(root, '.github/workflows/publish.yml'), 'utf8').split('\n').filter((line) => line.startsWith('# The packages it names: '));
  assert.equal(lines.length, 1);
  const said = lines[0].slice('# The packages it names: '.length);
  assert.ok(said.endsWith('.'), 'the line ends with a full stop');
  const names = said === 'none.' ? [] : said.slice(0, -1).split('; ').map((each) => {
    const named = /^(\S+) \((.+)\)$/.exec(each);
    assert.ok(named, `"${each}" is a package name and, in brackets, why its install script runs`);
    return named[1];
  });
  assert.deepEqual(names, list);
});
