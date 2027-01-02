# Dashboard delivery

The Worker serves a single uncached HTML document with styles, the setup form and a small startup script. A setup cookie or Access header lets the browser fetch static resources in parallel with the session check. The server validates identity on API requests. A loading hint grants no access, embeds no credentials and contains no account data.

After a successful status response, the browser starts React and the dashboard. Administration, site operations and AI visibility each load on demand. An older tab may request a file that a new release has replaced. Reload the tab to pick up the current build. The dashboard never silently retries a write.

## Building a section

- Import shared styles from `web/src/bootstrap.ts`. The build includes the stylesheet in the document.
- For an existing section, export its component through the relevant entry point and use the shared lazy loader in `web/src/panels.tsx`. For another independent bundle, add a [Vite library build](https://vite.dev/guide/build.html#library-mode) in `scripts/build-frontend.mjs` and register the entry file with the unused-code checker.
- Run `npm run build` to generate `src/frontend.gen.ts` and `web/static/`. Both are ignored by Git and recreated by the development, test and release commands. The release uploads the five generated scripts in the same version as the Worker. Keep this directory limited to generated scripts. The Worker maps a signed public path to one private file name. It forwards only the method and the file URL to the [Static Assets binding](https://developers.cloudflare.com/workers/static-assets/binding/). [Worker-first routing](https://developers.cloudflare.com/workers/static-assets/routing/worker-script/) keeps the public file names unreachable and preserves application headers.
- Keep the dashboard and its `/assets/` paths under the same Access policy. Avoid proxy rewrites of the HTML or scripts. Each parent bundle names the expected child file and digest. The browser [checks downloaded bytes](https://developer.mozilla.org/en-US/docs/Web/API/RequestInit#integrity) and enforces an exact [script policy](https://developer.mozilla.org/en-US/docs/Web/HTTP/Reference/Headers/Content-Security-Policy/script-src). Only the versioned scripts opt into private immutable caching.

## Reproducing the load test

Set `CHROME_BIN` to the Chrome executable and run `DASHBOARD_BENCHMARK=1 npm run test:e2e` after building. The isolated local fixture uses a synthetic setup session. Chrome emulates 3 Mbps download speed and 80 ms latency at 390 × 844. The timing measures when the expected heading has layout. Bytes include the encoded HTML and downloaded application scripts. API data, headers and icons are excluded.

| Scenario | 0.10.0 median | 0.10.1 median | Earlier bytes | New bytes |
| --- | ---: | ---: | ---: | ---: |
| Setup form | 599.5 ms | 215 ms | 149,840 | 9,067 |
| Dashboard with session and empty cache | 616.5 ms | 581 ms | 149,840 | 101,190 |
| Dashboard with session and warm cache | 591 ms | 216.5 ms | 149,840 | 9,071 |

A fresh 0.20.0 build measured 222.5 ms and 10,085 bytes for setup, 605 ms and 104,757 bytes for a cold authenticated load, and 224.5 ms and 10,090 bytes for an authenticated reload. This includes the expanded portfolio and inbox navigation. The study detail and site operations code loads on demand.

These are four local runs per scenario. Actual results depend on the network, machine, service latency and cache. Separate unthrottled local Chrome traces of the setup form recorded 60 ms and 56 ms for Largest Contentful Paint and zero layout shift in both builds. Field data and interaction latency were outside this test. Browser tests also check that a rejected login loads no dashboard code, cached scripts transfer zero bytes, altered or unauthorized code stays blocked, and a missing panel can recover after a reload.
