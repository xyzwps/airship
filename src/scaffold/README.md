# create-airship-app

The scaffold for airship app projects: one command drops out a plain project you can run immediately.

```
npx create-airship-app my-todo                 # smallest start: one window, one component
npx create-airship-app my-todo --template todo # frontend + bundled backend: a to-do list persisted to a JSON file on disk
```

The directory name becomes the app id (starts with a lowercase letter, 1-32 characters of lowercase letters, digits and hyphens) and is written into the project root `package.json`'s `name` — every `npx airship` command reads it from there, the command line no longer takes an id.

The project that lands has the ordinary shape:

```
my-todo/
  package.json
  src/
    app.ts      pure-data manifest (name / description)
    App.tsx     the component itself; the host passes api in as a prop
    app.css     layout: colors use only the CSS variables the host provides
    index.html  entry document
    main.tsx    one line: createAirshipApp({ meta, component, icon })
    icon.png    the source image at the package root (png only)
    icon.ico    shell icon (replace with your own multi-size .ico before releasing)
    backend.ts  todo template only: the bundled backend program (convention: this file means a background process; packing compiles it into backend.js at the package root)
```

Three steps after scaffolding: `npm install` → `npm run dev` (hot-reload window) → `npm run pack` (produce the package). `dev` / `start` / `pack` / `installer` are all wired into the project's `scripts` already.
