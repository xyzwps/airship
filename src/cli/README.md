# @airship/cli

The command line for airship app authors: pack, dev-mode window, run the built artifact, per-user installer.

Four verbs, the four steps one app takes from source code to somebody else's desktop. **None of them takes an id argument** — one project, one app; the id is the project root `package.json`'s `name`, and passing it on the command line again would give it a second source of truth.

## Usage

All four verbs run from the **app project root**. Projects created with `npx create-airship-app` already wrap them into `package.json`'s `scripts`, so day to day it is:

```
npm run pack        build and pack it into dist-apps/<id>.airship
npm run dev         dev-mode window: sources hot-reload via the dev server, Ctrl-C to tear down
npm run start       run the built artifact directly — the same road as double-clicking the shortcut
npm run installer   wrap the package into a per-user installer exe (this machine needs NSIS first)
```

Calling `npx airship <verb>` directly is exactly the same shape — the scripts are only aliases for the same commands.

Options:

```
--packages <dir>    where packages are written / read from, default dist-apps
--out <dir>         where the installer lands, default release/apps
--port <port>       dev server port, default 5177
--version <ver>     installer version; without it, the project root package.json's version is read
--publisher <name>  publisher shown in the uninstall entry, default airship
--makensis <path>   point at makensis.exe; alternatively use the AIRSHIP_MAKENSIS environment variable or put it on PATH
```

You never have to tell the commands where the runtime is: each one looks it up in the order `AIRSHIP_PATH` > `~\.airship\runtime`, and if it finds nothing it says so to your face.
