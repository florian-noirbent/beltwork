# Translations

Every text a player reads is in `locales/<language>.po`, one file per language, for the web app, the
emails of the API and the names and texts of `gameconfig/`. The reasons are in
[ADR-0024](adr/0024-languages-and-prerendered-pages.md).

## Add or change a text

1. Write it in English in the source:
   - In a component: `<Trans>Cancel upgrade</Trans>`, from `@lingui/react/macro`.
   - In a string: `` t`Upgrade to level ${level}` ``, from `@lingui/core/macro`. Outside of a component it works
     too, since a page never changes its language.
   - With a count: `plural(count, { one: '# unit', other: '# units' })`.
   - In an email of the API: `i18n._({ id: 'email.reset.subject', message: 'The text' })`.
   - In `gameconfig/`: nothing more. The web app passes it through `gameText`, in the mapping of the API's
     answer. A new field is added to `PLAYER_TEXTS` in `scripts/i18n/gameConfigExtractor.ts`.
2. Run `npm run i18n:extract`. It adds the text to every file and removes those that are gone.
3. Write the translation in the `msgstr` of each language.
4. Run `npm run i18n:check`. It fails on a missing translation, and on one that lost a value such as `{level}`.

Never build a sentence from parts: another language has another order. Never compare a displayed text
in code: compare the id behind it. Format numbers and dates with `i18n/format.ts`.

A new journal entry also needs its text in `features/journal/journalText.ts`, from its metadata.

## Write in French

- Use "vous", and the words of the list below.
- Use the typographic apostrophe `’`. A straight one before a `{` turns the value into plain text.
- Put a no-break space before `:`, `;`, `!`, `?` and `»`, after `«`, and between a number and its unit.
- French is about a fifth longer than English. Look at the page at 360 px wide.

| English       | French                 |
| ------------- | ---------------------- |
| mining rig    | vaisseau minier        |
| freighter     | cargo                  |
| cargo         | cargaison              |
| hub           | comptoir               |
| Trade Dock    | quai commercial        |
| Mining Docks  | quais miniers          |
| Storage       | entrepôt               |
| Life Support  | support vital          |
| Coolant Cells | cellules réfrigérantes |
| help crate    | caisse d’aide          |
| batch         | lot                    |
| store         | boutique               |
| wallet        | portefeuille           |

## Add a language

1. Add it to `LANGUAGES` in `packages/contracts/src/languages.ts`.
2. Add its name, its address prefix and its locale to `LANGUAGE_DETAILS` in
   `apps/web/src/i18n/languages.ts`.
3. Run `npm run i18n:extract` and translate the new file.
4. Add it to `CFBundleLocalizations` in `apps/mobile/ios/App/App/Info.plist`, and to `knownRegions` of the
   Xcode project.

The selector, the addresses, the prepared pages, the sitemap and the emails follow from these.

## Search engines

`npm run build` of the web app writes the public pages with their texts (`apps/web/build/prerender.ts`).
To add a page, add it to `PUBLIC_PAGES` in `apps/web/src/prerender/pages.tsx`, with a title and a description.
