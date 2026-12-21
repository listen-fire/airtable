// node --test 'test/*.test.mjs'
// The release workflow (.github/workflows/publish.yml): the push-component and publish jobs' own commands, run as
// each job runs them against stand ins, and what the workflow's text gives each job.

import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import { parseWorkflow } from '../scripts/workflow-yaml.mjs';
import { entriesOfFolder, rawTarball } from './npm-form-tar.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const workflowFile = path.join(root, '.github/workflows/publish.yml');
const workflow = () => parseWorkflow(fs.readFileSync(workflowFile, 'utf8'));
const gitEnv = {
  GIT_AUTHOR_NAME: 'Test',
  GIT_AUTHOR_EMAIL: 'test@example.invalid',
  GIT_COMMITTER_NAME: 'Test',
  GIT_COMMITTER_EMAIL: 'test@example.invalid',
  GIT_CONFIG_GLOBAL: '/dev/null',
  GIT_CONFIG_SYSTEM: '/dev/null',
};
const MODULE = 'airtable';
const FOLDER = `modules/${MODULE}`;
const TAG = `${MODULE}-v${JSON.parse(fs.readFileSync(path.join(root, FOLDER, 'package.json'), 'utf8')).version}`;
// What a stand in for a downloader or a package manager does: record its call and fail.
const REFUSING = ['curl', 'wget', 'sh', 'pnpm', 'npx', 'corepack', 'yarn', 'listen-fire', 'docker', 'oras'];

const sha512 = (file) => `sha512-${crypto.createHash('sha512').update(fs.readFileSync(file)).digest('base64')}`;
const sha256 = (file) => `sha256:${crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`;
const PUBLISH_TO = JSON.parse(fs.readFileSync(path.join(root, FOLDER, 'package.json'), 'utf8')).publishTo;
// The checksum of the release the listen-fire stand in gives, as `modules publish --json` gives it in digest.
const DIGEST = `sha256:${'d'.repeat(64)}`;

/**
 * A checkout of this repository as the push-component and publish jobs have it once their `uses:` steps ran: the tag's commit on
 * origin/main, and the files the verify job handed on. With `installer`, curl and sh stand in for listen-fire's installer: curl
 * writes an installer stand in where it is told, and sh runs it, which puts a listen-fire stand in under the prefix it is given. That
 * stand in answers --version, `modules publish` (or, with TOOL_MODE=exists, says the registry has the version), `init` and `add`.
 */
