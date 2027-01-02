# ADR-0024: Languages, localized addresses and prerendered pages

- Status: Accepted
- Date: 2027-01-02

## Context

The game and its site were in English only. They must be in French too, open in French for a French
browser, and take another language later without a change in every component. Search engines and link
previews must find the pages of each language, while the web app was one empty HTML file that a
script fills in.

## Decision

1. **Lingui, with one file per language.** `locales/<language>.po` holds every text a player reads: the
   web app, the emails of the API, and the names and texts of `gameconfig/`. The English text stands in
   the source and is the key, except for the emails, which have ids. No code compares a language: what
   differs between two is data in `LANGUAGE_DETAILS` (`apps/web/src/i18n/languages.ts`).
2. **The API stays in English.** It sends the names of the game and a journal entry with its metadata,
   and the web app writes both in its language (`gameText`, `features/journal/journalText.ts`). The
   English `description` of an entry remains, for the bots, and for an entry whose metadata the client
   cannot read. The API translates only what it sends by email, in the language of `Accept-Language`.
   A purchase keeps it, since its email leaves later, on a call of the payment provider.
3. **A page has one language from its start to its end.** Many modules hold texts that they read when
   they load, so the language is activated before the app is imported, and the selector is a set of
   plain links that load the page again.
4. **A language has its own addresses.** English keeps the addresses it had, and French has `/fr` in
   front of each. An address with a prefix always opens in its language. On an address without one, it is the
   player's last choice, then the first language of the browser that the game has, then English, and
   the address takes its prefix without another request. The server never redirects by
   language, so a crawler gets at each address the language that the address promises.
5. **The build writes the public pages as HTML.** `apps/web/build/prerender.ts` runs the pages of the site
   in each language and writes them with their title, description, canonical address, the address in every
   other language (`hreflang`), a picture for shared links and, on the landing page, data about the
   game. It also writes `sitemap.xml` and `robots.txt`. Every other address gets `app.html`, which asks
   search engines not to list it. The app draws the page again when it starts, and does not hydrate: the
   written content is hidden from a browser that runs scripts.

## Consequences

- A text added in English without its translation fails `npm run i18n:check`, which CI runs.
- A browser downloads the texts of its own language only.
- The prerendered pages need no server at run time, and the web image stays a static one. Their
  address is that of the public server, unless the build sets `VITE_SITE_ORIGIN`.
- A page whose first render reads the browser cannot be a public page without a guard.
- A link from the API to the web app, such as the one of a password reset, has no prefix: the page then
  opens in the language of the browser.
- A journal entry from before this decision keeps its English text when its metadata lacks something, such as the contents of
  a daily gift, until it is deleted after 90 days.
- The screenshots on the landing page show the game in English.

## Alternatives considered

- **A language parameter or a cookie instead of addresses.** Search engines index one version of an
  address, so the French pages would not be found.
- **Translating in the API.** The journal would keep the language of the moment an entry was written, and
  every answer would depend on a header.
- **Server-side rendering.** It adds a Node.js process to the web image, for pages that change only with a
  release.
