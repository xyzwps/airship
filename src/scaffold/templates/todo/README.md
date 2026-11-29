# __APP_NAME__

The todo template of create-airship-app: the full frontend + backend loop.

- The window (`src/App.tsx`) only renders and issues calls;
- the bundled backend program (`src/backend.ts`) is started by the runtime as **its own process**,
  which writes the data to `todos.json` on disk (in the directory pointed to by the `AIRSHIP_DATA_DIR`
  environment variable — only this app's own corner of disk);
- the only channel between the two is `api.backend.invoke(method, payload)`: one call, one reply.

```
npm install
npm run dev        # dev-mode window (the backend also starts from the built package — re-run this after editing backend)
npm run start      # run the built artifact directly
npm run pack       # produce dist-apps/__APP_ID__.airship
npm run installer  # produce the per-user installer (needs NSIS first: winget install nsis.nsis)
```

What matters:

- The app id is this `package.json`'s `name` — the command line never passes an id, all four verbs read it.
- The backend follows convention, not the manifest: `src/backend.ts` or `src/backend.js` — present means present,
  absent means absent; the packing pipeline compiles it into the package root's `backend.js`. Having both is a
  loud error, keep one.
- Right after startup the backend must **first** send `{ ready: true }` before the runtime feeds it calls; replies use `{ seq, ok, value | error }`.
- `icon.ico` is the shell icon for the taskbar, **bring your own** (packing fails loudly without it).