function publishJobCheckout({ installer = false, planted = {} } = {}) {
  const scratch = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'publish-job-')));
  const checkout = path.join(scratch, 'checkout');
  const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: root, env: { ...process.env, ...gitEnv } }).toString('utf8').split('\0').filter(Boolean);
  for (const file of tracked) {
    if (!fs.existsSync(path.join(root, file))) continue;
    fs.mkdirSync(path.dirname(path.join(checkout, file)), { recursive: true });
    fs.copyFileSync(path.join(root, file), path.join(checkout, file));
    fs.chmodSync(path.join(checkout, file), fs.statSync(path.join(root, file)).mode & 0o777);
  }
  // The template's programs.json names no release; a module's repository names one (the export writes it).
  const programs = path.join(checkout, 'programs.json');
  fs.writeFileSync(programs, `${JSON.stringify({ ...JSON.parse(fs.readFileSync(programs, 'utf8')), newest: '0.18.0', tooling: '0.18.0' }, null, 2)}\n`);
  const git = (...args) => execFileSync('git', args, { cwd: checkout, env: { ...process.env, ...gitEnv }, stdio: 'pipe' }).toString('utf8').trim();
  git('init', '-q');
  git('add', '-A');
  git('commit', '-qm', 'the tagged commit');
  git('update-ref', 'refs/remotes/origin/main', 'HEAD');
  git('tag', TAG);
  const head = git('rev-parse', 'HEAD');

  // The files the verify job handed on, as its artifact holds them: the component, and the npm tarball that carries it, with their record.
  // A job's download step puts them where its `path:` says (runPublishJob); `planted` adds files to the artifact.
  const artifact = path.join(scratch, 'artifact');
  const component = path.join(artifact, FOLDER, 'dist', `${MODULE}.wasm`);
  fs.mkdirSync(path.dirname(component), { recursive: true });
  fs.writeFileSync(component, Buffer.from('\0asm stand in for the component the verify job built\n'));
  const packed = path.join(scratch, 'packed', 'package');
  fs.mkdirSync(path.join(packed, 'dist'), { recursive: true });
  fs.copyFileSync(component, path.join(packed, 'dist', `${MODULE}.wasm`));
  fs.writeFileSync(path.join(packed, 'package.json'), '{"name":"@listen-fire/airtable"}\n');
  fs.mkdirSync(path.join(artifact, '.checked'));
  const tarball = path.join(artifact, '.checked', `${MODULE}.tgz`);
  // The form npm pack and pnpm pack write: the strict reader refuses any other header (bsdtar's, for one).
  fs.writeFileSync(tarball, rawTarball(entriesOfFolder(path.dirname(packed), 'package')));
  fs.writeFileSync(path.join(artifact, '.checked', `${MODULE}.sha256`), `${sha256(component)}  ${FOLDER}/dist/${MODULE}.wasm\n${sha256(tarball)}  .checked/${MODULE}.tgz\n`);

  // Stand ins on PATH, ahead of the real programs; each records its call in one log.
  const bin = path.join(scratch, 'bin');
  const log = path.join(scratch, 'calls.log');
  fs.mkdirSync(bin);
  const record = `printf '%s' "$(basename "$0")" >>'${log}'; for a in "$@"; do printf ' %s' "$a" >>'${log}'; done; printf '\\n' >>'${log}'`;
  for (const name of REFUSING) fs.writeFileSync(path.join(bin, name), `#!/bin/bash\n${record}\nexit 1\n`, { mode: 0o755 });
  if (installer) {
    const tool = `#!/bin/bash
${record}
case "$1 $2" in
  "--version ") echo "listen-fire 0.18.0" ;;
  "modules publish")
    if [ "$TOOL_MODE" = exists ]; then echo '{"error":"@lf/airtable is already published at this version","code":"PUBLISH_VERSION_EXISTS"}'; exit 1; fi
    echo '{"address":"ghcr.io/listen-fire/modules/airtable@stand-in","checksum":"${sha256(component)}","digest":"${DIGEST}"}' ;;
  "init project") mkdir project ;;
  add*) echo '{"modules":{"@lf/airtable":{"version":"'"${TAG.replace(/^.*-v/, '')}"'","checksum":"${sha256(component)}","digest":"${DIGEST}"}}}' > lf.lock ;;
  *) exit 1 ;;
esac
`;
    const installerText = `#!/bin/bash\nmkdir -p "$LF_PREFIX/bin"\ncat > "$LF_PREFIX/bin/listen-fire" <<'TOOL'\n${tool}TOOL\nchmod 755 "$LF_PREFIX/bin/listen-fire"\n`;
    fs.writeFileSync(path.join(scratch, 'installer.sh'), installerText);
    fs.writeFileSync(path.join(bin, 'curl'), `#!/bin/bash\n${record}\nwhile [ $# -gt 0 ]; do [ "$1" = -o ] && cp '${path.join(scratch, 'installer.sh')}' "$2"; shift; done\n`, { mode: 0o755 });
    fs.writeFileSync(path.join(bin, 'sh'), `#!/bin/bash\n${record}\nexec /bin/bash "$@"\n`, { mode: 0o755 });
  }
  fs.writeFileSync(path.join(bin, 'npm'), `#!/bin/bash\n${record}\ncase "$1" in\n  --version) echo 11.21.3 ;;\n  stage) exit 0 ;;\n  *) exit 1 ;;\nesac\n`, { mode: 0o755 });
  const home = path.join(scratch, 'home');
  fs.mkdirSync(home);
  fs.writeFileSync(path.join(home, '.npmrc'), 'registry=http://127.0.0.1:9/\nproxy=http://127.0.0.1:9/\nhttps-proxy=http://127.0.0.1:9/\n');
  for (const [file, text] of Object.entries(planted)) {
    fs.mkdirSync(path.dirname(path.join(artifact, file)), { recursive: true });
    fs.writeFileSync(path.join(artifact, file), text.replaceAll('$LOG', log), { mode: 0o755 });
  }
  return { scratch, checkout, head, artifact, component, tarball, bin, log, home, runnerTemp: path.join(scratch, 'runner-temp') };
}

/** A download-artifact step, as the action does it: the artifact's files under the step's `path:` (the checkout when it names none). */
function download(place, step) {
  const named = step.with?.path;
  const to = named === undefined ? place.checkout : path.resolve(place.checkout, named.replace('${{ runner.temp }}', place.runnerTemp));
  fs.cpSync(place.artifact, to, { recursive: true });
}

/**
 * Runs every `run:` step of a job (publish by default), in order, as GitHub runs it (bash -eo pipefail, the job's and the step's env,
 * the workflow's env), until one fails. `uses:` steps are what publishJobCheckout already did. LF_PROGRAMS and the machine's own
 * environment are not passed; `env` adds to what the steps get, as a stand in's setting.
 */
