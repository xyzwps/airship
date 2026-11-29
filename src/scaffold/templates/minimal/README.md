# __APP_NAME__

The minimal template of create-airship-app: one airship window with the smallest bundled
backend — the counter lives in `src/backend.ts`'s memory, and each click is one request/reply
round trip. No files, no processes, no network.

```
npm install
npm run dev        # dev-mode window — edit sources under src, refresh to see changes
npm run start      # run the built artifact directly
npm run pack       # produce dist-apps/__APP_ID__.airship
npm run installer  # produce the per-user installer (needs NSIS first: winget install nsis.nsis)
```

What matters:

- The app id is this `package.json`'s `name` — the command line never passes an id, all four verbs read it.
- `src/app.ts` is the manifest — the app's entire outward shape; the id is not in it, its source of truth is this `package.json`'s `name`.
- `src/icon.png` is the source image at the package root (**png only**; svg / jpg / webp retired on 2026-11-26); `src/icon.ico` is the shell icon for the taskbar and shortcut, **bring your own** (packing fails loudly without it).
- The loaded document, the CSP and the title bar all come from the `@airship/sdk` host; the app side is only the one `createAirshipApp` line in `main.tsx`.
