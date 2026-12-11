# Web version on GitHub Pages

The web version is the same app as the desktop one, built from the same code. GitHub builds and
publishes it automatically every time you push, so there is nothing to update by hand.

## One-time setup (about 2 minutes)

1. The repository must be **public** for free GitHub Pages (private repos need GitHub Pro).
2. Push the project (it includes `.github/workflows/pages.yml`).
3. On github.com open the repository → **Settings** → **Pages** → under *Build and deployment*,
   set **Source** to **GitHub Actions**. Nothing else to choose.
4. Open the **Actions** tab: the "Publish web version" run takes 1–2 minutes. When it is green, the
   site is at `https://<your-user>.github.io/<repository-name>/`
   (here: `https://oscarhdez103.github.io/Modular-Chess-Engine/`).

## Every update after that

Commit and push as usual. The workflow checks types and content, builds the web version and
publishes it. If a run fails (red ✗ in the Actions tab), the previous version stays online; open the
failed run to see which step failed.

You can also re-publish without a change: Actions → "Publish web version" → **Run workflow**.

## What the workflow does

`npm ci` (skips the Electron and browser downloads), `npm run typecheck`, `npm run validate-content`,
`npm run build:web` (Vite only, output `dist/renderer`), then uploads that folder to Pages.

## Things to know

- **Limits** (GitHub's, not unlimited): site up to 1 GB (the build is ~10 MB), a soft bandwidth limit
  of 100 GB per month, and Pages is not meant for commercial sites. Fine for sharing with friends.
- **Engines**: GitHub Pages cannot send the cross-origin isolation headers the multi-threaded engine
  needs. `coi-sw.js` (a small service worker in `src/platform/web/public`) adds them; on the first
  visit the page reloads once. If a browser blocks service workers, the app still runs, without the
  multi-threaded Fairy-Stockfish.
- **Online play**: the web version joins lobbies through the connection service in
  `online.config.json` (no keys in it; it is just the address). The service only introduces players;
  it does not host the game or store anything.
- **Keys** never live in the repository (see the multiplayer guide); the pre-commit hook blocks them.
- Saves and custom packs on the web version stay in that browser's storage.