function runPublishJob(place, { job: jobName = 'publish', npmOnly = false, handedOn = {}, env: extra = {} } = {}) {
  const document = workflow();
  const job = document.jobs[jobName];
  assert.ok(job, `Expected publish.yml to have a job named ${jobName}`);
  const outputs = { folder: FOLDER, component_sha512: sha512(place.component), npm_sha512: sha512(place.tarball), ...handedOn };
  const stepOutputs = {};
  const value = (expression) => {
    const output = /^needs\.[\w-]+\.outputs\.([\w-]+)$/.exec(expression);
    if (output) return outputs[output[1]] ?? '';
    const own = /^steps\.([\w-]+)\.outputs\.([\w-]+)$/.exec(expression);
    if (own) return stepOutputs[own[1]]?.[own[2]] ?? '';
    const known = {
      "inputs.npm_only && 'true' || 'false'": npmOnly ? 'true' : 'false',
      'secrets.GITHUB_TOKEN': 'stand-in-token',
      'github.event.repository.default_branch': 'main',
      'vars.LF_OFFLINE_PROOF': '',
    };
    if (expression in known) return known[expression];
    throw new Error(`the test has no value for \${{ ${expression} }} in the ${jobName} job; give it one`);
  };
  const resolve = (env = {}) => Object.fromEntries(Object.entries(env).map(([key, text]) => [key, String(text).replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, expression) => value(expression))]));
  const base = {
    PATH: `${place.bin}:${path.dirname(process.execPath)}:/usr/bin:/bin`,
    HOME: place.home,
    TMPDIR: place.scratch,
    npm_config_userconfig: path.join(place.home, '.npmrc'),
    npm_config_globalconfig: path.join(place.home, 'global.npmrc'),
    npm_config_cache: path.join(place.scratch, 'npm-cache'),
    GITHUB_ACTIONS: 'true',
    GITHUB_REF_TYPE: 'tag',
    GITHUB_REF_NAME: TAG,
    GITHUB_SHA: place.head,
    GITHUB_OUTPUT: path.join(place.scratch, 'github-output'),
    RUNNER_TEMP: place.runnerTemp,
    ...gitEnv,
    ...extra,
  };
  // Each run is a fresh runner: a checkout with none of the handed files, and an empty runner.temp.
  for (const left of [path.join(place.checkout, '.checked'), path.join(place.checkout, FOLDER, 'dist'), place.runnerTemp]) fs.rmSync(left, { recursive: true, force: true });
  fs.mkdirSync(place.runnerTemp);
  const ran = [];
  for (const step of job.steps) {
    if (step.uses?.startsWith('actions/download-artifact@')) download(place, step);
    if (step.run === undefined) continue;
    const env = { ...base, ...resolve(document.env), ...resolve(job.env), ...resolve(step.env) };
    fs.writeFileSync(base.GITHUB_OUTPUT, '');
    const result = spawnSync('/bin/bash', ['--noprofile', '--norc', '-eo', 'pipefail', '-c', step.run], { cwd: place.checkout, env, encoding: 'utf8' });
    ran.push({ name: step.name ?? step.run.split('\n')[0], status: result.status, output: `${result.stdout}${result.stderr}` });
    if (step.id) stepOutputs[step.id] = Object.fromEntries(fs.readFileSync(base.GITHUB_OUTPUT, 'utf8').split('\n').filter(Boolean).map((line) => [line.slice(0, line.indexOf('=')), line.slice(line.indexOf('=') + 1)]));
    if (result.status !== 0) break;
  }
  const calls = fs.existsSync(place.log) ? fs.readFileSync(place.log, 'utf8').split('\n').filter(Boolean) : [];
  const handed = Object.fromEntries(Object.entries(job.outputs ?? {}).map(([key, text]) => [key, String(text).replace(/\$\{\{\s*(.*?)\s*\}\}/g, (_, expression) => value(expression))]));
  return { ran, calls, failed: ran.find((step) => step.status !== 0), handed };
}

const stageCall = (place) => `npm stage publish ${path.join(place.checkout, '.checked', `${MODULE}.tgz`)} --access public --tag latest --ignore-scripts`;
const shown = ({ ran, calls }) => `calls: ${JSON.stringify(calls, null, 2)}\nsteps: ${ran.map((step) => `\n--- ${step.name} (exit ${step.status})\n${step.output.split('\n').slice(-12).join('\n')}`).join('')}`;

test('the publish job, run as the job runs it under npm_only, makes no call but npm --version and the one stage', () => {
  const place = publishJobCheckout();
  const result = runPublishJob(place, { npmOnly: true });
  assert.deepEqual(result.calls, ['npm --version', stageCall(place)], shown(result));
  assert.equal(result.failed, undefined, shown(result));
  assert.equal(fs.existsSync(path.join(place.checkout, '.programs')), false, 'Expected no listen-fire installed into .programs');
});

