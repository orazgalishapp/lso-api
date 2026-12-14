Copy of `lso-web/src/lib/games` and `lso-web/src/lib/stories` (formats, checks, built-in samples, scenes).
The site plays exactly what the API writes, so keep both copies the same: copy from the site, then add `.js`
to relative imports. `test/content.test.ts` checks every built-in sample against these validators.
