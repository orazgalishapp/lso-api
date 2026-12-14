Copy of `lso-web/src/lib/games` and `lso-web/src/lib/stories` (formats, checks, built-in samples, scenes).
The site plays exactly what the API writes, so keep both copies the same: copy from the site, then add `.js`
to relative imports. `test/content.test.ts` checks every built-in sample against these validators.

`kit/club` is a copy of `lso-web/src/lib/club.ts` (topics), `src/lib/partners.ts` (partners and voices) and the
prompt from the site's old `src/lib/ai/club.ts`. Change the site's copy first, then copy here.