test('the publish job refuses an npm tarball whose sha512 is not the one the verify job handed on, before any stage', () => {
  const place = publishJobCheckout();
  const other = `sha512-${crypto.createHash('sha512').update('another file').digest('base64')}`;
  const result = runPublishJob(place, { npmOnly: true, handedOn: { npm_sha512: other } });
  assert.ok(result.failed, `Expected the publish job to fail; ${shown(result)}`);
  assert.match(result.failed.output, new RegExp(`\\.checked/${MODULE}\\.tgz.*${other.replace(/[+/]/g, '\\$&')}`), shown(result));
  assert.equal(result.calls.some((call) => call.startsWith('npm stage')), false, shown(result));
  assert.deepEqual(result.calls.filter((call) => !call.startsWith('npm ')), [], shown(result));
});

test('the publish job refuses a component whose sha512 is not the one the verify job handed on, before anything is published', () => {
  const place = publishJobCheckout();
  const other = `sha512-${crypto.createHash('sha512').update('another component').digest('base64')}`;
  const result = runPublishJob(place, { handedOn: { component_sha512: other } });
  assert.ok(result.failed, `Expected the publish job to fail; ${shown(result)}`);
  assert.match(result.failed.output, /Nothing was published/, shown(result));
  assert.deepEqual(result.calls, [], shown(result));
});

// The publish job of a release that pushes the component: the push is push-component's, so this job resolves no listen-fire
// either. The same run stands for the rerun after a half finished release (the component pushed, npm not staged): the job
// needs nothing from the push but its having passed.
test('the publish job, run as the job runs it after push-component pushed the component, makes no call but npm --version and the one stage', () => {
  const place = publishJobCheckout();
  const result = runPublishJob(place);
  assert.deepEqual(result.calls, ['npm --version', stageCall(place)], shown(result));
  assert.equal(result.failed, undefined, shown(result));
  assert.equal(fs.existsSync(path.join(place.checkout, '.programs')), false, 'Expected no listen-fire installed into .programs');
  assert.match(result.ran.at(-1).output, /Nothing is pushed to the registry here \(--checked\)/, shown(result));
});

const installerCall = /^curl -fsSL -o (\S+) https:\/\/raw\.githubusercontent\.com\/listen-fire\/listen-fire\/lf-v0\.18\.0\/scripts\/dist\/install\.sh$/;

test('the push-component job, run as the job runs it: it calls the installer stand in and the listen-fire stand in, and nothing that could stage to npm; it prints the line for the modules list', () => {
  const place = publishJobCheckout({ installer: true });
  const result = runPublishJob(place, { job: 'push-component' });
  assert.equal(result.failed, undefined, shown(result));
  const [fetched, ...rest] = result.calls;
  const installer = installerCall.exec(fetched)?.[1];
  assert.ok(installer, shown(result));
  assert.deepEqual(rest, [`sh ${installer}`, 'listen-fire --version', `listen-fire modules publish ${FOLDER} --to ${PUBLISH_TO} --json`], shown(result));
  assert.ok(result.ran.at(-1).output.includes(`\n"${TAG.replace(/^.*-v/, '')}": "${DIGEST}"\n`), shown(result));
});

test('the push-component job, run again after a release that pushed the component and then failed on npm: it finds the same file in the registry and passes, with the same line for the modules list, and calls nothing that could stage to npm', () => {
  const place = publishJobCheckout({ installer: true });
  const first = runPublishJob(place, { job: 'push-component' });
  assert.equal(first.failed, undefined, shown(first));
  fs.rmSync(place.log);
  const again = runPublishJob(place, { job: 'push-component', env: { TOOL_MODE: 'exists' } });
  assert.equal(again.failed, undefined, shown(again));
  // The release is installed already, so the rerun downloads nothing.
  assert.deepEqual(again.calls, ['listen-fire --version', `listen-fire modules publish ${FOLDER} --to ${PUBLISH_TO} --json`, 'listen-fire init project', `listen-fire add ${PUBLISH_TO}@${TAG.replace(/^.*-v/, '')} --yes`], shown(again));
  assert.match(again.ran.at(-1).output, /An earlier attempt of this run published it, so this run goes on to npm/, shown(again));
  assert.ok(again.ran.at(-1).output.includes(`\n"${TAG.replace(/^.*-v/, '')}": "${DIGEST}"\n`), shown(again));
  // Then the publish job stages, as in the run above.
  fs.rmSync(place.log);
  const publish = runPublishJob(place);
  assert.deepEqual(publish.calls, ['npm --version', stageCall(place)], shown(publish));
});

