# browser-support

This library allows websites to maintain compatibility with older browsers, which do not implement newer features. It does so using [polyfills](https://developer.mozilla.org/en-US/docs/Glossary/Polyfill) for small new features, plus functions to determine if a browser supports a set of features natively or with polyfills.

### How is this used on GitHub?

We use all of these polyfills on GitHub.com. We also use the `isSupported()` function to determine if the browser meets a minimum set of functionality which we expect; browsers that return `false` from `isSupported()` are excluded from error reporting and browser performance monitoring.

## Installation

```
$ npm install @github/browser-support
```

## Usage

### JS

```js
import {isSupported, isPolyfilled, apply} from '@github/browser-support'

// Check if a browser is supported
if (!isSupported()) {
  apply()
  console.assert(isSupported() === true)
  console.assert(isPolyfilled() === true)
}
```

### TypeScript

With TypeScript 7.1.2 or later, set these `compilerOptions` to get types for every API `apply()` guarantees:

```json
{
  "compilerOptions": {
    "lib": ["es2026", "esnext.disposable", "dom"],
    "target": "ES2024"
  }
}
```

These libs already include the globals types, so you don't need the reference below. Types alone don't polyfill anything: `apply()` doesn't provide `JSON.rawJSON` or `Math.sumPrecise` at the floor, so feature-detect them before use. TypeScript 6 can't resolve the `es2026` libs.

If you stay on `lib` `["es2025", "dom"]` with TypeScript 7.1.2, add the types-only globals entry instead. Put this line in a `.d.ts` file that your project includes, for example `browser-support.d.ts`:

```ts
/// <reference types="@github/browser-support/globals" />
```

It adds the `es2026.collection`, `es2026.error`, `es2026.iterator`, `es2026.typedarrays` and `esnext.disposable` libs. Listing `"@github/browser-support/globals"` in `compilerOptions.types` works only when `typeRoots` is not customized.

`esnext.disposable` makes `using` and `await using` declarations type-check, but `apply()` installs only the runtime APIs, not the syntax. Have your compiler or bundler downlevel `using` and `await using` for the older browsers you support.

## Documentation site

The [documentation site](https://github.github.com/browser-support/) shows which features the library relies on and which of them your browser supports. It has three sections:

- **Required by `isSupported()`**: one row per check in `baseSupport`. A browser that lacks one fails `isSupported()`.
- **Polyfilled by `apply()`**: one row per polyfill. `apply()` installs the polyfill in a browser that lacks the feature.
- **Assumed by the support target**: Baseline Widely Available JavaScript and Web API features expected at the floor. This is informational reference data from web-features and MDN browser-compat-data. It is collapsed by default, searchable and not checked individually by `isSupported()`. A browser below the floor can pass `isSupported()` and still lack one of them, for example `Promise.withResolvers()`.

The "This browser" column tests the Required and Polyfilled rows live in your browser. Every row has one cell per floor browser with the version that shipped the feature.

The page tests the `lib/` built from the same commit as the page, not the last npm release. The header shows that commit, the analysis date and the floor.

Nobody edits rows by hand. `npm run build:docs` generates the page into `_site/` from `scripts/features.json`, web-features and MDN browser-compat-data, the data that `npm run check:features` uses. `docs/template.html` holds the markup, styles and script. The `Pages` workflow (`.github/workflows/pages.yml`) runs `npm run build` and `npm run build:docs`, then deploys `_site/`. It runs on every push to `main`, daily, and on demand. The repository's Pages source must be set to "GitHub Actions" (Settings > Pages) for the workflow to deploy.

To preview the site locally, build the library first, then serve `_site/` over HTTP. The page imports `lib/` as an ES module, so it doesn't work from `file://`.

```
npm run build
npm run build:docs
python3 -m http.server 8000 --directory _site
```

Then open http://localhost:8000/.

## Development

```
npm install
npm test
```

Type checks and builds use TypeScript 7.1.2 (installed as `@typescript/native`). ESLint's parser still requires the classic `typescript` package, which stays on TypeScript 6.

## Upgrading browser-support in Dotcom 

During upgrades, it is crucial to ensure that browser error reporting to Sentry is not disrupted. Use the following steps to validate this functionality:

### Review lab testing
- Create a PR to upgrade the `browser-support` version in Dotcom.
- Trigger a browser error from your `review-lab` instance and confirm it is reported in Sentry:
  - Append `#b00m` to your `review-lab` URL (e.g. `https://branchname.review-lab.github.com#b00m`) and refresh the page.
  - Confirm the error is reported in [review-lab Sentry](https://github.sentry.io/issues/?environment=review-lab&groupStatsPeriod=auto&project=1890375&query=b00m&referrer=issue-list&statsPeriod=5m).
  - Perform these steps in Chrome, Firefox, Edge, and Opera. Note: Errors are currently not reported in Safari due to an [open issue](https://github.com/github/web-systems/issues/3162).

### Production deployment

- Check the [browser-reporting](https://app.datadoghq.com/monitors/168685099) monitor.
  - If the rate of reported browser errors drops, the monitor will trigger an alert in the [#web-systems-ops](https://github-grid.enterprise.slack.com/archives/C046W1V95FV) channel.
- After deploying to canary:
  - Trigger a browser error by appending `#b00m` to your URL.
  - Confirm the error is reported in [canary Sentry](https://github.sentry.io/issues/?environment=canary&groupStatsPeriod=auto&project=1890375&query=b00m&referrer=issue-list&statsPeriod=5m).
- After deploying to production:
  - Trigger a browser error by appending `#b00m` to your URL.  
  - Confirm the error is reported in [production Sentry](https://github.sentry.io/issues/?environment=production&groupStatsPeriod=auto&project=1890375&query=b00m&referrer=issue-list&statsPeriod=5m).
  - Check the [browser-reporting monitor](https://app.datadoghq.com/monitors/168685099) to ensure there are no anomalies in the error reporting rate.

## Supported browsers

The support target is the `browserslist` field in `package.json` (`baseline widely available`). It moves with the calendar, so the floor rises over time even with a fixed lockfile.

After `apply()`, every [Baseline Widely Available](https://web-platform-dx.github.io/web-features/) JavaScript and Web API feature works in every target browser, either natively or through a polyfill. `npm run check:features` (runs in `pretest`) enforces this by comparing the target with [web-features](https://github.com/web-platform-dx/web-features) and MDN browser-compat-data, and fails when a target browser lacks such a feature and no polyfill in `scripts/features.json` provides it. CSS and HTML features are out of scope since they can't be polyfilled here. Two cases only warn: a feature a browser has since removed, and a key that is widely available on its own while the browserslist floor, which follows feature-level dates, has not caught up.

The same command fails when a target browser lacks a feature that `baseSupport` requires. It also checks the lower bound: it computes the runtime floor `baseSupport` actually enforces, counting partial implementations where a property already exists, and warns when a detectable Baseline Widely Available feature leaks to browsers below the floor. It also warns when a polyfill is no longer needed by any target. Warnings never fail, because they follow the calendar. The browser tests fail when the polyfills listed in `scripts/features.json` differ from the ones registered in `polyfills`.

Polyfills beyond that contract (`Error.isError()`, `URL.parse()`, `bytes()`, `RegExp.escape()`, `Uint8Array` base64 and hex, `Map` and `WeakMap` `getOrInsert()`, `Iterator.concat()`, explicit resource management (`DisposableStack`), `scheduler`, `ReadableStream` async iteration, `HTMLDialogElement.requestClose()`) are kept because developers may call them before every target browser ships them. The daily sync removes them once the floor supports them.

The `scheduler` polyfill has two modes. Where `postTask()` is missing, `apply()` installs the whole API (`scheduler`, `TaskController`, `TaskSignal`); its `yield()` runs ahead of regular tasks at the same priority only, and inherits the calling task's priority and abort signal across consecutive `await scheduler.yield()` calls but not after an unrelated `await`. In Chrome and Edge 125-128, which have `postTask()` but not `yield()`, `apply()` only adds a `yield()` that lacks all three (continuation preference, inherited priority, inherited abort) and leaves the native `postTask()` untouched.

Keeping the target current is automated:

- Dependabot bumps `@mdn/browser-compat-data`, `browserslist`, `baseline-browser-mapping` and `web-features` daily in a single PR. If the new data reveals a gap, `npm test` fails on that PR.
- The daily `sync-polyfills` workflow opens or updates a "Polyfills can be removed" pull request from the `sync-polyfills` branch when some polyfill is no longer needed by any target.
  - The PR holds the result of `npm run sync:polyfills`. That command removes every such polyfill (code, tests and dependency) and moves its check into `baseSupport`. The PR lists the removed polyfills with the result of `npm test` after removal.
  - The workflow starts Node CI on the branch. If that run doesn't show as the required check, close and reopen the PR to start CI.
  - The workflow closes the PR once nothing is removable.
  - The workflow replaces the branch with a force-with-lease push. Once anyone other than the workflow pushes to the `sync-polyfills` branch, the workflow stops updating, closing or starting CI for that PR, and logs a notice. This holds even when no PR is open. To hand the branch back to the workflow, delete the `sync-polyfills` branch. Closing the PR is not enough.
  - The workflow needs the repository setting "Allow GitHub Actions to create and approve pull requests".
  - If `main` has a gap, the workflow opens a "Browser support target is missing features" issue instead. Assign that issue to Copilot to fix the support gap. The workflow updates an open issue when its content changes and closes it once resolved.
  - If `baseSupport` lags the target, the workflow opens a "baseSupport floor lags the browser support target" issue. It does not block polyfill removal. The workflow closes the issue once `baseSupport` catches up.

## Contributing

### Adding polyfills

Please do not add any polyfills for ECMA features that are Stage 3 or below. We _only_ wish to polyfill features from ECMAScript that are Stage 4 (about to be included in a new years specification) or already specified.

Every polyfill needs a `polyfill` entry in `scripts/features.json` listing the browser-compat-data keys it provides.

### Removing polyfills

Polyfills should only be removed after consulting with the `@github/web-systems` who will determine if a polyfill can be removed. This code is designed to be kept lightweight, we do not want to ship dozens of kb of polyfills. `npm run check:features` warns when no target needs a polyfill any more.

`npm run sync:polyfills` moves each removed polyfill's `global` check into the `baseSupport` const and turns its manifest entry into a `native` one. So `baseSupport` rises with the browser floor. Every polyfill entry in `scripts/features.json` needs a `global`. Every `baseSupport` check needs a `native` entry in that file; update it whenever a check is added or removed by hand.

## License

Distributed under the MIT license. See LICENSE for details.
