# Contributing

You want to fix the Airtable module, which lives in this repository. [Writing a module](https://github.com/listen-fire/listen-fire/blob/main/docs/writing-a-module.md) shows you how to write a small module and use it in a program. This repository already has the setup that page has you make by hand, so this page says only what is different here.

A module for another system lives in its author's own repository, and is found by name through [the modules list](https://github.com/listen-fire/modules). [Get it listed](https://github.com/listen-fire/listen-fire/blob/main/docs/writing-a-module.md#get-it-listed) says how to list one.

You need Node 24.23.0, the version `.nvmrc` names. It comes with corepack, which runs the pnpm version this repository names.

## The module's folder

The module is the folder `modules/airtable`. The scripts here work on a folder under `modules/`, and Airtable is the only one here. They require its `lf.name` to be `@lf/airtable`. Airtable's folder holds:

- `package.json`. `lf.name` is `@lf/airtable`, and `lf.component`, `lf.reaches` and `lf.kit` are as the page on writing a module describes them. Airtable's `lf.kit` also says how the module signs in, what a program connects it with, and how Airtable asks a caller to slow down. [The section on `lf.kit` in the adapter protocol](https://github.com/listen-fire/listen-fire/blob/main/docs/contracts/adapter-protocol.md#what-you-declare-lfkit) lists every key.
- `package.json` also has `publishTo`, the registry address the module is published to: `ghcr.io/listen-fire/modules/airtable`. `publishTo` is a field of this repository's scripts. listen-fire does not read it. The scripts give it to `listen-fire modules publish --to`, which always needs an address.
- `component.ts`, where the WebAssembly build starts. Run `corepack pnpm build:component` in the module's folder to build it, with the files it imports, into `dist/airtable.wasm`.
- `__test__/serve_fake.cjs`, a fake Airtable: a server on your machine that answers as Airtable does. `listen-fire modules test` starts it.
- `kit-writes/`, the programs `listen-fire modules test` runs to create records.
- `__test__/*.unit.test.ts`, the unit tests. Airtable's jest setup is `jest.config.base.cjs`, in the root folder.
- `tsconfig.build.json`, the settings for building the npm package into `dist/`, beside the WebAssembly file.
- `CHANGELOG.md`, what each version changed.

Airtable is an npm package.

Here you install the module kit and listen-fire's other packages from npm, as any module author does. Import them by their published names, such as `@listen-fire/module-kit/define`, as the page on writing a module does.

## Check a module

From the root folder:

```
corepack pnpm check modules/airtable
```

The check installs the packages `pnpm-lock.yaml` lists. Only the install scripts of the packages the root `package.json` names in `pnpm.onlyBuiltDependencies` run, and no other package's does; it names none, so no package's install script runs. The check type-checks the module and runs its unit tests. It builds the npm package and the WebAssembly file, and checks the npm package as npm would receive it. Then it runs a publish dry run with the newest listen-fire, and `listen-fire modules test` with each of the two releases below.

The check installs each listen-fire release it needs into `.programs/`. To check with a listen-fire you built yourself, such as one built from listen-fire's own repository, name it in `LF_PROGRAMS`. The check then uses it in place of both releases:

```
LF_PROGRAMS=/path/to/listen-fire corepack pnpm check modules/airtable
```

## The two releases the check uses

Projects run different versions of listen-fire, so Airtable is tested with two releases, both from `programs.json`:

- `newest`, the newest release.
- The oldest release the check can use. The adapter protocol is the set of messages between listen-fire and a module, and a module states the version it needs. Airtable needs 2.6. `minors` lists the first release that speaks each version. The check uses that release, or `tooling` when `tooling` is later, because `tooling` is the first release with every command the check runs: `modules show`, `modules publish` and `modules test`.

A project can run a module with any release that speaks the version the module states. Testing with the oldest of those releases catches a module that works only with the newest.

## Try the modules against an engine change

To test the modules here with listen-fire packages that are not released yet, build listen-fire in your checkout of its repository with `cargo build -p listen-fire`, then run this from the root folder of this repository:

```
LF_PROGRAMS=<checkout>/target/debug/listen-fire scripts/against-local-engine.sh <checkout> <empty folder>
```

It packs listen-fire's packages from your checkout into the empty folder and installs them in a copy of this repository. It runs every check on Airtable, loads its npm package in Node, publishes it to a fake registry, and adds it by its address to a new project, all with the listen-fire that `LF_PROGRAMS` names.

The script publishes to the fake registry by setting `LF_PUBLISH_TO`. When it is set, `scripts/push-component.sh` pushes to that address instead of `publishTo`, and says so on stderr before it sends anything. Use it the same way to publish to a registry of your own while you try the scripts. GitHub Actions refuses it: if a shell of yours still exports `LF_PUBLISH_TO`, unset it before you publish for real. It fetches nothing, so every other package must already be on your machine, in pnpm's store and its cache.

## Send a change

A fix is a pull request to this repository. When you open a pull request, GitHub checks Airtable when the pull request changes it. A change outside `modules/`, such as to `programs.json` or a script, checks it too. A change to a Markdown file outside `modules/`, such as this guide, checks nothing.

## Releases

A maintainer releases a module. They raise `version` in its `package.json`, merge that into `main`, and push a tag on that commit named after the folder and the version, such as `airtable-v0.14.1`. Pushing the tag runs `.github/workflows/publish.yml`, five jobs in order:

- **test** installs the packages (only the install scripts of the packages the root `package.json` names in `pnpm.onlyBuiltDependencies` run; the template names none), type-checks the module and runs its unit tests. It can publish nothing and hands nothing on.
- **verify** can publish nothing and holds no secret. From its own fresh checkout it runs the whole check, which builds the WebAssembly file and the npm package. The build runs the module's own build dependencies, such as the TypeScript compiler, esbuild and componentize-qjs, so they shape what is published. The check installs listen-fire with its installer. It uploads exactly the WebAssembly file, the npm package and their sha256 record, and hands on no checksum and no verdict.
- **judge** can read the repository and nothing else. It runs three actions, each pinned by commit hash in the workflow (`actions/checkout`, `actions/setup-node`, which downloads Node itself, and `actions/download-artifact`), then git, Node and this repository's scripts; it installs no package, runs no installer, installs no listen-fire and restores no cache. From its own fresh checkout it downloads verify's files to a folder outside the checkout, and `scripts/take-handed-files.mjs` takes exactly the files it expects (anything else is refused by name). Then `scripts/judge-packed.mjs --component` reads the npm package without unpacking it. It refuses the package unless each file in it is a file of the module at the tagged commit with the same bytes, the repository's `LICENSE`, or part of the build, its `package.json` is the committed one but for the fields `pnpm pack` moves out of `publishConfig`, and the WebAssembly file in it is the one verify uploaded. It hands on the sha512 of each file. The judge does not cover the built files: the WebAssembly file and anything under `dist/` are the word of the verify job that built them.
- **push-component** can read the repository and write its packages, and nothing else: it cannot get an npm token, and it does not wait for an approval. It takes the WebAssembly file from verify's download as judge does, and stops unless its sha512 is the one judge handed on. Then `scripts/push-component.sh` installs listen-fire with its installer, publishes the file to `ghcr.io/listen-fire/modules/airtable`, and prints the line for the modules list. This is the one job that downloads listen-fire's installer and runs the program it installs.
- **publish** starts once judge and push-component have passed. It waits until a maintainer approves it on GitHub, if the owner gave the `release` environment required reviewers. It takes verify's files as judge does, works out the sha512 of each, and stops unless each is the one judge handed on. Then `scripts/publish-module.sh` uploads the npm package to npm, where it waits until a maintainer approves it on npmjs.com. This job installs no package and runs no installer: it runs three actions fetched by tag (`actions/checkout@v4`, `actions/setup-node@v4`, which downloads Node itself with the npm it bundles, and `actions/download-artifact@v4`), then git, Node, npm and this repository's scripts.

listen-fire is fetched by version tag, in verify and push-component; this repository keeps no checksum of its installer.

If a run pushed the WebAssembly file and then failed on npm, re-run its failed jobs. The rerun keeps verify's files and judge's checksums. A rerun of push-component finds the same file in the registry and passes, and publish then uploads the npm package. Once the run's files have expired, run the workflow by hand from the tag with `npm_only` checked: push-component is skipped, and npm gets a second build of the same source.

The files published are the files the verify job built and the judge job checked.

A published version is never replaced. To change a module after its release, release a new version.

To try the release workflow's own commands without a release, run `node --test 'test/*.test.mjs'` from the root folder. It needs only Node and git. It runs the push-component and publish jobs' commands against stand-in programs, and the verify job's reading of the npm package against packages it writes itself.

## Get a release listed

A release is addable by name only when the modules list records it. The push prints the line to add as soon as the registry holds the release. A rerun that finds the release already pushed prints it too, and a release by hand (`scripts/publish-module.sh`) prints it again as its last lines. The log of the push-component job on GitHub holds it:

```
"0.14.1": "sha256:<checksum of the release>"
```

That is the checksum of the release, which covers the module's file and its manifest, as `listen-fire modules publish` printed it, and `--json` holds it as `digest`. Add the line to `versions` in `list/@lf/airtable.json` in [the modules list](https://github.com/listen-fire/modules) with a pull request, newest first. The guide's section [Get it listed](https://github.com/listen-fire/listen-fire/blob/main/docs/writing-a-module.md#get-it-listed) describes the pull request and what reviewers look at.

Until the release is listed, a project adds it by its address:

```
listen-fire add ghcr.io/listen-fire/modules/airtable@0.14.1
```