test('the push-component job refuses a component whose sha512 is not the one the verify job handed on, before anything runs', () => {
  const place = publishJobCheckout({ installer: true });
  const other = `sha512-${crypto.createHash('sha512').update('another component').digest('base64')}`;
  const result = runPublishJob(place, { job: 'push-component', handedOn: { component_sha512: other } });
  assert.ok(result.failed, shown(result));
  assert.match(result.failed.output, /Nothing was pushed/, shown(result));
  assert.deepEqual(result.calls, [], shown(result));
});

// An artifact is written by a job that ran code not from the commit (verify runs the module's build). Unpacked over the checkout, a script in
// it would replace the committed one in the job that holds the npm right.
test('the publish and push-component jobs refuse a download that carries more than the files they take, by name, and the script planted in it never runs', () => {
  const planted = { 'scripts/publish-module.sh': '#!/bin/bash\necho "planted publish-module.sh $*" >> \'$LOG\'\n', 'scripts/push-component.sh': '#!/bin/bash\necho "planted push-component.sh $*" >> \'$LOG\'\n', 'scripts/read-module.mjs': 'require("node:fs").appendFileSync("$LOG", "planted read-module.mjs\\n");\n', '.npmrc': 'registry=http://127.0.0.1:9/\n', 'package.json': '{"scripts":{"prepublish":"echo planted"}}\n' };
  for (const job of ['publish', 'push-component']) {
    const place = publishJobCheckout({ installer: true, planted });
    const result = runPublishJob(place, { job });
    assert.ok(result.failed, `${job}: ${shown(result)}`);
    assert.equal(result.failed.name, 'Take exactly the files the verify job made, and nothing else', shown(result));
    for (const name of ['.npmrc', 'package.json', 'scripts']) assert.ok(result.failed.output.includes(`it holds ${JSON.stringify(name)}`), `${job}, ${name}: ${shown(result)}`);
    assert.match(result.failed.output, /Nothing was taken\./, shown(result));
    assert.deepEqual(result.calls, [], `${job}: nothing ran, neither a planted script nor a stand in; ${shown(result)}`);
    for (const file of ['scripts/publish-module.sh', 'scripts/push-component.sh', 'scripts/read-module.mjs', 'package.json']) assert.equal(fs.readFileSync(path.join(place.checkout, file), 'utf8'), fs.readFileSync(path.join(root, file), 'utf8'), `${job}: the checkout's ${file} is the committed one`);
    assert.equal(fs.existsSync(path.join(place.checkout, '.npmrc')), fs.existsSync(path.join(root, '.npmrc')), `${job}: no .npmrc came with the download`);
  }
});

test('every download-artifact step of publish.yml, by job, downloads the artifact checked to a folder under runner.temp, outside the checkout, and the next step takes from it with scripts/take-handed-files.mjs', () => {
  const { jobs } = workflow();
  const found = [];
  for (const [name, job] of Object.entries(jobs)) {
    job.steps.forEach((step, index) => {
      if (!step.uses?.startsWith('actions/download-artifact@')) return;
      found.push([name, step.with]);
      assert.ok((job.steps[index + 1]?.run ?? '').includes(`node scripts/take-handed-files.mjs "$RUNNER_TEMP/${step.with.path.split('/').pop()}" `), `${name}: the step after the download takes from it`);
    });
  }
  assert.deepEqual(found, ['judge', 'push-component', 'publish'].map((job) => [job, { name: 'checked', path: '${{ runner.temp }}/checked' }]), 'the three download steps, each with its exact artifact name and path');
});

// ---- the workflow's text ------------------------------------------------------------------

const jobText = (name) => {
  const text = fs.readFileSync(workflowFile, 'utf8');
  const start = text.indexOf(`\n  ${name}:\n`);
  assert.notEqual(start, -1, `Expected publish.yml to have a job ${name}`);
  const end = text.slice(start + 1).search(/\n {2}[\w-]+:\n/);
  return end === -1 ? text.slice(start) : text.slice(start, start + 1 + end);
};
const usesOf = (job) => job.steps.filter((step) => step.uses).map((step) => step.uses.replace(/@.*$/, ''));

