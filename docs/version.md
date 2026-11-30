# Version numbering

The project currently has two kinds of packages:

1. Base packages: `@airship/contract`, `@airship/sdk`, `@airship/cli`, `create-airship-app`, etc.
2. App packages: under the `src/apps` directory.

The agreed convention is: the base packages' version numbers evolve together, unified; the app packages' version numbers evolve independently.

Also, when we say "bump the version" without further specification, we always mean bumping the patch number, never the major or minor.
