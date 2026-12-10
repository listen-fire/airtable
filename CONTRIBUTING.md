# Contributing

You want to fix one of these modules, or add a module for a system listen-fire cannot reach yet. [Writing a module](https://github.com/listen-fire/listen-fire/blob/main/docs/writing-a-module.md) shows you how to write a small module and use it in a program. This repository already has the setup that page has you make by hand, so this page says only what is different here.

You need Node 24.23.0, the version `.nvmrc` names. It comes with corepack, which runs the pnpm version this repository names.

## A module's folder

Each module is a folder in `modules/`, and its name is `@lf/` followed by the folder's name. Airtable's folder holds:

- `package.json`. `lf.name` is `@lf/airtable`, and `lf.component`, `lf.reaches` and `lf.kit` are as the page on writing a module describes them. Airtable's `lf.kit` also says how the module signs in, what a program connects it with, and how Airtable asks a caller to slow down. [The section on `lf.kit` in the adapter protocol](https://github.com/listen-fire/listen-fire/blob/main/docs/contracts/adapter-protocol.md#what-you-declare-lfkit) lists every key.
- `component.ts`, where the WebAssembly build starts. Run `corepack pnpm build:component` in the module's folder to build it, with the files it imports, into `dist/airtable.wasm`.
- `__test__/serve_fake.cjs`, a fake Airtable: a server on your machine that answers as Airtable does. `listen-fire modules test` starts it.
- `kit-writes/`, the programs `listen-fire modules test` runs to create records.
- `__test__/*.unit.test.ts`, the unit tests. Every module's jest setup is `jest.config.base.cjs`, in the root folder.
- `tsconfig.build.json`, the settings for building the npm package into `dist/`, beside the WebAssembly file.
- `CHANGELOG.md`, what each version changed.

A module that is not an npm package says `"private": true` in its `package.json`. It needs no `tsconfig.build.json` and no `build:npm` script.

Here you install the module kit and listen-fire's other packages from npm, as any module author does. Import them by their published names, such as `@listen-fire/module-kit/define`, as the page on writing a module does.

## Check a module

From the root folder:

```
corepack pnpm check modules/airtable
```

The check installs the packages `pnpm-lock.yaml` lists, type-checks the module and runs its unit tests. It builds the npm package and the WebAssembly file, and checks the npm package as npm would receive it. Then it runs a publish dry run with the newest listen-fire, and `listen-fire modules test` with each of the two releases below.

The check installs each listen-fire release it needs into `.programs/`. To check with a listen-fire you built yourself, such as one built from listen-fire's own repository, name it in `LF_PROGRAMS`. The check then uses it in place of both releases:

```
LF_PROGRAMS=/path/to/listen-fire corepack pnpm check modules/airtable
```

## The two releases the check uses

Projects run different versions of listen-fire, so each module is tested with two releases, both from `programs.json`:

- `newest`, the newest release.
- The oldest release the check can use. The adapter protocol is the set of messages between listen-fire and a module, and each module states the version it needs: Airtable needs 2.6. `minors` lists the first release that speaks each version. The check uses that release, or `tooling` when `tooling` is later, because `tooling` is the first release with every command the check runs: `modules show`, `modules publish` and `modules test`.

A project can run a module with any release that speaks the version the module states. Testing with the oldest of those releases catches a module that works only with the newest.

## Try the modules against an engine change

To test the modules here with listen-fire packages that are not released yet, build listen-fire in your checkout of its repository with `cargo build -p listen-fire`, then run this from the root folder of this repository:

```
LF_PROGRAMS=<checkout>/target/debug/listen-fire scripts/against-local-engine.sh <checkout> <empty folder>
```

It packs listen-fire's packages from your checkout into the empty folder and installs them in a copy of this repository. It runs every check on each module, loads its npm package in Node, publishes it to a fake registry, and adds it to a new project, all with the listen-fire that `LF_PROGRAMS` names. It fetches nothing, so every other package must already be on your machine, in pnpm's store and its cache.

## Send a change

A fix or a new module is a pull request to this repository. When you open a pull request, GitHub checks each module it changes. A change outside `modules/`, such as to `programs.json` or a script, checks every module. A change to a Markdown file outside `modules/`, such as this guide, checks none.

## Releases

A maintainer releases a module. They raise `version` in its `package.json`, merge that into `main`, and push a tag on that commit named after the folder and the version, such as `airtable-v0.14.1`. Pushing the tag runs the check again. If it passes, the publish waits until a maintainer approves it on GitHub. Then the WebAssembly file is published to `ghcr.io/listen-fire/modules/airtable` and the npm package is uploaded to npm. The npm package waits there until a maintainer approves it on npmjs.com.

The file published is the file the check tested.

A published version is never replaced. To change a module after its release, release a new version.