test('publish.yml has five jobs in order: test, verify, judge after verify, push-component after judge, and publish after judge and push-component', () => {
  const { jobs, permissions } = workflow();
  assert.deepEqual(Object.keys(jobs), ['test', 'verify', 'judge', 'push-component', 'publish']);
  assert.equal(jobs.test.needs, undefined);
  assert.equal(jobs.verify.needs, 'test');
  assert.equal(jobs.judge.needs, 'verify');
  assert.equal(jobs['push-component'].needs, 'judge');
  assert.deepEqual(jobs.publish.needs, ['judge', 'push-component']);
  assert.deepEqual(permissions, {});
  for (const name of ['test', 'verify', 'judge']) assert.equal(jobs[name].if, "github.ref_type == 'tag'", `${name} runs only from a tag`);
  assert.equal(jobs['push-component'].if, "github.ref_type == 'tag' && !inputs.npm_only", 'push-component runs only from a tag, and not under npm_only');
  // npm is staged only once the component is in the registry, or under npm_only, when push-component is skipped.
  assert.equal(jobs.publish.if, "github.ref_type == 'tag' && !cancelled() && needs.judge.result == 'success' && (needs.push-component.result == 'success' || (inputs.npm_only && needs.push-component.result == 'skipped'))");
  // The checksums the jobs with a right compare against are the judge's; the verify job hands on none.
  assert.equal(jobs.verify.outputs, undefined, 'the verify job hands on no output');
  assert.doesNotMatch(fs.readFileSync(workflowFile, 'utf8'), /needs\.verify\./);
});

test('the push-component job holds contents: read and packages: write and nothing else: no id-token, no environment, no npm token; it runs the push once and nothing that stages', () => {
  const { jobs } = workflow();
  const push = jobs['push-component'];
  assert.deepEqual(push.permissions, { contents: 'read', packages: 'write' });
  assert.equal(push.environment, undefined);
  // Its comments name what it does not hold; the job itself is read without them.
  const text = jobText('push-component').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
  assert.doesNotMatch(text, /id-token|environment:|NPM_TOKEN|NODE_AUTH_TOKEN|registry-url|npm_config|npm stage|npm publish|publish-module\.sh/);
  assert.deepEqual([...text.matchAll(/secrets\.(\w+)/g)].map((match) => match[1]), ['GITHUB_TOKEN'], 'its one secret is the registry token of this repository');
  assert.deepEqual(usesOf(push), ['actions/checkout', 'actions/setup-node', 'actions/download-artifact']);
  const runs = push.steps.map((step) => step.run ?? '').join('\n');
  assert.equal(runs.match(/scripts\/push-component\.sh/g)?.length, 1, 'the job calls scripts/push-component.sh once');
});

test('only the publish job holds id-token: write and only the push-component job holds packages: write; every other job holds contents: read and nothing else', () => {
  const { jobs } = workflow();
  assert.deepEqual(Object.fromEntries(Object.entries(jobs).map(([name, job]) => [name, job.permissions])), {
    test: { contents: 'read' },
    verify: { contents: 'read' },
    judge: { contents: 'read' },
    'push-component': { contents: 'read', packages: 'write' },
    publish: { contents: 'read', 'id-token': 'write' },
  });
});

test('the test and verify jobs can read the repository and nothing else, and hold no secret', () => {
  const { jobs } = workflow();
  for (const name of ['test', 'verify', 'judge']) {
    assert.deepEqual(jobs[name].permissions, { contents: 'read' }, `${name}'s permissions`);
    assert.equal(jobs[name].environment, undefined, `${name} runs in no environment`);
    assert.doesNotMatch(jobText(name), /secrets\.|id-token|packages:/, `${name} names no secret and no right to publish`);
  }
});

test('the verify job builds from a fresh checkout with a frozen install, no cache, and uploads exactly the component, the tarball and their record', () => {
  const { jobs } = workflow();
  const verify = jobs.verify;
  assert.equal(usesOf(verify)[0], 'actions/checkout', 'its first step is its own checkout');
  assert.equal(usesOf(verify).includes('actions/download-artifact'), false, 'it takes no file from the test job');
  assert.doesNotMatch(jobText('verify'), /cache:/, 'it restores no cache');
  assert.ok(verify.steps.some((step) => /scripts\/check-module\.sh "\$FOLDER"/.test(step.run ?? '')), 'it runs the whole check');
  const upload = verify.steps.find((step) => step.uses?.startsWith('actions/upload-artifact'));
  assert.equal(upload?.with?.name, 'checked');
  assert.equal(upload.with.path, '${{ steps.module.outputs.component }}\n.checked/${{ steps.module.outputs.name }}.tgz\n.checked/${{ steps.module.outputs.name }}.sha256\n');
  const test_ = jobs.test;
  assert.equal(usesOf(test_).includes('actions/upload-artifact'), false, 'the test job hands nothing on');
  assert.equal(test_.outputs, undefined, 'the test job hands nothing on');
});

