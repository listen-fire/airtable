# listen-fire modules

You connect a listen-fire program to a system you use, such as Airtable, through a module. This repository holds the modules listen-fire publishes, one folder each in `modules/`.

Each module is named after its folder: `modules/airtable` is `@lf/airtable`. It is published as a WebAssembly file to GitHub's container registry, at `ghcr.io/listen-fire/modules/` followed by the folder's name. To see the address before anything is published, build the module with `corepack pnpm build:component` in its folder, then run this from the root folder:

```
$ listen-fire modules publish modules/airtable --dry-run
@lf/airtable 0.14.0, to ghcr.io/listen-fire/modules/airtable
It runs inside listen-fire as a WebAssembly module. It needs adapter protocol 2.6.
It may send requests to: api.airtable.com
Its file is 20.1 MB, checksum sha256:<first 12 hex characters>.
Nothing was published (--dry-run).
```

A module can also be an npm package, for software that loads modules in Node, such as listen-fire's hosted platform. Airtable's npm package is `@listen-fire/airtable`.

To fix a module or add one, read [CONTRIBUTING.md](CONTRIBUTING.md).
