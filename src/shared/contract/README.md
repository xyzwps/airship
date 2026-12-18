# @fluyt/contract

The fluyt shape contract (0.5 model): one implementation of "what an fluyt app
looks like", called by both sides:

- the builder (`@fluyt/cli`): validates a runnable Electron app directory and projects
  the app-root manifest;
- the runtime (`@fluyt/runtime`): validates the app-root manifest at launch and refuses
  entries that escape the app directory.

An fluyt app is a standard Electron app (no SDK): the runnable app directory plus
`fluyt.json` at its root. There is no archive layer.

```json
{
  "schemaVersion": 1,
  "id": "my-app",
  "name": "My App",
  "version": "1.0.0",
  "platforms": ["windows"]
}
```

- `id` is the app's `package.json` `name` (`^[a-z][a-z0-9-]{0,31}$`).
- `name` is `productName` (fallback `name`), `version` is `version`.
- `platforms` is optional (omitted = every platform); it is the only fluyt-specific
  input and comes from an optional `fluyt.json` in the app directory.
- `icon.ico` at the app directory root is optional: when present it is the Windows shell icon
  (taskbar + shortcut, read from disk as-is; the builder only moves it). `icon.png` is the
  optional Linux desktop icon counterpart.

## The tap (software source)

The tap is a git repository; the shop app reads a local clone of it and release tooling
writes it. Two files plus an icon folder:

- `apps.json` — JSON array of app entries:

```json
[
  {
    "id": "my-app",
    "name": "My App",
    "description": "…",
    "version": "1.0.0",
    "platforms": ["windows"],
    "icon": "icons/my-app.ico",
    "url": "https://github.com/xyzwps/fluyt/releases/download/app-my-app-v1.0.0/my-app-1.0.0.zip",
    "sha256": "<64 lowercase hex>",
    "size": 123456
  }
]
```

- `runtime.json` — the runtime release entry:

```json
{
  "version": "0.5.0",
  "assets": {
    "windows": {
      "url": "https://github.com/xyzwps/fluyt/releases/download/runtime-v0.5.0/fluyt-runtime-Setup-0.5.0-x64.exe",
      "sha256": "<64 lowercase hex>",
      "size": 12345678
    },
    "linux": {
      "url": "https://github.com/xyzwps/fluyt/releases/download/runtime-v0.5.0/fluyt-runtime_0.5.0_amd64.deb",
      "sha256": "<64 lowercase hex>",
      "size": 12345678
    }
  }
}
```

`assets` is keyed by platform (`windows` / `macos` / `linux`); at least one platform asset is
required, and a platform without an asset is simply not served there. `runtimeAssetFor(entry,
platform)` returns that platform's asset or `null`.

`tapAppsProblems`, `tapRuntimeProblems`, `tapEntryMatchProblems` (downloaded app manifest
vs its entry), `runtimeAssetFor` and `compareVersions` are the shared judgement for publisher
and shop.