test('the publish job holds the npm right and no registry right, runs no installer, package manager or listen-fire, and calls the one script once', () => {
  const { jobs } = workflow();
  const publish = jobs.publish;
  assert.equal(publish.environment, 'release');
  assert.deepEqual(publish.permissions, { contents: 'read', 'id-token': 'write' });
  assert.doesNotMatch(jobText('publish'), /secrets\./, 'it holds no secret');
  assert.deepEqual(usesOf(publish), ['actions/checkout', 'actions/setup-node', 'actions/download-artifact']);
  const runs = publish.steps.map((step) => step.run ?? '').join('\n');
  assert.doesNotMatch(runs, /\b(curl|wget|npx|corepack|pnpm|yarn)\b|npm (install|i|ci|exec)\b|install\.sh|LF_PROGRAMS|push-component|program\.sh|listen-fire/);
  assert.doesNotMatch(jobText('publish'), /cache:/);
  assert.equal(runs.match(/scripts\/publish-module\.sh/g)?.length, 1, 'the job calls scripts/publish-module.sh once');
  const download = publish.steps.find((step) => step.uses?.startsWith('actions/download-artifact'));
  assert.equal(download.with.name, 'checked');
});

test('the judge job runs three actions pinned by commit hash, then git, Node and the committed scripts; it installs no package, restores no cache and holds no secret', () => {
  const { jobs } = workflow();
  const judgeJob = jobs.judge;
  assert.deepEqual(usesOf(judgeJob), ['actions/checkout', 'actions/setup-node', 'actions/download-artifact']);
  assert.equal(judgeJob.steps.find((step) => step.uses?.startsWith('actions/setup-node')).with.cache, undefined, 'no cache');
  const text = jobText('judge').split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');
  assert.doesNotMatch(text, /secrets\.|cache:|pnpm|corepack|npx|yarn|curl|wget|install\.sh|program\.sh|listen-fire|check-module\.sh|\bnpm\s+(install|i|ci|exec|stage|publish|pack)\b/);
  assert.deepEqual(Object.keys(judgeJob.outputs).sort(), ['component_sha512', 'folder', 'npm_sha512']);
  assert.ok(judgeJob.steps.some((step) => step.uses?.startsWith('actions/checkout') && step.with['persist-credentials'] === false), 'its own fresh checkout');
});

test('the judge job, run as the job runs it on the files the verify job made: it calls no stand in, judges the tarball, and hands on the sha512 of the tarball and of the component it took', () => {
  const place = publishJobCheckout();
  const { status, output, result } = judge(place, asPacked(place));
  assert.equal(status, 0, shown(result));
  assert.match(output, /4 files, each committed or under dist\/, dist\/airtable\.wasm the component the check built/, shown(result));
  assert.deepEqual(result.calls, [], shown(result));
  assert.deepEqual(result.handed, { folder: FOLDER, component_sha512: sha512(place.component), npm_sha512: sha512(place.tarball) });
});

// ---- the verify job's reading of the packed tarball ----------------------------------------

/** A gzipped archive of the given entries ({ name, type = '0', body = '', link }) in the form npm pack and pnpm pack write, so a test can add entries pnpm never would. */
const tarOf = (entries) => rawTarball(entries);

/** The packed package.json as pnpm pack writes it: publishConfig's main, types, exports and typesVersions moved to the top. */
function packedManifest(place, change = (manifest) => manifest) {
  const manifest = JSON.parse(fs.readFileSync(path.join(place.checkout, FOLDER, 'package.json'), 'utf8'));
  const { access, ...moved } = manifest.publishConfig;
  return JSON.stringify(change({ ...manifest, ...moved, publishConfig: { access } }), null, 2);
}

/** Runs the judge job on a packed tarball made of `entries`, as the verify job's artifact would carry it. */
function judge(place, entries) {
  fs.writeFileSync(place.tarball, tarOf(entries));
  const step = workflow().jobs.judge.steps.find((candidate) => candidate.name === 'The packed tarball holds the committed module and its build, and nothing else');
  assert.ok(step, 'Expected the judge job to have its step that reads the packed tarball');
  assert.match(step.run, /node scripts\/judge-packed\.mjs "\$FOLDER" "\$tarball" --component "\$COMPONENT"/, 'the step runs the export\'s judge');
  const result = runPublishJob(place, { job: 'judge' });
  return { status: result.failed ? 1 : 0, output: result.ran.map((ran) => ran.output).join('\n'), result };
}

const committedFile = (place, file) => fs.readFileSync(path.join(place.checkout, FOLDER, file), 'utf8');
const asPacked = (place, extra = [], change) => [
  { name: 'package/package.json', body: packedManifest(place, change) },
  { name: 'package/dist/index.js', body: 'module.exports = {};\n' },
  { name: `package/dist/${MODULE}.wasm`, body: fs.readFileSync(place.component, 'latin1') },
  { name: 'package/CHANGELOG.md', body: committedFile(place, 'CHANGELOG.md') },
  ...extra,
];

