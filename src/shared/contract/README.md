# @airship/contract

The airship package contract (0.5 model): one implementation of "what an airship package
looks like", called by both sides:

- the packer (`@airship/cli`): validates a runnable Electron app directory and projects
  the archive-root manifest;
- the runtime (`@airship/runtime`): validates the archive manifest at launch and refuses
  packages that escape the package directory.

An airship app is a standard Electron app (no SDK). The package is a zip of the runnable
app directory plus `airship.json`:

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
- `platforms` is optional (omitted = every platform); it is the only airship-specific
  input and comes from an optional `airship.json` in the app directory.
- `icon.ico` at the app directory root is optional: when present it is the shell icon
  (taskbar + shortcut, read from disk as-is; the packer only moves it).