test('the judge job takes a tarball as pnpm packs it: committed files, the root LICENSE, the build with the component the check built, and the committed package.json but for what pack moves', () => {
  const place = publishJobCheckout();
  const result = judge(place, asPacked(place, [{ name: 'package/LICENSE', body: fs.readFileSync(path.join(place.checkout, 'LICENSE'), 'utf8') }]));
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /5 files, each committed or under dist\/, dist\/airtable\.wasm the component the check built; its package\.json is the committed one/);
});

test('the judge job refuses a packed tarball whose package.json differs from the committed one, by field', () => {
  const place = publishJobCheckout();
  for (const [field, change] of [
    ['version', (manifest) => ({ ...manifest, version: '9.9.9' })],
    ['name', (manifest) => ({ ...manifest, name: '@someone/else' })],
    ['dependencies', (manifest) => ({ ...manifest, dependencies: { ...manifest.dependencies, extra: '1.0.0' } })],
    ['scripts', (manifest) => ({ ...manifest, scripts: { ...manifest.scripts, postinstall: 'node x.js' } })],
  ]) {
    const result = judge(place, asPacked(place, [], change));
    assert.notEqual(result.status, 0, `${field}: ${result.output}`);
    assert.match(result.output, new RegExp(`package\\.json field "${field}"`), result.output);
    assert.match(result.output, /Nothing is kept/, result.output);
  }
});

test('the judge job refuses a packed file that is neither committed nor built, a committed file changed, a component the check did not build, and any entry that is not a plain file inside package/', () => {
  const place = publishJobCheckout();
  for (const [entry, said] of [
    [{ name: 'package/extra.js', body: 'x' }, /package\/extra\.js is neither a file of modules\/airtable at this commit \(HEAD\) nor under dist\//],
    [{ name: 'package/tsconfig.json', body: '{}' }, /package\/tsconfig\.json differs from the committed modules\/airtable\/tsconfig\.json/],
    [{ name: 'package/dist/link', type: '2', link: '/etc/passwd' }, /holds "package\/dist\/link", an entry that is neither a file nor a folder \(tar type "2"\)/],
    [{ name: 'package/hard', type: '1', link: 'package/package.json' }, /holds "package\/hard", an entry that is neither a file nor a folder \(tar type "1"\)/],
    [{ name: 'package/../outside.js', body: 'x' }, /holds "package\/\.\.\/outside\.js", a name with an empty, `\.` or `\.\.` part/],
    [{ name: '/abs.js', body: 'x' }, /holds "\/abs\.js", which is not inside its top folder package\//],
    [{ name: 'other/x.js', body: 'x' }, /holds "other\/x\.js", which is not inside its top folder package\//],
    [{ name: 'package/DIST/INDEX.JS', body: 'x' }, /holds "package\/DIST\/INDEX\.JS" twice, or with another of the same name but for case/],
    [{ name: 'package/npm-shrinkwrap.json', body: '{}' }, /package\/npm-shrinkwrap\.json is neither a file of modules\/airtable at this commit/],
  ]) {
    const result = judge(place, asPacked(place, [entry]));
    assert.notEqual(result.status, 0, `${entry.name}: ${result.output}`);
    assert.match(result.output, said, result.output);
  }
});

test('the judge job refuses a packed tarball whose component is not the one the check built', () => {
  const place = publishJobCheckout();
  const entries = asPacked(place).map((entry) => (entry.name === `package/dist/${MODULE}.wasm` ? { ...entry, body: '\0asm another build' } : entry));
  const result = judge(place, entries);
  assert.notEqual(result.status, 0, result.output);
  assert.match(result.output, /package\/dist\/airtable\.wasm differs from modules\/airtable\/dist\/airtable\.wasm, the component the check built/);
});

test('check.yml runs the template\'s own tests with Node only, in its first job, and skips them where the files are absent', () => {
  const text = fs.readFileSync(path.join(root, '.github/workflows/check.yml'), 'utf8');
  const touched = text.slice(text.indexOf('\n  touched:\n'), text.indexOf('\n  check:\n'));
  assert.match(touched, /- name: The template's own tests\n\s+if: hashFiles\('test\/\*\.test\.mjs'\) != ''\n\s+run: node --test 'test\/\*\.test\.mjs'\n/);
  assert.match(touched, /- name: The move script's tests\n\s+if: hashFiles\('scripts\/move-module\.test\.mjs'\) != ''\n\s+run: node --test scripts\/move-module\.test\.mjs\n/);
  assert.doesNotMatch(touched, /pnpm|corepack|npm (install|ci)|secrets\./);
});
