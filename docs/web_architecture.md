# Web Frontend Architecture Guide

This document explains the current `apps/web` architecture for non-frontend developers.
It focuses on responsibilities, data flow, and how React concepts are applied in this codebase.

## 1. Purpose and Scope

The web app is a React SPA responsible for:

- The landing page that presents the game to visitors (`/`, and `/about` for everybody)
- The public site: help, contact, legal pages, password reset (section 6.8)
- Authentication UX (`/login`, Start now, Google sign-in)
- Authenticated gameplay shell (`/station`, `/journal`, `/map`, `/account`)
- Station canvas interactions (slot selection, build, upgrade, cancel of a construction or
  upgrade, recall of mining rigs)
- Journal history rendering
- Map canvas interactions (pan/zoom/select/scan, sending and recalling mining rigs)
- Rendering API state and sending player actions back to API

The API remains authoritative. The web app does not simulate game state on its own.

## 2. Tech Stack (Web)

- React 19 + TypeScript
- React Router (client-side routing)
- Vite (dev/build)
- Tailwind CSS utilities
- `@beltwork/contracts` + Zod (API route contracts; every response is parsed, section 7.4)
- `@beltwork/domain` (pure game rules the client shares with the API: the mining trip preview,
  the return time of a rig and the mining rate of a launch, section 10; the hub pricing of the
  trip builder, section 7.6; the cycler and the delivery pricing of the contracts, section 7.9)
- Vitest + Testing Library (unit/component tests)
- `axe-core` (the accessibility checks of the component tests, section 15.2)

Entry point:

- `apps/web/src/main.tsx`

App root:

- `apps/web/src/App.tsx`

## 3. High-Level File Organization

`apps/web/src` is organized by responsibility:

- `api/`: the HTTP client driven by the route contracts (`contractClient.ts`), its error
  classes (`errors.ts`) and the base URL of the API (`apiUrl.ts`), shared by every feature
  (section 7.4)
- `features/`: domain-facing modules (auth, catalog, station, journal, market, contracts, wallet,
  leaderboard, objectives, shop, site and chat API, context and state, the live update stream, and
  the effects and sounds that answer to the player, sections 7.15 and 7.16)
- `hooks/`: state orchestration hooks (session and station state) and shared hooks such as the
  clock (`useNowMs`), polling (`usePollingFeed`) and polling replaced by the live update stream
  (`useLiveFeed`)
- `pages/`: route-level screens and page-scoped submodules
- `components/`: shared UI (`StationLayout`, `MiningOperationCard`), and the resilience and
  accessibility parts every page uses: the state messages (`feedback/`), the error boundaries
  (`errors/`), the details panel (`SidePanel`) and the keyboard list of a canvas
  (`CanvasElementList`), section 10.1
- `native/`: what runs in the phone apps only (ADR-0018): the session token, the back button, the
  notifications, the vibration and the splash screen. `outdatedApp.ts` holds whether the API refused the app as too old. `isNativeApp()` tells whether the build is for them
- `types/`: shared front-end types
- `test/`: test environment setup and typed test fixtures

Module rule: a file that exports a React component exports nothing else. Contexts, hooks,
constants and helper functions used by a component live in their own modules, so Vite Fast Refresh
can hot-reload every component file (enforced by `react-refresh/only-export-components`). Each
provider therefore comes as three files: `<name>Context.ts` (context object and value type),
`<Name>Provider.tsx` (component) and `use<Name>.ts` (accessor hook). A module that only builds JSX
without exporting a component, such as the renderer registries (`entityRenderers.tsx`) or
`buildingPanels.tsx`, is also a `.tsx` file; the rule does not restrict its exports.

## 4. React Concepts Used Here

### 4.1 Component Types

This app uses three practical levels of components:

- Route/page components: `LandingPage`, `LoginPage`, `StationPage`, `JournalPage`, `MapPage`, `AccountPage`,
  `LeaderboardPage`
- Layout components: `AuthenticatedShell`, `StationLayout`, `SiteLayout`
- Feature/presentational components: map panels, station panels, building panel variants

### 4.2 Hooks

Hooks are the main unit of behavior:

- `useSessionProfileState`: auth session lifecycle and account settings actions
- `useStationState`: the station and map state, composed from `useStationSnapshot`,
  `useMapSnapshot`, `useDueEventRefresh` and `useStationCommands` (section 8.2)
- `useAuthSession`, `useStation`, `useJournalNotifications`: safe context accessors
- `useNowMs`: the current time, re-read at a fixed interval while a component shows a live
  countdown or live progress (section 8.2)
- `useDocumentTitle` and `useScrollToStart`: the browser tab and the start position of a page of the
  public site (section 6.8)
- `useDialogFocus`: the keyboard behaviour of a dialog (focus on open, Tab kept inside, Escape,
  focus return), section 10.1

### 4.3 Context Providers

The app uses React Context for app-wide state sharing:

- `AuthSessionProvider` wraps the whole app
- `StationProvider` wraps authenticated routes
- `WalletProvider` wraps the authenticated shell inside `StationProvider` and holds the player's
  balances (section 7.7)
- `JournalNotificationsProvider` wraps the authenticated shell and reacts to refresh-driven journal updates
- `ShopProvider` wraps the authenticated shell inside it and holds the store and the purchase in
  progress (section 7.13)
- `PopupQueueProvider` wraps `StationLayout` and shows the popups of the shell one at a time
  (section 10)
- `CatalogProvider` wraps the authenticated pages inside `StationLayout`, and renders them only
  once the game catalog is loaded (section 7.5)

This avoids prop drilling and keeps pages focused on UI behavior.

### 4.4 Effects and Derived State

Patterns used heavily:

- `useEffect` for initial fetch, async lifecycle work, timers and subscriptions to browser APIs
  (`ResizeObserver`)
- `useLayoutEffect` for drawing on a canvas that shares its camera with other layers, so all of them
  change in the same frame
- `useMemo` for derived collections (`mapEntities`, selected entity)
- `useCallback` for stable action handlers passed to child components
- `useEffectEvent` for logic an effect calls but must not depend on (queueing journal banners)

Effects never call `setState` synchronously in their body (enforced by
`react-hooks/set-state-in-effect`). Values that follow from props or state are computed during
render. State that must be adjusted when an input changes is adjusted during render with a guard
(see `useCanvasCamera`, section 13.1), following
[Adjusting some state when a prop changes](https://react.dev/learn/you-might-not-need-an-effect#adjusting-some-state-when-a-prop-changes).
Effects only call `setState` from callbacks (timers, observers, resolved promises).

## 5. Runtime Composition (Route and Provider Tree)

```mermaid
graph TD
    A[main.tsx] --> B[BrowserRouter]
    B --> C[App]
    C --> EB[AppErrorBoundary]
    EB --> D[AuthSessionProvider]
    D --> E[AppRoutes]

    E --> AB["/about -> RouteErrorBoundary -> LandingPage (lazy)"]
    E --> SL[SiteLayout]
    SL --> SP["RouteErrorBoundary and Suspense per lazy page: help, contact, legal, password reset, page not found"]
    E --> F{hasSession}
    F -->|false| LA["/ -> RouteErrorBoundary -> LandingPage (lazy)"]
    F -->|false| G["/login -> RouteErrorBoundary -> LoginPage"]
    F -->|true| AS["AuthenticatedShell (lazy)"]
    AS --> LU[LiveUpdatesProvider]
    LU --> H[StationProvider]
    H --> W[WalletProvider]
    W --> I[JournalNotificationsProvider]
    I --> SH[ShopProvider]
    SH --> PQ[PopupQueueProvider]
    PQ --> J[StationLayout]
    J --> O[CatalogProvider]
    O --> AW["AwaySummaryDialog, SaveAccountPopup, DealPopup, PaymentPopup, PurchaseCelebration"]
    O --> RB["RouteErrorBoundary and Suspense per lazy page"]
    RB --> K["/station/* -> StationPage"]
    RB --> L["/journal -> JournalPage"]
    RB --> M["/map -> MapPage"]
    RB --> P["/market -> MarketPage"]
    RB --> R["/contracts -> ContractsPage"]
    RB --> Q["/leaderboard -> LeaderboardPage"]
    RB --> N["/account -> AccountPage"]
    RB --> ST["/store -> StorePage"]
```

Every page renders inside its own `RouteErrorBoundary`, and `AppErrorBoundary` surrounds the whole
tree (section 10.1). A page that throws while rendering shows a fallback in its place while the
shell keeps working.

Key point: `StationProvider` state is shared across station/map/account pages, while `/journal`
uses the same authenticated shell but fetches its own page-local history data. Shell-wide
completion banners are driven separately by journal polling after successful refreshes and at each
`journal` event of the live update stream. `LiveUpdatesProvider` wraps the whole shell, so one
stream serves every page (section 7.11).
`CatalogProvider` sits inside `StationLayout`, so the shell (navigation, logout, banners) shows
at once and the catalog loads in parallel with the station; only the page waits for it. It stays
mounted from one page to the next, so the catalog loads once.
`WalletProvider` sits inside `StationProvider`, because it loads the balances again each time the
station's refresh revision rises (`snapshotRefreshRevision`, section 7.7).

## 6. Route Architecture and Responsibilities

### 6.1 `App.tsx`

Responsibilities:

- Chooses route tree based on auth state
- Shows "Starting Beltwork..." as a status line while the session bootstrap runs
- Shows the landing page at `/` without a session, and redirects `/` to `/station` with one. `/about`
  shows it to everybody
- Lists the pages of the public site in a second table (`SITE_PAGES`), inside `SiteLayout`. Its last
  entry takes any address that no other route takes and shows "Page not found" (section 6.8)
- Frames the login page and the shell with `GameFrame`: the height of the window, over a painted
  background. The landing page and the site scroll with the window and stand outside it
- Lists the shell pages in one table (`SHELL_PAGES`: path, name, lazy page). Each one becomes a route
  wrapped in its own `RouteErrorBoundary` and `Suspense`, and a path under one of them gets the station
  background instead of the login background
- Wraps the login page in a `RouteErrorBoundary` and the whole app in `AppErrorBoundary`
- Wires login actions (`startNowAsGuest`, `signIn`, `signInWithGoogleToken`)
- Splits the code (`lazyPage`, `components/errors/lazyPage.ts`): the landing page and each shell
  page are chunks of their own, and so is `components/station/AuthenticatedShell.tsx`, which holds the providers and the
  layout around the pages. The landing page and the pages of the site download during the session check of their address. The login page
  is in the entry chunk and downloads none of them. With a
  session, the current page downloads together with the shell, and the other pages two seconds later,
  so a navigation usually shows its page at once. A page still downloading shows "Loading the <name>
  page..." in its place, inside the shell. Section 10.1 says what a failed download shows

### 6.2 Station Route Surface

`StationPage` is a small route shell:

- `/station` -> `StationHomePage`; `building` names a building type whose panel the page opens
  (`stationBuildingPath` of `features/station/stationLinks.ts`), and the next selection drops it
- `/station/*` -> local station-area not-found panel

This intentionally rejects old nested sections like dashboard/factories/buildings.

### 6.3 Journal Route Surface

`/journal` renders a dedicated `JournalPage` under the authenticated shell.

- Fetches `GET /v1/journal/events`
- Renders completed player-facing events with filters and cursor pagination, both held by
  `useJournalEvents` (section 7.3)
- Lights the entries that are newer than all that this browser showed before (`useSeenJournal`, by
  player in `localStorage`)
- Offers one type filter option per type of the journal event type registry, in its order, and
  labels each entry with its type's label (`features/journal/journalEventTypes.ts`)
- Uses page-local loading, empty, and error states

### 6.4 Market Route Surface

`/market` renders `MarketPage` under the authenticated shell (section 9.6). The query parameter
`hub` names the hub whose commodities and trip builder are open (`/market?hub=<id>`), so a link
from elsewhere, such as the hub panel of the map (section 9.3), can open the builder of that hub. Without it, or with an
id no hub has, the page opens the first hub. Choosing a hub in the list writes it to the URL.
The query parameter `sell` names a resource to sell (`/market?sell=<resourceId>`), which the
"Sell" shortcut of the storage panel opens (section 11.2): without `hub`, the page opens the hub
that bids the most for the resource among those that buy it now, and the trip builder starts with
a sale line of it (section 7.6). The page then writes that hub to the URL (`hub`, replacing the
history entry), so the hub and the trip being built stay when a later load, or the player's own
sale, moves the highest bid to another hub. When no hub buys the resource now, the first hub is
opened and written. With a Trade Dock, the trip section of a hub that does not buy the resource now
says so. Choosing a hub in the list drops `sell`.

With `destination=cycler` (`/market?destination=cycler`) the trip goes to the week's Aldrin Cycler
instead of a hub: no hub is selected and the page shows the delivery builder (section 9.6). The
query parameter `contract` names the contract of its first delivery line
(`/market?destination=cycler&contract=<id>`), which the "Deliver" link of the contracts page opens
(`contractDeliveryPath`, section 7.9). Choosing a hub in the list drops both.

### 6.5 Leaderboard Route Surface

`/leaderboard` renders `LeaderboardPage` under the authenticated shell (section 9.7). `station`
names a station whose owner the page shows, wherever they stand (`leaderboardStationPath` of
`features/leaderboard/leaderboardLinks.ts`). The panel of a station on the map opens it, and a row
of the board opens `/map?station=<id>` (`mapStationPath` of `features/station/mapLinks.ts`).

### 6.6 Authenticated Shell

`StationLayout` provides:

- Sidebar navigation: `/station`, `/journal`, `/map`, `/market`, `/contracts`, `/leaderboard`.
  The contracts entry appears only when the station's Trade Dock has reached the level
  from which contracts open (decision D30, ADR-0011, section 12), from `useContractsUnlocked`
  (section 7.9): contracts are late game, so a station below the gate sees no entry
- The Store button (`StoreLink`), pinned above the commander card, and one more in the header below
  `lg`, where the menu is closed. Both show only while the store has something to sell or the
  player has a VIP subscription (`isStoreShown`, section 7.13)
- Commander card, the link to `/account`, and under it one line of links to the public site
  (`SiteLinks`), which the account page repeats. They navigate inside the app
- The menu is a fixed sidebar from the `lg` breakpoint (1024 pixels) up. Below it, a Menu button
  (`aria-expanded`, `aria-controls`) opens it as a drawer over the page, which takes the focus,
  keeps Tab inside and closes on Escape, its "Close menu" button or a pointer on the backdrop
  (`useDialogFocus`, section 10.1). A closed drawer is `invisible`, so Tab does not reach its
  links off screen
- The player's credits and credits in transit (`WalletBalance`, section 10), a button that opens
  the wallet ledger (`WalletLedger`) in a `SidePanel`
- Shell-wide completion banners for newly detected journal events (`JournalBanners`), under the top
  bar. At most two show at a time, warnings first (`bannerQueue.ts`), and a link says how many more
  the journal holds. The overlay is a polite live region (`aria-live="polite"`), so a screen reader announces each new banner, and
  each banner is a labelled group
- The effects of the shell (section 7.15): `EffectsLayer`, the canvas over the page, and
  `HudFeedback`, which flies credits and goods to the top bar. `PageTransition` slides a new page in
  from the side of its entry in the menu (`navItems.ts`), and `NavMarker` glides to that entry
- `usePresence` (`features/presence`), which tells the API once a minute that somebody uses the page,
  so that a play session has its true length (ADR-0021)
- The "While you were away" dialog (`components/station/AwaySummaryDialog.tsx`, roadmap item
  `P8-02`). It sits inside `CatalogProvider`, next to the page, and on mount and each
  time the player comes back to the page (`onPlayerReturn` of `src/api/playerPresence.ts`: the tab
  becomes visible, or the first input after five minutes without one) reads
  `GET /v1/journal/away-summary`. When a summary waits, it shows a modal dialog with the time away, the number of journal entries, one section
  per kind (mining, construction, production, hub trips, deliveries, contracts closed, warnings,
  from `awaySummarySections` of `awaySummaryModel.ts`, in the catalog's names) and a link to the
  journal. Closing it marks the summary seen (`POST /v1/journal/away-summary/seen`), so it shows
  again after a reload that came first. After an absence that left no journal entry and no closed
  contract, it says that nothing finished and links to the rigs at home and the factories without a
  job (`idleItems`). A failed request shows nothing. The completion banners seed their anchor with the
  newest entry when the shell mounts, so the entries of the absence already in the journal appear
  in the dialog and not as banners; an entry that the settle of the first reads writes after that
  seed can also appear as a banner. The dialog is modal for the keyboard (`useDialogFocus`,
  roadmap item `P8-03`): it takes the focus when it opens, Tab and Shift+Tab stay inside it,
  Escape closes it like its Close button, and the focus then returns where it was
- The popups of the store and of the account (section 10), which take turns with that dialog
- The station status bar (`StationStatusBar`, section 10)
- The guided first session in the sidebar (`StationGuide`, sections 7.10 and 10)
- The world chat under the page (`WorldChat`, sections 7.12 and 10)
- Disconnect behavior and route return to `/login`

### 6.7 Contracts Route Surface

`/contracts` renders `ContractsPage` under the authenticated shell (section 9.8). Without a query
it shows the current contract week. The query parameter `week` names a past week by a UTC date of
it (`/contracts?week=2026-12-28`), which the week selector writes; the page then shows that week's
final boards, read-only. The query parameter `board` names a contract of the week whose full
leaderboard is open (`/contracts?board=<id>`, with `week` kept). The page is open to every player by
its address, but the shell links to it only at the Trade Dock gate (section 6.6).

### 6.8 Public Site

The pages of `features/site/sitePaths.ts` open with and without a session. `SiteLayout` gives them
one header and one footer, which the landing page uses too. The header's button is "Log in", or
"Back to your station" with a session. A page builds its content with `SitePage` (title of the page
and of the browser tab, a column of about 70 characters) and `SiteSection`, which styles plain
elements so that a text needs no class names. The browser tab says "Beltwork" everywhere else.

- `/about`: the landing page. With a session its buttons lead back to the station, so it never
  creates a guest
- `/help` and `/legal/terms`, `/legal/sales`, `/legal/privacy`, `/legal/notice`: texts
- `/contact`: the contact form. `?topic=report` selects a topic, which the chat opens from a refused
  message
- `/forgot-password`: asks for a reset link. Its answer never says whether the account exists
- `/reset-password#token=...`: opened by the email. The page keeps the token in memory and takes it
  out of the address at once. A new password signs the player in
- `/chat-report#token=...`: opened by the email about a reported chat message, for the publisher only.
  It handles the token in the same way (`hooks/useHashToken.ts`)

The two forms that need an email from the server show `EmailUnavailable` instead while
`GET /v1/site` says that it cannot send any. A form that fails keeps what was typed. The contact
form holds a field that only a bot fills in (`HoneypotField`).

No page of the site loads a script of Google or Stripe. `public/robots.txt` lets crawlers read
everything but `/reset-password` and `/chat-report`; nginx serves it as a file.

## 7. Feature Modules (Role of `features/`)

## 7.1 Auth Feature (`features/auth`)

Files:

- `api.ts`: all auth HTTP calls
- `authSessionContext.ts`: context object and `AuthSessionContextValue` type
- `AuthSessionProvider.tsx`: context provider exposing auth state/actions
- `useAuthSession.ts`: context access hook
- `GoogleSignInButton.tsx`: Google Identity script integration and button rendering; in the phone apps, the phone's own Google sign-in
- `appleSignIn.tsx`: the buttons of Sign in with Apple, in the iPhone app only (`native/phoneSignIn.ts`)

What this feature owns:

- Session bootstrap flow
- Login/start-now/logout commands
- Account update and Google linking commands
- Password reset and account deletion
- Profile shape used by UI

## 7.2 Station Feature (`features/station`)

Files:

- `api.ts`: station, production, mining and map HTTP calls, through `callRoute` (section 7.4).
  `startProduction(buildingId, order)` and `stopProduction(buildingId)` call the production
  routes (`PUT` and `DELETE /v1/station/buildings/:id/production`) and return the station
  snapshot they answer
- `snapshotMapping.ts`: maps the parsed station and map bodies to the view models of
  `types/app.ts`
- `stationContext.ts`: context object and `StationContextValue` type
- `StationProvider.tsx`: context provider for station/map state
- `useStation.ts`: context access hook
- `tradeDock.ts`: `hasBuiltTradeDock(buildings)`, whether the station has a Trade Dock at level 1
  or more, which it needs to trade (decision D22); the storage panel shows its "Sell" shortcut
  only then (section 11.2)
- `iconPaths.ts`: icon path conventions: the folder of each icon family under
  `/assets/icons` (`getIconPath(family, iconId)`), the fallback icon of each family, and the
  asteroid, station, hub and cycler icons and the commander portraits
  (`getCommanderPortraitPath(portrait)`, `players/player_commander_v<n>.png`), which are not in the
  catalog. A hub's icon depends on
  its operator (`getHubIconPath(operator)`, `hubs/hub_mars.png` and `hubs/hub_moon.png`, entries of
  `gameconfig/game_assets.json`); while it is missing, the map draws the hub as a disk in its
  operator's colour, and an `<img>` falls back to the station icon. The week's cycler is drawn as
  the ship of a faction that a hash of the week's id picks (`cyclerFaction`, `getCyclerIconPath`,
  `cyclers/cycler_mars.png` or `cycler_moon.png`), as the Aldrin Cycler (`aldrin_cycler.png`, roadmap
  item `P7-11`) while that ship is not generated, and as an amber disk while no image loads.
  Several entities have more than one image, and the helpers pick among the images that exist,
  from the list `build/optimizedImages.ts` serves as the module `virtual:beltwork-images` (empty
  under Vitest): a built building shows the look of the highest stage at or below its level
  (`getBuildingIcon`, `<icon>_lv<level>`, the `icon_level_visuals` of `buildings.json`), drawn
  at a scale that grows with the level its look starts at (`buildingIconScale`, from 0.5 for the
  base look to 1), on the painted pad, so every look keeps one scale on the station canvas, an
  asteroid one of its template's variants (`getAsteroidIconPath`, `<icon>_v<n>`), and a station one
  of the variants of its visual tier (`getStationIconPath(tier, id)`, `station_t<tier>_v<n>`),
  else of the highest tier below that has some, else `default_station`. A variant is picked from
  an FNV-1a hash of the entity's id (`hashId`), so an entity keeps its image
- `mapElements.ts`: `toMapElements(snapshot)`, the selectable elements of a map snapshot
  except the cycler, in drawing order (stations, hubs, asteroids as `driftAsteroids` placed them); `placeCycler(cycler, nowMs)`, the
  week's cycler at an instant with `cyclerPosition` of `@beltwork/domain` (`null` before its week
  opens and from its `closesAtMs` on); `withPlacedCycler(elements, placed)`, the elements with the
  placed cycler last; `findMapElement(elements, ref)`, the element a selection or a hover names; and
  `selectionOnMap(selection, snapshot)`, the selection kept after a map reload (the same element
  while the snapshot still holds it, the cycler while it is the same week's)

What this feature owns:

- API-to-frontend model mapping (`snake_case` -> `camelCase`)
- Station build, upgrade and cancel calls (`cancelStationConstruction(buildingId)` sends
  `PATCH /v1/station/buildings/:buildingId` with `{ "action": "cancel" }`), the move call
  (`moveStationBuilding(buildingId, slotIndex)`), and the discard call
  (`discardGoods(resourceKey, amount)` sends `POST /v1/station/inventory/discard`)
- Mining start and recall calls (`POST /v1/mining/operations`,
  `PATCH /v1/mining/operations/:operationId`)
- Map snapshot fetch and asteroid scan call. `fetchMapSnapshot(area?)` takes an optional
  `MapArea` and sends it as the `bbox` query parameter of `GET /v1/map`. The map page calls it
  without an area today, so it loads the whole world. The `MapSnapshot` it returns holds the
  trading hubs (`hubs`: id, name, operator and position, decision D10), the player's `scanArea`
  (`null` without a built scanner), the course of every asteroid (`MapAsteroidCourse`), and the
  week's `cycler` (`MapCycler`: the week's id, `opensAtMs`, `closesAtMs` and the stored path, with
  no position, ADR-0011).
- Icon path conventions. Which icon a resource, building type or blueprint uses comes from the
  catalog (section 7.5); this feature only knows where each family of icons lives.

## 7.3 Journal Feature (`features/journal`)

Files:

- `api.ts`: journal HTTP calls, through `callRoute` (section 7.4): a page of the journal, and the
  read and seen mark of the "While you were away" summary (section 6.6)
- `journalMapping.ts`: maps the parsed journal page body to the view models of `types/app.ts`
- `journalNotificationsContext.ts`: context object and value type for completion banners
- `JournalNotificationsProvider.tsx`: detects new journal events after each shell refresh and at
  each `journal` event of the live update stream (section 7.11), and queues banners that dismiss
  themselves
- `useJournalNotifications.ts`: context access hook
- `journalBannerPresentation.ts`: banner theme and tagline per importance (`Needs attention` for a
  warning, `Completion registered` otherwise)
- `journalEventTypes.ts`: the label of an event type and the journal page's `event_type` filter
  options, both read from the journal event type registry of `@beltwork/contracts`
  (`JOURNAL_EVENT_TYPE_REGISTRY`); an entry of a type the registry does not know is labelled
  `Archive`
- `journalFilters.ts`: the default filters, which the journal page and the banners share, the date
  range and importance options, and the text that sums up the active filters
- `useJournalEvents.ts`: the journal page's filters and entries. It loads the first page again when
  a filter changes, appends older pages without repeating an entry, and drops an answer that
  belongs to earlier filters

## 7.4 API Client and Response Types

Response types come from `@beltwork/contracts`, never from the web app. The web app declares no
type for a request or a response body: each one is the type the package infers from its Zod
schema (`StationSnapshotResponse` from `stationSnapshotResponseSchema`), and enumerations that are
part of the wire format (`AuthType`, `StationBuildingStatus`, `MiningOperationStatus`,
`JournalImportance`, `JournalDateRange`, `JournalEventType`) are imported from the package too.
`docs/route.md` names the contract and the schemas of every route.

Every HTTP call goes through `callRoute(route, inputs)` in `src/api/contractClient.ts`, with a
route contract of `apiRoutes`, and then `apiFetch` (`src/api/apiFetch.ts`), which adds the session: the
cookie, or a bearer token in the phone apps. It sends the request to the path of the contract under the base URL
of `resolveApiBaseUrl` (`src/api/apiUrl.ts`): the build's `VITE_API_URL`,
`http://localhost:3000` when it is not set, and the page's own origin when it is empty, as in the
release images, where the production proxy routes `/v1/` to the API. The Content-Security-Policy
of the build allows connections to that API and nowhere else (`apps/web/build/`,
`docs/architecture.md`, section 4.9). The contract gives the method and the path, and types the inputs:
`params`, `query` and `body` are required, with the input type of their schema, exactly when the
contract declares them. The response is checked against the same contract before anything reads
it:

- `200`: the body is parsed with the contract's `200` schema and returned with its type.
- An error status the contract declares, or one of `requestErrorResponses` (errors any request
  can get, such as `404 not_found` or `500 internal_error`): the body is parsed with the schema
  of that status, and the call throws `ApiRequestError` (`src/api/errors.ts`) with the `status`,
  the envelope's `code` and the parsed `body`. `apiErrorCodeOf(error)` reads the code, for example
  `google_identity_in_use` in `AccountPage`. A caller that needs the `details` of an error, such
  as the market page for `409 price_moved` and the refusals by a quantity cap, parses `body` again with
  the schema of that error.
- A field the contract does not know is dropped (`parseFromApi`), here and in the
  events of the live update stream. The page keeps the contracts it was built with, so a tab left
  open over a deployment keeps working when an answer gains a field. A field that is missing or has
  another type still fails.
- A `5xx` that no contract declares (a proxy or gateway error): `ApiRequestError` with no code
  and a `null` body.
- Anything else, a body that fails its schema, a body that is not JSON or another undeclared
  status: the call throws `ApiContractError`, whose `issues` list what failed. The body is never
  used. `callRoute` also writes the error to the console (`console.error`), since callers show
  their usual failure state for it and the disagreement would otherwise leave no trace.

A route whose contract is `idempotent` (building, upgrading, launching and recalling a mining
rig) is sent with an `Idempotency-Key` header (`docs/route.md`, section 1.10). The key is the
caller's `idempotencyKey` input, which only such a route accepts, or a new one for each call
(`newIdempotencyKey`, 32 hexadecimal characters from `crypto.getRandomValues`, which also exists on
a page served over plain HTTP from a LAN address, unlike `crypto.randomUUID`). When the request
fails on the network or gets a `502`, `503` or `504`, `callRoute` sends it again with the same key
after 0.5 and then 2 seconds (`IDEMPOTENT_RETRY_DELAYS_MS`), and handles the outcome of the last
attempt as above. The API runs the command at most once per key, so a command whose answer was
lost is neither lost nor run twice. Every other route is sent once. The feature `api.ts` modules
pass no key today: each click is a new command.

Callers treat both errors like any failed request: the station and map loads show their
`unavailable` state, the journal shows its retry state, and a session bootstrap that fails shows
the sign-in page. Two auth calls keep their old leniency for error statuses only:
`bootstrapSession` reads any `ApiRequestError` as signed out, and `logoutSession` ignores one. A
body that breaks the contract still throws in both.

The `api.ts` of each feature maps the parsed body to the camelCase view models of `types/app.ts`
(with `features/station/snapshotMapping.ts`, `features/journal/journalMapping.ts`, and
`toProfile` in `useSessionProfileState`). The view models are the shapes the UI works with, not
copies of a response: their wire-format fields take their types from the contracts, so a schema
change that a mapper or a view does not handle fails the type check.

Web tests build their API bodies from the same schemas, with the builders of
`src/test/fixtures/apiResponses.ts`. Each builder (`buildStationSnapshotResponse(overrides)`,
`buildJournalEvent(overrides)` and so on) merges the overrides over a valid default and parses
the result with the schema, so a fixture the API could not send fails the test that builds it.
`routeResponse(route, status, body)` and `requestErrorResponse(status, body)` wrap a checked body
in the `Response` a stubbed `fetch` returns. Only tests of how a body that breaks the contract is
rejected use `unvalidatedJsonResponse`; they call `captureContractErrorLog()` first, to keep the
logged error out of the test output and to assert on it.

`@beltwork/contracts` and `@beltwork/domain` export their TypeScript sources under the
`@beltwork/source` condition. `vite.config.ts` resolves that condition first
(`resolve.conditions`) for the dev server, the production build and Vitest, and
`tsconfig.app.json` declares it in `customConditions` for the type checker. The web app therefore
bundles the package sources and does not need the packages to be built first, which the web
Docker image relies on. The type checker reads those sources with the web app's options, so the
packages use no syntax that `erasableSyntaxOnly` refuses, such as constructor parameter
properties. The web app imports the domain for
read-only maths only (ADR-0002): the mining panels preview a trip with its mining rules, and the
market page prices trade lines with its hub pricing (section 7.6).

## 7.5 Catalog Feature (`features/catalog`)

Files:

- `api.ts`: `fetchCatalog()`, the call of `GET /v1/catalog` through `callRoute` (section 7.4)
- `catalog.ts`: `createCatalog(response)`, which builds the `Catalog` view model from the parsed
  body, and its types
- `catalogContext.ts`: context object and `CatalogState` type (`loading`, `ready` with the
  catalog, or `failed`)
- `CatalogProvider.tsx`: loads the catalog once and renders its children only when it is ready;
  while it loads it shows a status line, and when the request fails it shows the failure with a
  retry button
- `useCatalog.ts`: context access hook; returns the `Catalog` and throws outside a ready
  `CatalogProvider`

What this feature owns:

- Display names, descriptions and icons of resources, building types and blueprints. No other
  module formats an id into a name or maps an id to an icon: `StoragePanel`, `EmptySlotPanel`,
  the building panels (through `BuildingPanelShell`), the station canvas and `AsteroidPanel` read
  them from the catalog.
- The lookups. `Catalog` has one section per kind (`resources`, `buildings`, `blueprints`). Each
  section lists its entries in config order (`all`) and looks them up by id: `get(id)` returns the
  entry or `undefined`, `name(id)` and `iconPath(id)` never fail. An id the catalog does not list
  shows as the id itself with the fallback icon of its family, so a stale id cannot break a page.
- The largest batch of a production order (`maxBatchCycles`, the `max_batch_cycles` of the
  response), which bounds the batch input of the factory panel, so the web app does not repeat
  the config value.
- The default price tolerance of a trade line (`defaultPriceTolerancePermille`, the
  `default_price_tolerance_permille` of the response), the setting of the market page until
  the player changes it (section 7.6).
- Icon paths. The response gives each entry an icon id from `gameconfig/` (such as `res_carbon`
  for `carbon_materials`), and `createCatalog` turns it into a path with `getIconPath` of
  `features/station/iconPaths.ts`.

Caching: the API sends the catalog with an `ETag` and `Cache-Control: no-cache`. The browser keeps
the body in its HTTP cache and revalidates it with `If-None-Match` on each load. When nothing
changed, the API answers `304` and `fetch` resolves with the cached body as a `200`, so
`callRoute` never sees the `304` and the web code has no cache of its own. Were a `304` to reach
`callRoute` anyway, it would throw an `ApiContractError`, since a `304` has no body to return.

How pages use it: components call `useCatalog()`. Code outside React gets what it needs as data:
`StationHomePage` resolves the name and icon path of each building into the `presentation` of its
station slot entity (`BuildingPresentation`), which the canvas (`drawStationScene`), the renderer
labels and the panels read.

Tests use the catalog fixture: `buildCatalogResponse(overrides)` in
`src/test/fixtures/apiResponses.ts` is a small catalog parsed with `catalogResponseSchema`, in
which some names differ from the id written in title case (`water` is "Water Ice") so a test can
tell a catalog name from a formatted id. Its `max_batch_cycles` is 50, not the 1000 of the game
config, so a test can tell the catalog's bound from a hard-coded one, and its
`default_price_tolerance_permille` is 20, not the 10 of the game config, for the same reason. `buildTestCatalog()` (`src/test/fixtures/catalog.ts`)
builds the `Catalog` from it, and `CatalogTestProvider` (`src/test/fixtures/CatalogTestProvider.tsx`)
provides it ready to a component under test, without a request.

## 7.6 Market Feature (`features/market`)

The data, the pricing and the trip state of the market page (`/market`, section 9.6), from the hub
market design of ADR-0009. Every price the page shows before a commit is an estimate that binds
nobody (ADR-0009, section 3).

Files:

- `marketModels.ts`: the view models of the page (`MarketHub`, `MarketCommodity`,
  `MarketTradeDock`, `MarketTrip`, `MarketSnapshot`) and their mapping from `GET /v1/hubs` and
  `GET /v1/trade/trips`; the trips of the snapshot are
  `null` while they load. A
  `MarketTrip` goes to a hub (`hubId`) or to the cycler (`destination: 'cycler'`, `hubId: null`,
  and the `meetingPoint` fixed at commit, where the map draws its freighter going).
  A commodity keeps its pricing
  parameters in the shape of the domain's hub pricing (`HubCommodityParameters`).
- `api.ts`: the calls through `callRoute` (section 7.4). `fetchMarketSnapshot()` loads the hubs
  with the Trade Dock and the trips in parallel,
  and shows the hubs as soon as they arrive, since the trips settle the station first;
  a player without a station has no trip (`404 station_not_found`). `fetchPriceHistory` and
  `commitTrip` call the price history and the commit, which sends an idempotency key. The page
  does not call the quote route: the browser prices the trip, and the commit checks the limits.
- `useMarketFeed.ts`: the hook of the snapshot, `usePollingFeed` with a period of `null` (section
  8.3): it loads once when the page that uses it opens and the browser tab is visible, and neither
  polls nor follows the live update stream (ADR-0014, section 6). Hub volumes are large, so a price
  moves slowly, and the commit of a trip prices it again on the server. `refresh()` loads at once;
  the market page calls it after a sent trip, and the error states call it to retry.
  `useRefreshOnReturn.ts` calls it when a freighter is home, which frees it for another trip. `MarketCacheProvider`, in the authenticated shell, keeps the last
  snapshot between two visits: a page shows it at once (`isFromCache`) until its own load ends. The
  sell shortcut waits for that load, because it fills its line only once.
- `tripEstimate.ts`: the live estimate of the trip builder. `estimateTrip` prices the filled lines
  with `quoteTrip` of `@beltwork/domain` on the stocks and parameters of the last snapshot, the
  same function the quote route calls, so the estimate needs no request per keystroke. It returns
  the quote, or the largest quantity that fits each line the stock cannot take, or the lines the
  hub does not trade, or the sale lines that would pay nothing once the commission is taken: every
  refusal the quote route gives at the same stocks (ADR-0013). `limitTotalCredits` turns an estimate into the `limit_total_credits` of a
  line: `floor(estimate * (1000 - tolerance) / 1000)` for a sale and
  `ceil(estimate * (1000 + tolerance) / 1000)` for a purchase, the tolerance in thousandths.
  `cargoLoad` sums the units of each leg and `activeTripCount` the freighters away.
  `maxLineQuantity` is the most a line can trade given the others: the goods held for a sale, what
  the wallet can pay for a purchase, the cargo left and the hub's stock. It does not know the free
  storage, which the API checks.
- `tripBuilder.ts`: the reducer of the trip builder. A trip is committed straight from `editing`
  (`committing`), with the estimate of the browser and the limits of the player's tolerance
  (`commitLinesOf`): the API refuses a price that is worse than a limit, so a trip within the
  tolerance needs no confirmation. A `409 price_moved` opens `confirming` with the fresh prices of
  the refusal beside the ones they replace (`movedFrom`), and a new idempotency key: the player
  sends the trip at the new price or goes back. A refusal by a quantity cap (`409 hub_stock_limit`,
  the hub's stock moved since the snapshot) goes back to `editing` with the largest quantity that
  fits each refused line, which the player can take with one click, and with the cap that refused
  (`refusedBy`), so that the line says why it does not fit (`quantityLimitMessage` in
  `pages/market/marketPresentation.ts`). After any other failure the answer may be lost, so the
  same lines sent again carry the same key (`retryKey`) and the trip leaves at most once. If the
  limits changed before that retry (another tolerance, or prices loaded again), the API answers
  `422 idempotency_key_reused`, which the page reports as a trip already sent
  (`tradeErrorMessage`). A sent trip empties the builder and is kept as `sentTrip`.
- `usePriceTolerance.ts`: the price tolerance, a setting of the market that the browser keeps
  (`localStorage`), so it applies to every trade and does not follow the player to another device.
- `tradeErrors.ts`: reads the `details` of `409 price_moved` (`priceMovedDetailsOf`) and of the
  refusals by a quantity cap, `409 hub_stock_limit` (`quantityLimitRefusalOf`, which also gives the
  code of the cap), from the `body` of an
  `ApiRequestError` with the schemas of `@beltwork/contracts`.
- `hubLink.ts`: `marketHubPath(hubId)` builds `/market?hub=<id>` (`MARKET_HUB_PARAM`), the link
  of the map's hub panel that the market page reads (roadmap item `P7-09`).
- `sellShortcut.ts`: the "Sell" shortcut of the storage panel (roadmap item `P7-05`).
  `marketSellPath` builds `/market?sell=<resourceId>` (`MARKET_SELL_PARAM`), `hubForSale` picks the
  hub with the shortest trip among those that buy the resource now for at least 90 percent of the
  best bid (then the highest bid, then the first), and
  `saleShortcutTripBuilderState` is the first state of the trip builder with one sale line, built
  with the builder's own reducer. The line's quantity is `saleShortcutQuantity`: the least of what
  the station holds, the `cargo_units` of one leg and what the hub buys before its stock is full.
  No line is added without a Trade Dock or at a hub that does not buy the resource.

The tolerance is the catalog's `defaultPriceTolerancePermille` (one percent in the game config)
until the player changes it. It is above zero so that a small trade by another player between the
estimate and the commit does not ask the player to confirm a new price.

## 7.7 Wallet Feature (`features/wallet`)

The player's credits (roadmap item `P7-05`, ADR-0008). Credits pay for hub trades only: no
building or upgrade costs credits (decision D8), so the station's construction panels never show
them. A guest has a wallet like any other player.

Files:

- `walletModels.ts`: the view models `Wallet` (balance and credits in transit) and
  `WalletEntryRow` (one ledger entry) and their mapping from `GET /v1/wallet` and
  `GET /v1/wallet/entries`, and the labels of the entry kinds (`ledgerEntryKindLabel`) and of the
  two accounts (`walletAccountLabel`).
- `creditsFormat.ts`: `formatCredits`, the text of an amount of whole credits (`12,345 cr`), which
  the shell header, the ledger list and the market page share.
- `api.ts`: `fetchWallet` and `fetchWalletEntries(cursor)` through `callRoute` (section 7.4). Both
  give `null` for a player created before the ledger (`404 wallet_not_found`).
- `walletContext.ts`, `WalletProvider.tsx`, `useWallet.ts`: the balances of the shell. The
  provider loads them at once and again each time `snapshotRefreshRevision` of `useStation`
  changes: after a station command and after any reload of the station, such as the one at its next
  change (`next_change_at`, section 8.2). The arrival of a trade trip at its hub is a term of
  `next_change_at`, and `GET /v1/wallet` settles the station first, so the header shows the
  released credits at the arrival without a full reload. `refresh()` loads them now; the market
  page calls it after a commit. A failed load keeps the last balances; a first load that fails
  gives the `error` status.
- `useWalletEntries.ts`: the ledger entries, newest first, a page at a time (`loadMore`). It loads
  the first page again when its `reloadKey` changes and on `reload()`, which drops the later pages
  loaded; the ledger panel passes the balances as the key, so an entry written by an arrival shows
  at the top. `loadMore` does nothing while the first page is loading again, since a page that
  follows the old first page would leave a gap under the new one.

## 7.8 Leaderboard Feature (`features/leaderboard`)

The data of the leaderboard page (`/leaderboard`, section 9.7), the net worth leaderboard of
ADR-0012. It is not the participation leaderboard of a delivery contract (ADR-0011, section 9),
which `GET /v1/contracts/:contractId/leaderboard` serves.

- `api.ts`: `fetchLeaderboard(stationId)` calls `GET /v1/leaderboard`, with the station whose row
  is asked for or `null`, through `callRoute` (section 7.4) and
  returns the parsed body, which the page uses as it is.
- `useLeaderboard.ts`: loads the board when the page mounts and again on `reload()`, and drops a
  response that arrives after a newer request or after the page unmounted. Its state is `loading`,
  `error` or `ready` with the board. It does not poll: a ranking of long-run wealth changes
  slowly, and the page has a refresh button. The API reads the stored rows on every request, so a
  refresh shows the last settle of every station.

## 7.9 Contracts Feature (`features/contracts`)

The data, the rules the page states and the delivery state of the contracts page (`/contracts`,
section 9.8) and of the trip to the Aldrin Cycler on the market page (section 9.6), from the
delivery contracts design of ADR-0011. A delivery counts for a contract when the freighter leaves
(at commit) and is paid when it meets the cycler.

Files:

- `contractModels.ts`: the view models (`ContractWeekView`, `ContractStationView`,
  `DeliveryGateView`, `ContractView`, `LeaderboardRow`, `ContractIssuer`, `ContractsSnapshot`,
  `LeaderboardPage`) and their mapping from `GET /v1/contracts`, the leaderboard route and
  `GET /v1/hubs`, whose hubs give the issuers their names. `deliveryWeekOf` gives the week as the
  delivery pricing of `@beltwork/domain` reads it.
- `api.ts`: the calls through `callRoute` (section 7.4). `fetchContractsSnapshot(week)` loads a
  week and the hubs in parallel, and gives `null` for a week the API does not have
  (`404 contract_week_not_found`). `fetchContractsGateLevel` reads the gate's
  `min_trade_dock_level`. `fetchLeaderboardPage` and `commitDeliveryTrip`
  call the board and the commit (`POST /v1/trade/trips` with the destination `cycler`
  and an idempotency key).
- `useContractsFeed.ts`: the feed of a week through `usePollingFeed` (section 8.3). It loads when
  its page or panel opens, and again only on `refresh()`: the trip to the cycler calls it after the
  player's own delivery. It neither polls nor follows the live update stream, so
  the deliveries of other players show at the next load. A caller that changes the week mounts it
  again with the week as key.
- `cyclerReach.ts`: `cyclerReach(week, station, nowMs)`, computed in the browser with
  `meetCycler`, `closestApproach` and `lastDeliveryInstant` of `@beltwork/domain` from the week's
  stored path, the station's `position` and the freighter's speed (served by `GET /v1/contracts`)
  and the clock: the trip that leaves now (out and back, or `null` when it comes too late), when
  the cycler passes nearest to the station and the trip then, and the last instant for a
  delivery. These are the functions the quote and the commit routes call, so for the same clock
  time the times are the route's, and they move with the clock without a request.
- `deliveryEstimate.ts`: `estimateDelivery`, the live estimate of the delivery builder with
  `quoteDeliveryTrip` of `@beltwork/domain` on the progress of the last load and the clock: the
  fixed reward and the meeting, or the largest quantity that fits each line over the demand left,
  or that the cycler is out of reach, or that the week is over, or that two lines are for
  contracts of one resource. `deliveryCargoUnits` sums the units, which one leg carries.
- `contractStatus.ts`: the rules the page states. `contractState` (open, filled or closed),
  `weekTimeLeftMs`, `contractChange` (the reward and the demand of the week before, each with its
  direction, `null` for a first contract), `contractsUnlocked` (the gate, `deliveryAllowed` of
  `@beltwork/domain`), `stationGate` (the gate counted with the higher of the stored Trade Dock
  level of the API and the level of the station's snapshot, since a level only rises and either
  may be newer) and `canDeliver` (an open contract, the gate, and an instant no later than the
  station's last one).
- `deliveryBuilder.ts`: the reducer of the delivery builder. Its lines are delivery lines only (a
  contract and a quantity), and the hub trip builder's lines are trade lines only
  (`features/market/tripBuilder.ts`), so no builder holds both kinds. The
  reward of a contract is fixed for its week, so a delivery is committed straight from `editing`,
  with no price to confirm; a commit that failed keeps its key for a retry as in the hub builder. A
  `409 contract_demand_limit` goes back to `editing` with the largest quantity each refused line
  can still take; a `409 cycler_out_of_reach` goes back to `editing` with the station's last
  instant.
- `deliveryErrors.ts`: reads the `details` of those two refusals from the `body` of an
  `ApiRequestError` with the schemas of `@beltwork/contracts`.
- `useContractLeaderboard.ts`: the full board of one contract, a page at a time (`loadMore`), and
  the retry of a failed page.
- `useContractsUnlocked.ts`: whether the shell shows the contracts entry. It loads the gate's level
  once, and only once the station has a built Trade Dock, and compares it with the Trade Dock level
  of the station's snapshot, so the entry appears as soon as an upgrade reaches the gate. While the
  level is unknown or its load failed, the entry is hidden.
- `contractLinks.ts`: the addresses and query parameters of sections 6.4 and 6.7,
  `contractDeliveryPath`, `contractWeekParam` (the UTC date of a week's Monday) and
  `pastWeekOpenings`, the `PAST_WEEKS_OFFERED` (8) weeks the selector offers, a setting of the page
  and not a game rule.

## 7.10 Objectives Feature (`features/objectives`)

The data of the guided first session (roadmap item `P8-01`), which the shell shows
(`StationGuide`, section 10).

- `api.ts`: `fetchObjectives()` calls `GET /v1/objectives` through `callRoute` (section 7.4) and
  returns the parsed body.
- `objectivesModel.ts`: `summarizeObjectives` counts the objectives that are done and picks the
  next one, the first of the list that is not done. An objective done out of order counts, and
  the list blocks nothing. `isObjectiveDone` reads `completed_at`. `currentGuide` picks the list to
  show: the first session until it is done, then the steps to the contracts, then `null` once the
  last step has opened them.
- `useObjectives.ts`: loads the lists once the first station snapshot is in or has failed
  (`playerStation` or `inventoryError` of the station state), and again whenever
  `snapshotRefreshRevision` changes (section 8.2): after a station action or any reload of the station.
  Each of these settles the station, which writes the journal entry that
  completes an objective, and the route itself settles nothing, so the first load waits for the
  first snapshot instead of racing it and the list follows the station without a poll of its own. A failed load keeps the last list, and a response that arrives after a newer request
  or after the shell unmounted is dropped. It returns `null` until the first load succeeds.
- `StationGuideProvider.tsx`, `useStationGuide.ts`: the list of the shell (`null` once contracts are
  open), and what the player is told when a goal is reached. `reachedMilestone` (`milestones.ts`)
  compares each load with the goals this browser has already told (`seenGoals.ts`), so a goal
  reached while the page was closed or hidden is told at the next visit, all in one, and none twice. A goal
  gets a card (`RewardCards`), and the end of the first session and the contracts take the whole
  screen (`MilestoneScenes`, `BigMoment`). Until the player opens the contracts page, its entry in
  the menu says "New".
- `useGuideRing.ts`: puts a soft ring on what the next goal asks to press. `guideTargets` names the
  presses from the last one back to the menu, controls carry these names in `data-guide`, and the
  first that is on the page gets the ring. On the station and the map, `GuideSpot` marks the slot or
  the asteroid. The ring goes while the work of the goal is under way (`isGoalUnderWay`).
- `useRunsObjectiveBlueprint.ts`: whether a factory has a job of a blueprint that an objective asks
  to produce (`blueprint_id` of the objective), which is when a guest is asked to save their account.

## 7.11 Live Updates Feature (`features/liveUpdates`)

The browser side of the live update stream (roadmap item `P8-10`,
[ADR-0014](adr/0014-live-updates-over-server-sent-events.md), `GET /v1/stream` in
`docs/route.md`, section 1.15).

- `eventStream.ts`: opens the stream, with `EventSource` in a browser and with `fetch` in the phone
  apps, whose session is a header. `FetchEventStream` never reconnects by itself, so the provider does.
- `LiveUpdatesProvider.tsx`: holds one stream, with the player's session, for
  the authenticated shell, while the page is visible: it opens it when it mounts and when the page
  becomes visible, and closes it while the page is hidden and when it unmounts. Its status
  (`unavailable` in a browser without `EventSource`, `closed`, `connecting`, `open`) is in the context. When an
  open stream breaks, the browser opens it again after the API's `retry:` delay and the status is
  `connecting` meanwhile; when the API refuses it (`401`, `429`, a `5xx`) the browser gives it up,
  and the provider opens a new one after `LIVE_UPDATES_RETRY_DELAYS_MS` (5 s, 15 s, 1 min, then
  5 min), a count that an open stream resets. Each event's data is parsed with its schema of
  `streamEventSchemas` and handed to the listeners of its name; one that does not parse is written
  to the console and dropped.
- `liveUpdatesContext.ts`: the context object, `LiveUpdatesStatus` and the value type (`status`,
  `subscribe`).
- `useLiveUpdates.ts`: `useLiveUpdates()` reads the context, and answers `unavailable` with a
  `subscribe` that delivers nothing outside the provider, so a feed works the same without it;
  `useLiveUpdateEvent(name, onData)` hands on the data of each event `name` for as long as the
  component is mounted.
- `liveUpdatesTransport.ts`: the retry delays (`liveUpdatesRetryDelayMs`).

Two features follow the stream today. The journal banners load the new entries at each `journal`
event. The world chat (section 7.12) takes each message from its `chat` event, and polls in every
state but `open` (`useLiveFeed`, section 8.3). The market and the contracts load on demand (sections
7.6 and 7.9).

## 7.12 Chat Feature (`features/chat`)

The world chat (`docs/route.md`, section 1.16), which `components/chat/WorldChat.tsx` shows.

- `api.ts`: the messages, the reports, the blocks, and the two requests of the publisher's report page.
- `chatLog.ts`: `createChatLog()` holds a run of messages without a gap. Each load asks for
  the newest page, which takes the place of the messages held from there on, so that a removal the
  client missed takes effect too. Older pages come on demand, and stay unless more than one page was
  posted meanwhile (a tab hidden for long). Of overlapping loads, an answer older than the one held
  is dropped. `receive(posted)`
  adds a message that was just posted without a request, when the log holds the message before it
  (`previous_id`); otherwise it answers `false`, since a message was missed. The log is a store that
  the hook reads with `useSyncExternalStore`.
  The log also holds the blocked players that each load lists, and `reload()` starts over when messages
  were removed, without the older pages.
- `chatBan.ts`: `chatBanSecondsOf(error)` reads the time left of a ban from a refused post, and
  `chatSuspensionOf(error)` the end of a suspension.
- `WorldChatProvider.tsx` and `useWorldChat.ts`: the chat of the shell, which the chat bar and the
  "Blocked players" section of the account page (`components/account/BlockedPlayers.tsx`) share. It leaves
  out the messages of blocked players, also for the bar and the unread count. It hands the message of each `chat` event, and the
  answer of the player's own post, to `receive`. It loads through `useLiveFeed` (section 8.3) when
  the stream opens, when `receive` answers `false`, and every `CHAT_POLL_MS` (10 s) while the stream
  is not open. It loads again from the newest page at each `chat_removed` event.

The dots next to a message of another player open its actions (`ChatMessageActions.tsx`): report it with
a reason, or block its author. `pages/ChatReportPage.tsx` (`/chat-report#token=...`) is the publisher's
page behind the link of a report's email (`docs/architecture.md`, section 4.22).

## 7.13 Shop Feature (`features/shop`)

The store (`docs/route.md`), which the store page, the popups of the shell and the Store button show.

- `api.ts`: `fetchShop`, `claimDailyGift`, `markDealShown`, `openCheckout` and `cancelVipRenewal`.
- `ShopProvider.tsx` and `useShop.ts`: the store of the shell. It loads after the first station
  snapshot, because the settle of that snapshot writes the journal entry that unlocks a deal. It
  loads again when the player saves their account and at each journal banner of a finished
  construction, of a purchase received or of a VIP that started; it has no poll of its own. Once the daily gift is
  taken, a timer loads it again at the reset, or when the player comes back to the page after it.
- `usePurchase.ts`: the purchase in progress. A guest is asked to save their account instead. Once
  Stripe says the payment is done, it reads the store, the wallet and the station every 2 s until
  the purchase shows, for two minutes at most. After that the journal entry of the purchase tells.
- `rememberedPurchase.ts`: the products the player is about to pay for, kept in the browser
  (`beltwork.purchases.<playerId>`), because a bought deal leaves the store with its contents. Each load
  of the store asks it which of them have arrived, however long ago the payment form was closed. The
  provider gives them one at a time as `deliveredProduct`. A deal also leaves the store when its time
  ends, so one that was not paid on this page counts only when the journal has its purchase, which it
  finds by the name of the deal.
- `stripe.ts`: opens a checkout and loads Stripe.js, only when the player presses Buy or Subscribe.
  Without `VITE_STRIPE_PUBLISHABLE_KEY` the payment popup says that the form could not be opened.
- `appPurchases.ts`: the purchases of a phone app (ADR-0019), over `native/appStore.ts`, which alone
  talks to the store plugin. It orders, opens the payment sheet, submits what was paid and finishes
  it. `followAppPurchases` submits what is left over when the game starts.
- `useStorePrices.ts` and `useProductPrice.ts`: the price of a product, in an app that of its store.
- `shopModels.ts`: the products, their prices and dates as text, and whether a purchase has arrived.

## 7.14 Site Feature (`features/site`)

- `sitePaths.ts`: the addresses of the public site (section 6.8).
- `useSite.ts` and `siteCache.ts`: who publishes the game and whether the server can send emails
  (`GET /v1/site`), loaded once per page load. A failed load is tried again by the next page.
- `api.ts`: the contact request.

`api/requestErrorMessage.ts` words the failures that every form shares, such as the rate limit.

## 7.15 Effects Feature (`features/effects`)

The answers of the game to what the player does. They never delay an action: a request, a
navigation or a click goes on at once, and the effect plays beside it.

- `motionPreference.ts`: `prefersReducedMotion()`, the one question every effect asks. It is true
  when the system asks for reduced motion or the player chose it on the account page (section 9.2).
  The choice stays in the browser (`beltwork.visual-effects`) and sets `data-effects="reduced"` on
  the root element, which `index.css` treats like `prefers-reduced-motion`.
- `gameMoments.ts`: what just happened, by name (`announceMoment`, `onMoment`). Moments are
  announced whatever the motion preference, so sounds can answer to them too. An error of a listener
  never reaches the action.
- `actionFeedback.ts`: `trackAction(request)` shows a request on the control the player pressed for
  it, with a sheen while it runs, then a tick, or a shake and a coral flash when it is refused. It
  remembers the last press instead of a wire from each button to each request. Gains fly from the
  button of an action that ended a moment ago, else from where a page says they were made
  (`gainOrigin.ts`), and else from under their gauge.
- `effectsStage.ts`: the drawings of a moment (`playSparks`, `playTick`, `playRing`, `playConfetti`, `playFloatingText`,
  `playFlight`, `playDeparture`). `EffectsLayer` draws them on one canvas that takes no pointer, and its loop runs
  only while something plays.
- `elementEffects.ts`: short animations of an element with the Web Animations API (`shake`, `bump`,
  `jolt`; never on a parent of something `fixed`, which would move with it), and
  `prepareGhost`, a copy of an element that plays its exit after React removed it. The copy is
  `inert` and hidden from assistive technology. `useLeaveGhost` (`hooks/`) gives a component such
  an exit.

Rewards come in two strengths. `showRewardCard` (`rewardCards.ts`) queues a card over the page, which
waits for an open popup and goes after a few seconds. A press goes through it. `BigMoment`
(`components/effects/`) is a full-screen dialog that takes its turn with the popups.

`ChangedValue` (`components/effects/`) flashes a number that changed, such as a price of the market.
A freighter flies off the button that sent it (`playDeparture`, `useFreighterDeparture`). The hold of a
freighter fills with crates (`CargoBar`). A contract shows the player's own part of the bar in brass and
a "Filled" stamp, and new pay is a reward card that `JournalNotificationsProvider` shows in place of the
banner (pay older than a minute stays a banner, since the away summary tells of it). The
leaderboard counts the net worth up and names the ranks gained since the last visit in this browser
(`features/leaderboard/lastVisit.ts`). The lines of the away summary come one after the other, and
what they brought flies to the top bar when the player closes it. After an absence with the page open it
does not, because `HudFeedback` showed those gains already. A tap on the lines shows them all at once.

`gainFlight.ts` lets credits and goods fly to the top bar. `HudFeedback` does it for every gain of the
wallet and the storage. What a component shows itself, such as the opened gift, is announced with
`expectGains`, so that `HudFeedback` leaves it out, and flies with `flyContents` when it is ready.
`CountedAmount` (`components/effects/`, over the hook `useCountUp`) counts such an amount up.

The element that flying credits and goods land on carries `data-effect-target` (`credits` or `storage`).

## 7.16 Audio Feature (`features/audio`)

- `useGameAudio.ts`: the shell calls it once. It plays the sound of every game moment
  (`features/effects/gameMoments.ts`) and a soft click for a press on a button or a link. A page never
  plays a sound itself: it announces a moment.
- `gameSounds.ts`: which sound each moment has, and how loud.
- `gameAudio.ts`: the player, on the Web Audio API. It starts with the press that opened the game, or at
  the first gesture after a reload, since a browser plays nothing before one. It downloads a sound when it is first
  needed, loops the music, and is silent while the page is hidden.
- `audioSettings.ts`: whether the music and the sound effects are on, each on its own, kept in the
  browser. The account page has a switch for each (`components/account/AudioSettings.tsx`),
  and the phone apps have a third one, for the vibration.
- `native/vibrations.ts`: the phone apps vibrate for the same moments, light for a result, stronger for a
  reward or a big moment, and not at all for what repeats by itself.
- `files/`: the music and the sounds, with their sources and licences in `files/README.md`. They are plain Git
  blobs, not LFS.

## 8. Hooks Layer (Role of `hooks/`)

## 8.1 `useSessionProfileState`

This hook is the auth state machine for UI.

Owns:

- `hasSession`, `isBootstrapping`
- `bootstrapFailure`, only in the phone apps: the bootstrap got no answer it can use (none within
  `BOOTSTRAP_TIMEOUT_MS`, an error status or a body that breaks the contract), or the phone did not
  give the token back. The app then offers
  `retryBootstrap`, since a login page would cost a guest their station. Without such an answer,
  `GameUnreachableScreen` takes the whole screen and tells a phone without a network from a game
  server that is off
- `profile`
- Actions: `startNowAsGuest`, `signIn`, `signInWithGoogleToken`, `signInWithAppleToken`, `updateAccount`, `disconnect`, `linkCurrentAccountWithGoogle`, `linkCurrentAccountWithApple`, `resetPassword`, `deleteAccount`

Lifecycle:

- On mount: `bootstrapSession()`
- If unauthenticated: sets guest defaults
- If authenticated: loads profile

## 8.2 `useStationState`

This hook is the gameplay read-model orchestrator. It composes four hooks, each in its own file of
`hooks/`, and only `StationProvider` calls it:

- `useStationSnapshot` holds the last station snapshot as one state, its first load and its refresh.
- `useMapSnapshot` holds the last map snapshot, its first load and its refresh, and the selection.
- `useDueEventRefresh` reloads the snapshots at the station's next change.
- `useStationCommands` holds the station commands and their pending state.

`useStationState` itself owns the order of a reload (the station, then the map), the refresh of the
shell and the refresh revision.

It exposes:

- Station data: `inventory`, `buildings`, `buildableBuildings`, `playerStation`,
  `miningRigCapacity`, `docksMiningRateUnitsPerMin`, `miningRig`, `freighterCapacity`,
  `activeMiningOperations`,
  `stationStatus` (the constraint figures of the snapshot, `null` before the first one)
- Map data: `mapSnapshot`, `mapEntities` (`toMapElements`: stations, hubs, asteroids), selection
  refs. It resolves no selected element: the cycler moves and is not one of `mapEntities`, so the
  map page places it at its own clock and resolves the selected element among its own elements
  (section 9.3)
- Loading/error state for map/station actions: `inventoryError`, `mapError`, `isMapLoading`,
  `isStationActionPending`
- Actions: `refreshMapSnapshot`, `refreshStationSnapshot`,
  `buildBuildingInSlot`, `upgradeBuildingById`, `cancelConstructionById` (cancel a running
  construction or upgrade), `moveBuildingToSlot`, `discardInventoryGoods`, `startProductionInBuilding`,
  `stopProductionInBuilding`, `deployMiningRigToAsteroid` (start a mining operation),
  `recallMiningOperationById`, selection setters
- Refresh signal: `snapshotRefreshRevision` for shell-level observers. It rises after every reload
  of the station (`refreshStationSnapshot`) and every station action, whether or not the map then
  loads

Important behavior:

- Loads station snapshot and map snapshot on mount
- Applies snapshot through `applyStationSnapshot`
- Reconciles selected map element when map refresh changes entity set (`selectionOnMap`)
- Station actions (build, upgrade, cancel, discard, start and stop production, start and recall mining) run
  through one helper of `useStationCommands`, which marks an action pending, applies the station
  snapshot the API answers and lets a failure reach the caller. The asteroid scan is called by the asteroid panel, which then calls
  `refreshMapSnapshot`.
- Due-event refresh: the station snapshot carries `nextChangeAt` (`next_change_at` of the API),
  the instant at which the station next changes without a command: the end of a running factory
  cycle, the finish of a construction or an upgrade, the end of a mining phase, the arrival or the
  return of a trade trip, an instant of the water burn, or the end of the hold of a journal
  condition record (`P4-07`). One effect schedules one timeout for it and then reloads the
  station snapshot. The hook does not scan the buildings and mining operations for finish times: the API computes the instant with the simulation (`nextChangeAt` of the
  domain), so a change the client does not know about, such as the instant water runs dry, is
  covered too. The refresh instant is the next change of the state and not the later instant of the
  station's wake event (ADR-0003, section 3): an open panel would otherwise show a stale inventory
  after each cycle end. A snapshot without a next change schedules nothing.
- The map is reloaded too, after the station, only when a mining operation ends a phase or a
  construction or an upgrade finishes at or before the next change (`dueEventReloadsMap`): a rig
  phase end changes what the map shows, and a scanner that reaches a new level changes its scan
  area (decision D18); the hook does not know which building types scan, so any finish counts. A
  factory cycle end, a trade trip or a water instant reloads the station alone. The order matters
  (`refreshSnapshots`): `GET /v1/station` settles the station
  and `GET /v1/map` does not, so the map read after it sees the scan area of a scanner upgrade that
  has just finished. A reload that fails is retried one second later. A reload that succeeds
  stores a new station snapshot, which restarts the effect.
- Least gap between due-event reloads: a new snapshot may hold a next change that is past for this
  browser when the browser clock is ahead of the server's (for a continuous factory job, a new
  cycle end at every reload). The hook remembers when its last due-event reload started, and the
  restarted effect waits until the next change and at least until one second after that start
  (`dueEventRefreshDelayMs`, `DUE_REFRESH_MIN_GAP_MS`, also the retry delay). A past
  instant is thus reloaded at once when no reload ran in the last second, and the reloads come at
  most once a second, never one pair of requests per round trip.
- The state holds no clock, since every tick would render every reader of the context. What moves
  between two snapshots reads `useNowMs` where it is drawn, every `LIVE_PROGRESS_TICK_MS` (250 ms):
  each mining card, the running cycle of a factory, and the map while a rig or a freighter is out.
- Increments a shared refresh revision after successful shell refreshes, due-event refreshes, and successful station actions

## 8.3 `usePollingFeed` and `useLiveFeed`

The loads behind the feeds of the market page (`useMarketFeed`, section 7.6) and of the contracts
(`useContractsFeed`, section 7.9), which load once, and of the world chat, which polls without the
stream (`useLiveFeed`). Decision D12: polling behind one hook, so the transport can change. It takes
a stable `load` function and a period. It loads at once and then every period while the page is
visible, and sends nothing while it is hidden (Page Visibility API); when the page becomes visible
again it loads at once. A period of `null` loads once, for data that does not change: becoming
visible again does not load it a second time. A failed poll keeps the last snapshot and marks it
stale (`isStale`); a first load that fails gives the `error` status. An answer older than the last
load started is dropped. `refresh()` loads at once and restarts the interval. `load` may show a
first part of its answer (`showPartial`), which goes away if the rest fails, and an optional
`SnapshotCache` gives the feed the snapshot of its last mount to start with. The market feed uses
both.

`useLiveFeed(load, pollMs)` (`hooks/useLiveFeed.ts`) is `usePollingFeed` with the live
update stream (section 7.11): while the stream is `open` it passes a period of `null`, so the
interval stops, and the caller follows the events itself (`useLiveUpdateEvent`). Each change of the
stream's state restarts the feed, which loads at once: when the stream opens, the load catches a
change made before the stream listened, and when it closes or breaks, the feed polls again from a
fresh load. The world chat uses it (section 7.12).

## 9. Page Layer (Role of `pages/`)

## 9.1 `LandingPage` and `LoginPage`

`LandingPage` presents the game at `/`. It needs no session and requests nothing from the API until
a press of **Start now** (`pages/landing/useStartNow.ts` keeps a second press from creating a second
guest and reports a failure). It uses the game's own art and renderers wherever it can:

- `LandingHero` draws an example station with the renderers of the station page, at three stages
  (`showcaseStation.ts`). The canvas covers the whole section, and `useStageView` fits the station to
  the place the layout gives it
- `ProductionChain` shows the goods from ore to advanced goods (`chainGoods.ts`)
- `BeltShowcase` shows a small example of the map (`showcaseBelt.ts`)
- `Screenshots` shows three pictures of the game, one on a desktop and two on a phone. They do not
  follow the game: after a visible change, replace the PNGs of `public/assets/landing`

A visitor has no catalog, so the names, recipes and buildings are written in these modules, and their
tests compare them with `gameconfig/`. The canvases stop while they are off screen
(`hooks/useIsOnScreen.ts`).

`LoginPage` is a pure auth entry UI:

- Email/password form -> delegated to parent handler
- Start now button -> delegated to parent handler
- `GoogleSignInButton` integration
- Says why a sign-in or a new station failed. The parent's handlers reject, and the page words the error
- Links to the password reset, and to the terms and the privacy policy under **Start now**

## 9.2 `AccountPage`

Account settings UI:

- Holds what the player changed until it is saved with `updateAccount`, and says that it was saved or
  why not (`components/account/FormMessage.tsx`). A new email asks for the current password
- A guest gets `SaveAccountForm`: an email with a password typed twice, or Google (`LinkGoogle`), or Apple in the iPhone app (`LinkApple`). The
  "Save your account" popup of the shell holds the same form
- `ChangePassword` opens a popup with the current password, the new one and its confirmation. It sets a
  first password for a player who only uses Google
- `AudioSettings` turns the music and the sound effects on and off (section 7.16)
- "Visual effects" (`components/account/EffectsSettings.tsx`) reduces the effects in this browser
  (section 7.15)
- Deletes the account (`components/account/DeleteAccount.tsx`): what is lost, then a popup that asks
  for the password of a player who has one. Then `/` opens, signed out

## 9.3 `MapPage`

With `station` in the URL the page selects that station and opens centred on it. When the map loaded
before does not hold the station, the page loads the map again once first.

Canvas-based world map screen.

Core responsibilities:

- Camera through `useCanvasCamera`: starts at 100% centred on the player station once its
  position is known, clamped to API `world_bounds`
- Pointer and wheel interactions (pan/zoom/select/hover)
- Keyboard selection (roadmap item `P8-03`): the "Map elements" list over the canvas
  (`CanvasElementList`, section 10.1), out of sight until the keyboard focus is in it, names every
  element as a button, grouped as stations, trading hubs, the Aldrin Cycler and asteroids, each
  asteroid with its position since unscanned ones share a name (`mapElementListItems` of
  `pages/map/mapElementList.ts`). A button selects its element as a click on the canvas does
- Canvas rendering using renderer registry + canvas utility functions
- Scan range: the player's `scanArea` drawn as a disk around the station under the entities, and
  a ring around every asteroid that is `inScanRange` (`drawScanArea` and `drawScanRangeMarkers` of
  `pages/map/render/scanArea.ts`); the asteroid tooltip says whether it is in range
- Mining overlays: each active mining operation drawn between the player station and its asteroid
  at the page's 250 ms clock (`drawMiningOperationOverlays`), which runs while a rig or a freighter
  is out
- Hubs (roadmap item `P7-09`): each hub of the map snapshot drawn with the icon of its operator.
  The page reads the market feed (`useMarketFeed`, section 7.6), which loads the hubs and the trips
  when the page opens, once for the whole page: the hub
  panel takes its prices from it through the panel context (`MapPanelContext.market`), and the
  freighters are drawn from its trips
- Freighter overlays: the freighter of each trip drawn like a rig, as a dot on a dashed line from
  the station to the trip's destination (`tripDestination`): the hub of a trip to a hub, in violet
  where a rig is blue, or the meeting point of a delivery trip, stored at commit, in the amber of
  the cycler (`drawFreighterTripOverlays` of `pages/map/render/freighterTrips.ts`, which shares
  `drawCraftOnRoute` of `mapCanvas.ts` with the rigs). Its position comes from the trip's times
  (`freighterLeg`, `freighterPosition`): out from the launch to the arrival, back from the arrival
  to the return. The clock of the rigs moves it while the feed reports a trip that is not completed
  (`hasActiveFreighterTrip`)
- The other players' ships: `useMapShips` reads them when the map opens, and what changed since every
  `MAP_SHIPS_POLL_MS` (20 seconds) while the
  page is visible, and loads the map again when one flies from a station or to an asteroid that the
  snapshot does not hold, if the player used the page in the last five minutes (`isPlayerPresent`). `MapShipsCanvas` draws them (section 13.2)
- Drifting stations (ADR-0020): every station is placed for the page's clock from its course (`placeStation` of
  `features/station/stationDrift.ts`). The course of the player's own station comes from the station, and those of the others from
  the map snapshot and then from the polls of the ships (`stationPlaces` of `useMapShips`). The scan area
  and the routes of the rigs and freighters start at the placed station. The player's own drifting station shows its
  line and its parking spot (`drawStationCourse`) and its arrow, and a selected one of another player only the arrow (`drawDriftArrow`)
- Setting a course: a drag that starts on the player's own station sets it when the station is dropped, with
  no other step (`useCourseDrag`). Without thrusters such a drag moves the map. While it lasts,
  `previewCourse` (`pages/map/coursePreview.ts`) gives the end with `courseEnd` of the domain, as the API
  will, and `CoursePreviewLabel` shows the time, the water it takes next to the water in store, and the flight to the nearest
  hub and the stations in range, now and at the end. A drop on the station itself parks it. Escape or a
  second finger cancels. Nothing on the map announces the drag, so the panel of the building
  (`StationThrustersPanel`) explains it in steps, with the speed, the longest trip and the use of water
- Overlapping stations: the player's own is drawn on top, and another press at the same place selects the
  next station there (`findEntityHits` and `pickHit`)
- The Aldrin Cycler (roadmap item `P7-11`): the week's cycler of the map snapshot, placed with
  `placeCycler` at a clock of the page's own (`useNowMs`, every `CYCLER_TICK_MS`, 5 seconds, while
  the snapshot has a cycler), so it moves with no request. Its path is drawn under the entities,
  split at its position: the part flown from the entry point faint and dashed, the part ahead to
  the exit point solid (`drawCyclerPath` of `pages/map/render/cyclerPath.ts`). The placed cycler is
  the last of the page's elements (`withPlacedCycler`), drawn with its own icon and selected,
  hovered and hit like any element; the page resolves the selected and the hovered element among
  them (`findMapElement`). At the cycler's `closesAtMs` the page loads the map again
  (`refreshMapSnapshot`), which brings the next week's cycler. The browser's clock may be ahead of
  the API's, so while the map loaded still holds a cycler whose week is over for the browser, or
  the load fails, the page loads the map again every `CYCLER_RELOAD_RETRY_MS` (10 seconds)
- Right-side panel rendering via `AbstractPanel`, inside the shared `SidePanel` (section 10.1),
  named after the selected element. A click on its backdrop closes it and selects nothing under it.
  The station panel loads the owner (`fetchStationProfile`) and shows their portrait, whether they
  are online or when they last were, their leaderboard rank and net worth, and a "View on
  leaderboard" link.
  The asteroid panel scans and sends a rig when one is free, with the two buttons at its top, and
  recalls the player's operations on that asteroid. It disables the scan when the map snapshot has no `scanArea` or the asteroid is not
  `inScanRange`. It disables the launch without built docks (`miningRig` is `null`), while every rig
  is out, while a rig of the station is on the asteroid or on its way (or a trip to it waits), until the asteroid is scanned, and when the last scan found no units left, in that order,
  with a button label and a line that say why. It names the cause when the API refuses a scan
  (`scanner_required`, `out_of_range`) or a launch (`scan_required`, `asteroid_exhausted`, `asteroid_has_rig`,
  `storage_full`, `insufficient_power`). While another player's rig mines the asteroid, it says until
  when (`occupied_until` of the map), and that a rig sent now would turn back if it arrives before. For a scanned asteroid it shows, under
  the name, the units that the player's last scan found, in total and per resource
  (`allocateResourceBreakdown` of the domain, as for a haul), with the time of that scan: the
  figures do not follow the rigs until a new scan. It previews the trip of a rig sent
  now (`previewTripToAsteroid`, section 10): the haul per resource and the time of each part of the
  trip
- The hub panel (`pages/map/panels/HubPanel.tsx`) shows the hub's name, operator and position,
  and from the market feed its distance from the station, the round trip of a freighter (twice
  `legDurationMs`, the two legs last as long), and each commodity with its bid and ask estimates,
  or the mark of a commodity the hub does not buy or whose stock is full or empty
  (`notBoughtMark`, `notSoldMark` of the market page). With a built Trade Dock it links to the
  trip builder of the hub (`/market?hub=<id>` from `marketHubPath`, "Plan a trip to this hub"); without one it says
  that a trip needs a Trade Dock and only links to the hub on the market. It has a loading state,
  an error with a retry, a stale note, and a line for a player without a station (no distance or
  trip time)
- The cycler panel (`pages/map/panels/CyclerPanel.tsx`) shows where the cycler is and when it
  leaves the map, with the time left, on a clock of its own (every second). It reads the contracts
  feed (`useContractsFeed`, section 7.9, loaded when the panel opens) for the distance from the
  station now and the figures of `cyclerReach` (the trip that leaves now, the nearest pass and the
  last instant for a delivery, the `CyclerReachFigures` of the contracts page), which move with
  the clock without a request. At the Trade Dock gate (`stationGate`) it lists the week's
  contracts, each with its issuer, its reward per unit and its progress, and a "Deliver" link to
  the trip builder for the cycler (`contractDeliveryPath`) while `canDeliver` holds, or why not
  (filled, closed, out of reach); below the gate it names the level that opens contracts, or says
  the station has no Trade Dock, and lists none. Everyone sees it, a guest and a station without a
  Trade Dock too. It has a loading state, an error with a retry, and a line for a player without a
  station

## 9.4 `StationHomePage`

Canvas-based station home screen.

Core responsibilities:

- Builds slot entities from fixed layout + `buildings[].slotIndex`
- Camera through `useCanvasCamera`: starts centred at the scale where the station image covers
  the canvas, with clamped pan/zoom over it
- Redraws the canvas every 250 ms while a building is constructing or upgrading, so its progress
  bar advances; each draw computes the progress for the time of that draw, between the building's
  `upgradeStartedAt` and `upgradeFinishAt`. A building under construction is drawn apart from a
  built one: its icon faded and desaturated inside a dashed amber outline, with an amber progress
  bar (an upgrade has a blue one)
- Shows why a build, an upgrade or a cancel failed, in an alert over the canvas and in the open
  panel (section 11.2). After a refusal (a code of `constructionErrors.ts`) it reloads the
  station snapshot, since the refusal carries only its code and the panel reads the details from
  the snapshot
- Keeps the slot selected after a cancel: the snapshot the API answers no longer holds a
  cancelled construction, so the slot's entity becomes an empty slot and the panel becomes the
  empty slot's panel, with the cancelled type buildable again
- Slot hover/select hit detection
- Keyboard selection (roadmap item `P8-03`): the "Station slots" list over the canvas
  (`CanvasElementList`, section 10.1), out of sight until the keyboard focus is in it, names every
  slot as a button, the buildings first and then the empty slots, each by slot
  (`stationSlotListItems` of `pages/station/stationSlotList.ts`)
- Swap mode (`useBuildingSwap`, `SwapModeOverlay`): while the button in the corner is on, a yellow
  border surrounds the scene, every pad is outlined, and no panel opens. A building is dragged to its
  new slot, or picked and placed by two taps or two choices in the "Station slots" list, which is the
  keyboard's way. It glides there at once (`withPendingMove`), and glides back if the API refuses.
  Dragging from anywhere else still pans. Escape puts a picked building back, then leaves the mode.
  A link to a building (`building`) still opens its panel, and the mode waits until it is closed
- Build, upgrade, cancel and mining recall action dispatch (the mining docks panel counts the
  docked rigs and lists the active operations)
- Right-side contextual panel rendering via station renderer registry, inside the shared
  `SidePanel` (section 10.1), named after the slot, with the same backdrop handling as the map

`useStationPanelContext` gives the panels what they read and do, and `useStationEntities` the slots
with their buildings. `ShellStoragePanel` uses both, so the storage gauge of the shell opens the
same storage panel over any page, or the construction panel while the station has no storage.
`AuthenticatedShell` renders it below `CatalogProvider`, in a portal outside the page, and holds which panel of the header is open,
this one or the wallet ledger, tied to the current location: any navigation closes it.

## 9.5 `JournalPage`

Journal history screen responsibilities (`pages/JournalPage.tsx` and `pages/journal/`):

- `JournalPage` reads its data from `useJournalEvents` (section 7.3) and shows the loading, empty
  and error states. Its header sums up the active filters and says how many entries are shown
- `JournalToolbar`: on one line, a dropdown (`FilterDropdown`) for the date range, the importance and
  the type, and the button that clears them. The date range is a single choice; the other two accept
  several
- `JournalEventList`: the entries, newest first, with localized timestamps and a color per
  importance (`info`, `important`, `warning`), the skeleton shown while they load, and the button
  that loads older entries, with its retry
- The page shows the history only; the shell banners are separate

## 9.6 `MarketPage`

Market screen responsibilities (`pages/MarketPage.tsx` and `pages/market/`):

- Reads its data from `useMarketFeed` (section 7.6) and shows a loading state, a failure with a
  retry, a note when a reload failed and the prices shown are the last loaded, and an empty state
  when no hub is open
- `FreighterBoard`, at the top: the freighters away against the fleet, and each trip under way with
  its countdown (`useNowMs`), its goods and a bar that fills from the launch to the return
  (`tripProgress`). "Past trips" and "Settings" open a `SidePanel` each on the left, in the body of
  the document so that they stand over the header and the chat bar. The settings hold the price
  tolerance (section 7.6). The page loads again when a freighter is home
- `TripRows` draws the trips of the board and of the past trips, newest first. A sale is shown at what it pays once the commission is taken. A delivery trip
  to the Aldrin Cycler is listed too, because it takes a freighter
- `HubList`: the hubs side by side, with their operator (`hubOperatorName` of
  `marketPresentation.ts`, which the hub panel of the map uses too) and the time of one leg of a
  trip; the selected hub is the one of `?hub=<id>` (section 6.4)
- `HubMarket`: the selected hub, mounted with the hub id as key so a trip being built belongs to
  its hub. It holds the trip builder's reducer and the commodity whose chart is shown. The trip
  stands beside the table from `xl` up and below it on a narrower window, above the chart
- `CommodityTable`: per commodity, the estimated price of a sale and of a purchase, and the
  24-hour change (from `sm` up). A price is the button that
  adds a line at it, and the other price of the same commodity replaces that line. A commodity the
  hub does not buy, or whose stock is full, is marked in place of its price, and so is one whose
  stock is empty (`marketPresentation.ts`). A click elsewhere on a row, or on the button of its
  name with the keyboard, shows the commodity in the `PriceChart` below and scrolls to it
- `PriceChart`: the spot price of the chosen commodity over 24 hours, 7 days or 30 days, from
  `GET /v1/hubs/:hubId/commodities/:resource/history`, as a step line or as candles. Its
  header also shows the hub's stock against its target. The player
  points at it to read a price, drags it and zooms. `priceSeries.ts` cuts the history into buckets
  of equal length, and `priceChartView.ts` draws them with TradingView's Lightweight Charts
  (Apache-2.0, whose licence asks for the link to TradingView under the chart). That module loads
  after the page, in a chunk of its own. The history loads again when the feed shows a new spot
  price. The chart has the role `img`, and its accessible name says the first, last, lowest and
  highest price of the range (`chartSummary`)
- `TripBuilder`: the sale and purchase lines (`TripLineEditor`: a quantity and its maximum), a cargo
  bar for each leg that carries goods, and two figures (`TripSummary`): what the trip costs or
  brings in once the commission is taken, and the balance after it. "Send freighter" commits the
  trip. Only a price that moved past the tolerance shows a confirmation, with the new figure beside
  the old one. The builder is closed without a Trade Dock, and sends nothing while every freighter
  is away, a leg carries too much, a line does not fit or the wallet cannot pay
- With `?sell=<resourceId>` it opens the hub of `hubForSale`, writes it to the URL (section 6.4)
  and gives `HubMarket` the resource, whose trip builder then starts with a sale line of it
  (section 7.6). The line's quantity comes from the inventory, so the page shows its loading state
  until the first station snapshot has answered (or failed)
- With `?destination=cycler` it shows `CyclerTrip` in place of `HubMarket` (section 6.4), mounted
  with the contract of `?contract=` as key. It reads the current week through `useContractsFeed`
  and lists the open contracts of both issuers, each of which can be added as a delivery line.
  Below the Trade Dock gate it names the level that opens contracts and offers no delivery.
  `DeliveryBuilder` is its trip builder: delivery lines only, one cargo bar (the freighter carries
  the goods out and comes back empty, `CargoBar`, shared with `TripBuilder`), the fixed reward
  with the balance on arrival, and the time to the meeting with the cycler, estimated in the browser
  (`estimateDelivery`). "Send delivery" commits it. A line over the demand left offers the largest
  quantity that fits, and when the cycler leaves the map before a freighter that leaves now can
  reach it the builder says so and sends nothing. A hub's `TripBuilder` offers no delivery line
- After a commit it refreshes the feed, the station snapshot, whose inventory the trip changed,
  and the shell's wallet (`useWallet().refresh`); a delivery also refreshes the contracts feed

## 9.7 `LeaderboardPage`

Leaderboard screen responsibilities (`pages/LeaderboardPage.tsx`):

- Reads its data from `useLeaderboard` (section 7.8) and shows a loading state, a failure with a
  refresh button, and an empty state when no station is on the board
- The ranking: the top of the board, each row with its rank, display name and net worth, the
  player's own row marked (`aria-current`) and named "(you)"; when the player's row is below the
  top, it follows the top after a gap. So does the row of the `station` of the URL, which is
  highlighted and scrolled to. A row is a link to the station on the map, unless the map hides it.
  Players with the same net worth show the same rank
- "Your net worth", above the ranking: the player's rank and the four parts of their net worth (credits, inventory,
  goods on freighters, buildings), shown when the player is on the board

## 9.8 `ContractsPage`

Contracts screen responsibilities (`pages/ContractsPage.tsx` and `pages/contracts/`):

- `ContractsPage` reads `week` and `board` from the URL (section 6.7) and mounts `ContractsWeek`
  with the week as key
- `ContractsWeek` reads its data from `useContractsFeed` (section 7.9) and shows a loading state, a
  failure with a retry, a message for a week the API does not have and
  an empty state for a week without contracts. It has the week selector (`WeekSelector`, the
  current week and `PAST_WEEKS_OFFERED` weeks before it) and says when the week closes, or that a
  past week is read-only with its final boards. It says that a delivery counts when the freighter
  leaves and is paid when it meets the cycler. Below the Trade Dock gate (`stationGate`) it names
  the level that opens contracts and the station's level, and offers no delivery
- `CyclerSummary`, for the current week and a player with a station: the trip that leaves now (out
  and back), the cycler's nearest pass and the trip then, and the last instant for a delivery,
  from `cyclerReach` with a clock of one second (`useNowMs`), so they move without a request. Its
  list of figures is `CyclerReachFigures`, which the cycler panel of the map shows too (section
  9.3)
- The contracts grouped by issuer, in the order of the hubs, each a `ContractCard`: the resource
  and the reward per unit, a progress bar of the units delivered against the demand, the time left
  (or when it was filled, or that the week is over), the player's own contribution, for the current
  week how the reward and the demand changed from the week before (or that a first contract has no
  week before) with the rule of the controller in one sentence, and the top of its board with a
  link to the full board. "Deliver" opens the delivery builder of the market page with a line for
  the contract (section 6.4); it is offered only when `canDeliver` holds, so never for a filled or
  closed contract, below the gate or after the station's last instant
- `ContractBoardRows`: rows of a participation board in the API's order (more units first, equal
  units by the earlier delivery), the player's own row, the one the API marks with `is_own`,
  marked (`aria-current`) and named "(you)". When the top holds no own row and the player has a
  contribution, the card adds their row after a gap
- `FullBoard`: the full board of one contract (`?board=<id>`), a page at a time
  (`useContractLeaderboard`), with a link back to the week

## 9.9 `StorePage`

`/store` shows the daily gift (`DailyGiftOffer`: open it, then what was in it and the time to the next
one), also while nothing is sold. It shows the VIP offer (`VipOffer`: price, benefits, state, renewal or end date, Subscribe, and
Cancel renewal with a confirmation) and one card per deal (`DealOffer`), or a message when there is
none. A deal seen there for the first time is marked shown, like in the popup, which starts its time
limit. Both are narrow vertical cards: a small image, what it gives as a list (`perks` of
`shop.json`, or the contents of the deal), the price and the button.

The gift is a closed supply pod (`GiftPod`) that shakes and bursts open. Its closed picture is made from
the open one, so the two lie exactly over each other.

## 10. Components Layer (Role of `components/`)

`components/station/StationLayout.tsx` is the shared authenticated shell component:

- Mobile + desktop sidebar behavior: a fixed sidebar from `lg` up, a keyboard-modal drawer below
  it (section 6.6)
- Shared nav and profile summary
- Shared disconnect and real refresh controls
- Shared completion banners that remain visible while navigating authenticated pages
- The header above every authenticated page, the station and map canvases included (section 10.1):
  the Menu button (below `lg`), the player's credits (`WalletBalance`) and the station status bar.
  They share one row from 35rem up; below it the status bar takes a second row
- The guided first session (`StationGuide`) in the sidebar, which scrolls above the
  commander card when it is taller than the window

`TierScene` is the `BigMoment` of a station that reached its next tier, on whatever page. The browser
remembers the last tier it showed (`features/station/seenTier.ts`).

`components/popup/` holds the popups. `Popup.tsx` is a modal dialog (`useDialogFocus`) drawn at the end
of the page, because the blur of a card would hold a `fixed` element inside it. `usePopupTurn` queues it, so
one popup shows at a time, the "While you were away" dialog included.

`components/shop/` holds the popups of the store, mounted beside every page:

- `SaveAccountPopup` asks a guest to save their account, with the form in the popup, when their first
  metal plates job runs, and each time they try to buy. The browser remembers per player that it was
  closed (`features/auth/playerFlag.ts`). The first case does not depend on the store.
- `PurchaseCelebration` is the `BigMoment` of a purchase that arrived: what was in the deal, which flies to
  the top bar when it closes, or the perks of the VIP.
- With a paid VIP the commander card has a gold frame, until its last paid day (`hasVip`).
- `DailyGiftPopup` introduces the daily gift when the first refinery unlocks it, and opens the first one
  in place. The browser remembers per player that it was closed.
- `DealPopup` shows each new deal once, when the page is visible, and marks it shown.
- In a phone app, `PaymentPopup` waits behind the payment sheet of the store and tells how it ended.
  The store page has `RestorePurchases` there, and VIP of a phone store links to its settings.
- `PaymentPopup` holds Stripe's embedded payment form (`StripeCheckout`), so the player never leaves
  the game, then a calm message until the purchase has arrived. Above the form,
  `DeliveryConsent` asks for the delivery right away with a box to tick (ADR-0016, section 8). Until
  the API has recorded it, the form stays closed and `inert`, then it slides open.

The Store buttons (`StoreLink` in the menu, and the one of the phone header) glow while a daily gift
waits (`bw-gift-glow` in `index.css`). They jump once when it becomes ready. The glow pulses, and stays still with reduced motion.

Each button that opens a payment has `SaleConditions` beside it: when it is not refunded, and the terms
of sale.

`components/chat/WorldChat.tsx` is the world chat of the shell: a bar in a row of its own under every
page, which sticks to the bottom of the window on a page longer than it, with the last message and the
number of messages that arrived unread since the shell opened. It opens a panel above it that is not
modal, so the page stays usable: it takes the focus in the message field, and Escape closes it.
`ChatMessageList.tsx` is a `log` that follows new messages while it is scrolled to the end and stays
in place otherwise; it renders each message as text. `ChatMessageForm.tsx` keeps the draft of a
message that was refused and says why. After a refusal by the automated check it links to the contact
page. While the player is banned from posting, it counts down the time
left and its button is disabled.

`components/station/WalletBalance.tsx` (roadmap item `P7-05`) shows the `wallet` of `useWallet`
(section 7.7): the balance the player can spend and the credits in transit. Pressing
them opens the ledger. It shows a loading state, an error state when the first load failed, and
"No wallet" for a player created before the ledger.

`components/wallet/WalletLedger.tsx` is the content of that side panel: the balances of `useWallet`
and the ledger entries of `useWalletEntries` (section 7.7), each with its kind, its account (wallet
or in transit), its signed amount and its time, a button that loads older entries, and its loading,
empty, no-wallet and error states, the last with a retry (`ledgerFormat.ts` beside it formats the
amounts and times). The shell renders the panel outside its header, whose blur would hold a
`fixed` element inside it.

`components/station/StationGuide.tsx` (roadmap item `P8-01`) shows the list of
`useStationGuide` (section 7.10) once it is loaded: "First session: N of M done", then every
objective in the order of the config, the done ones struck through, and the hint of the next one
under its title (`aria-current="step"`). The hints say how to do each objective with what the
client shows: the page, the panel and the button. Once every objective is done,
"Unlock contracts" takes its place in the same form, open even if the first was folded, and goes away
when contracts open. The list is a `details` element, open at first, that the player can fold away; it blocks nothing.
Contracts are late game (decision D30), so no objective names one. `StationGuideView`
renders a given summary, for tests.

`components/station/StationStatusBar.tsx` (roadmap item `P4-06`) shows the `stationStatus` of
`useStation`, the `status` of the last station snapshot, which `features/station/snapshotMapping.ts`
maps to `StationStatusRow`: three gauges (`role="meter"`) for power demand against generation, heat
produced against dissipation and storage use against capacity, and an alert while life support is
dry or the station is over capacity, the state in which the asteroid panel's launch is refused with
`storage_full`. A power or heat gauge turns amber while its factor is below full speed, and the
storage gauge red while the station is over capacity. The factories' speed, with the reason they are
slowed, is a tooltip of the heat gauge under a mouse and with the keyboard focus; a dot marks the
gauge while the factories are slowed. Each gauge opens the building it is about, from any page. Power
and heat are links to the fusion reactor and the radiators on the station page, whose panel shows
the gauge again with the factories' speed. Storage is a button that opens the storage panel over the current page
(`ShellStoragePanel`, section 9.4). It renders nothing before the first snapshot. It sits outside `CatalogProvider`, so it names no resource.
`components/station/stationStatusModel.ts` holds its pure helpers, which the building panels share:
the unit formats (whole watts as kW, thousandths of a heat unit per second as hps, cubic centimetres
as m³, thousandths as a percentage), `stationGauges`, `factorySpeedText` and `levelEffectLine`, the
label and the two values of an effect of a next level. They change units and words only: every
figure is the API's.

`components/mining/MiningOperationCard.tsx` renders one mining operation, with a recall button,
in the mining docks panel and the asteroid panel. While the rig mines, it shows the units the
asteroid had left just after the launch reserved its haul (`asteroidRemainingUnitsAtLaunch`),
which mining does not lower, and always the mining rate its launch fixed
(`miningRateUnitsPerMin`), when the current phase ends and when the rig is home, each as a
countdown from the card's own clock (`useNowMs`) and a clock time. Its progress maths (phase progress, live cargo, status
label) lives in `components/mining/miningOperationProgress.ts`.

`components/mining/miningTrip.ts` (roadmap item `P5-06`) holds the trip maths, read from
`@beltwork/domain` so the client and the server compute them with the same functions:
`operationHomeAtMs` maps an operation row to `miningOperationHomeAt`, the instant the rig is home
if nothing recalls it; `previewTripToAsteroid` maps the station's rig (`miningRig`), the rate of
`launchMiningRateUnitsPerMin`, the station's position and a scanned asteroid to
`previewMiningTrip`, the haul the launch would reserve, its resources and the time of each part of
the trip, or says why there is no preview (the inputs are unknown, or the last scan found no
units left). The units are those of the player's last scan, so the preview is as current as that
scan. `apps/api/src/routes/mining-preview.routes.test.ts` checks that a preview made from the
station and map responses equals the launch. `components/formatDuration.ts` formats the trip's
durations, and the factory panels' cycle times.

`components/mining/miningRate.ts` holds `launchMiningRateUnitsPerMin`, the rate a rig sent now
would get at an asteroid: the docks' rate of the station snapshot (`docksMiningRateUnitsPerMin`)
times the asteroid's yield multiplier, rounded to the millionth by `miningRateAtAsteroid` of
`@beltwork/domain`, the function the launch applies to the same docks' rate (roadmap items
`P5-02` and `P5-06`). The asteroid panel shows it under the yield multiplier of a scanned
asteroid, so the player sees the rate the launch will store.

`components/catalog/CatalogIcon.tsx` renders the icon of a catalog entry and replaces an icon that
fails to load, once, by the fallback icon of its family (`iconFallbackPaths`). The construction
panels use it for building and resource icons.

## 10.1 Resilience and Accessibility

Roadmap item `P8-03` gave every page the same resilience and accessibility parts.

**State messages** (`components/feedback/StateMessages.tsx`). Pages and panels show the state of a
request with one of three components:

- `LoadingState`: a request is on its way. A shimmering skeleton with its text for screen readers
  only (`showsText` shows it), in a polite live region (`role="status"`).
- `ErrorState`: a request failed. An alert (`role="alert"`), with a Retry button when the caller
  passes `onRetry` (or another label with `retryLabel`).
- `EmptyState`: the data arrived and holds nothing to list. Plain text, since nothing failed.

Each takes a size, `sm` on pages and panels and `xs` inside a small card. The journal keeps its
themed skeleton and archive panels, with the same roles: the skeleton is a status named "Loading
the journal" and the failure panel an alert. Inline notes (a stale feed, a gate) keep their own
`role="status"` lines. Two places are too small for a message with a button and keep a short text
of their own with the same roles: the chips over the map and station canvases ("Loading map...",
"Map unavailable.", "Station unavailable.") and the credits of the sidebar (`WalletBalance`).

**Error boundaries** (`components/errors/`). `ErrorBoundary` is the class component React requires
to catch an error thrown while rendering. It shows a fallback instead of its children, renders them
again when its `resetKey` changes or when the fallback calls `reset`, and reports each error to an
optional `onError`. The web client has no error report service, and React still logs the error
on the console in development. Two boundaries use it:

- `RouteErrorBoundary` wraps each page. Its fallback says "The <name> page could not be
  displayed." with a "Try again" button and a "Back to the station" link (none on the station page
  itself), while the shell around it keeps working. The routes share one position in the outlet, so
  React keeps a boundary's state from one page to the next: the boundary takes the path as its
  `resetKey`, and opening another page clears the error. When the code of the page could not be
  downloaded (`PageLoadError`, typically a tab older than the last deployment, whose chunks are gone
  from the server), the fallback says "The <name> page could not be loaded." and offers "Reload the
  page" instead of a retry, because React and some browsers keep a failed import. The reload fetches
  the new `index.html`, which the browser revalidates on every load.
- `AppErrorBoundary` wraps the whole app and catches an error of the shell or a provider, a failed
  download of the shell's chunk included. Nothing
  of the app is left to show, so its fallback offers "Reload the page".

An error thrown in an event handler or a promise is not caught by a boundary: the code that awaits
the request shows an `ErrorState`.

**Clicks of an unsteady hand** (`features/input/forgivingClicks.ts`, started by `main.tsx`). A mouse
that moves a little during a click loses it in a browser, which starts to drag a link or an image
after a few pixels and gives the click to the container when the release is just outside a button.
So no link or image of the app can be dragged, and a press on a link or button that ends within
10 pixels clicks it wherever it ends. Moving further away still takes the press back (WCAG 2.5.2). It
follows the mouse only: a browser has its own tolerance for a finger, which also scrolls. The canvases have
the same tolerance (section 13.1).

**Dialogs and keyboard focus** (`hooks/useDialogFocus.ts`). A dialog spreads the props the hook
returns (`ref`, `tabIndex={-1}`, `onKeyDown`). While it is open the hook focuses the dialog element
itself, so a screen reader reads its name first; Tab from the last control goes to the first and
Shift+Tab from the first (or from the dialog) to the last; Escape calls `onClose` and stops there,
so a dialog over another one closes alone; and when it closes, the focus returns to the element
that had it before, when that element is still in the page. A control that leaves the page while
it has the focus (the Build button of an empty slot, whose panel changes once the building is
placed) leaves the focus on the body, where the dialog element sees no key. The hook therefore
also listens on the document while the dialog is open: when the focus is on no element, the dialog
that opened last takes the next Tab (to its first control, Shift+Tab to its last) and the next
Escape. It is used by the "While you were
away" dialog (section 6.6), the menu drawer (section 6.6) and `SidePanel`.

**Details panel** (`components/SidePanel.tsx`). The map and the station pages show the panel of the
selected element in the same right-hand panel, and the market opens its past trips and settings from
the left (`side`): a modal dialog (`role="dialog"`, `aria-modal`) named
after the element, with a Close button on the line of its title (`SidePanelTitle`), over a dimmed backdrop that a click closes and
that is hidden from assistive technology. The panel and its backdrop are `fixed`, so they cover the
header and the chat bar and have the full height of the window. The shell raises the page above its
bars while a panel is open (`data-side-panel`), but not above the menu. A closed panel stays in the
page off screen, so it can slide in, but it is `invisible` and `aria-hidden`. The backdrop closes on
the click and not on the pointer down, since the click would then land on the bar under it.

**Keyboard path into a canvas** (`components/CanvasElementList.tsx`). A canvas is not reachable by
the keyboard, so each canvas page adds a folded list (a native `details` element) over it, in the
row of chips at its top left, out of sight until it has the focus. It names every element as a
button, grouped by kind, and a button selects its element as a click would, which opens the details
panel and moves the focus into it. The selected item carries `aria-current`. Below the `lg`
breakpoint the row of chips starts under the Menu button of the shell.

**Contrast and focus.** Every text colour reaches WCAG AA (4.5:1) on `slate-800`, the lightest
surface text sits on, and every text reaches it on the background set with it in the same class
string (section 15.2 checks both). `slate-500` and darker are not used for text. The primary
button (`stationButtonClassName` of `components/styles.ts`) is a sky-700 to sky-900 gradient under
sky-50 text, about 4.6:1 at its lighter end; it brightens on hover with a filter, not a lighter
colour, so the ratio holds. `index.css` draws a two pixel sky-300 outline around
the element that has the keyboard focus (`:focus-visible`), since the browser default is hard to
see on the dark surfaces. The rule is in the base layer, so a utility can override it: the dialog
elements carry `outline-none`, since they take the focus only for the next Tab to start inside
them.

**Laptop and tablet layout.** The shell switches between the sidebar and the drawer at `lg`. The
pages are single column below their own breakpoint: the market keeps the trip beside the commodity
table only from `xl` (1280 pixels). The commodity table scrolls inside its card on a narrow window, never the
page. The canvas pages fill the shell's content slot at every size: the space below the
header (Menu button, credits and station status bar) and above the chat bar, beside the sidebar from
`lg` up. Their section (`canvasPageClassName` of `components/styles.ts`) is in the shell's flow and
grows to the bottom of the window, since the shell is at least as tall as the window
(`min-h-full`). It is not `fixed`: a fixed canvas section with a z-index covered the credits and
the status bar. It is `isolate`, so the z-indexes of its chips and tooltip stay
inside it and never compete with the shell's drawer, backdrop and banners. The element that
`useCanvasCamera` measures (`canvasViewportClassName`) is absolutely placed over the section, so
its size never depends on the canvas drawn in it. The end-to-end golden path checks in a real
browser that both bars end above the canvas on the station and the map
(`e2e/support/shell.ts`); the app tests run without layout and check the order and the classes.
The section is at least 8rem tall (`min-h-32`), so a phone in landscape shows the page without
scrolling. The shell uses `dvh` and not `vh`, which counts the space under a phone browser's bars.
The other pages keep their own height, and the window scrolls when they are taller than it. The page
background is a layer fixed to the window (`App.tsx`), so it stays behind a page of any height.

## 11. Renderer + Panel Pattern

Both map and station use a renderer-registry approach.

Benefits:

- Canvas logic stays generic
- Domain-specific behavior lives in renderer/panel modules
- Easy to extend by adding renderer entries and panel components

Renderers are generic in their data type (`MapEntityRenderer<TData>`,
`StationEntityRenderer<TData>`). Callers never pick a renderer and its data separately. They call
`withMapEntityRenderer(element, visit)` or `withStationEntityRenderer(entity, visit)`, which
resolves the renderer, derives its data and passes both to a visitor that is generic in `TData`.
The type checker therefore rejects any call that pairs a renderer with another entity's data,
without `any` or casts. Both functions are typed by a named type in their `panels/types.ts`
(`WithMapEntityRenderer`, `WithStationEntityRenderer`), which is also how `mapCanvas.ts` receives
renderer access as a parameter instead of importing the registry.

## 11.1 Map Pattern

```mermaid
graph LR
    A[MapPage] --> B[mapEntities from useStation]
    A --> C[withMapEntityRenderer]
    C --> D[station renderer]
    C --> D2[hub renderer]
    C --> E[asteroid renderer]
    A --> F[drawEntity in mapCanvas.ts]
    A --> G[AbstractPanel]
    G --> SP[SidePanel]
    G --> H["withMapEntityRenderer -> renderer.renderPanel"]
```

`entityRenderers.tsx` defines label/icon/tooltip/panel behavior per map element type. `drawEntity`
resolves an entity's selection style only when that entity is selected.

## 11.2 Station Pattern

```mermaid
graph LR
    A[StationHomePage] --> B["slotLayout + buildings + catalog -> StationSlotEntity array"]
    A --> C[withStationEntityRenderer]
    C --> D[empty_slot renderer]
    C --> E[building_slot renderer]
    E --> F[buildingPanels registry by building type]
    A --> G[drawStationScene in stationScene.ts]
    A --> H[StationPanel]
    H --> SP[SidePanel]
    H --> I["withStationEntityRenderer -> renderer.renderPanel"]
```

`buildingPanels.tsx` maps building type id -> panel component; unknown types fall back to
`UnknownBuildingPanel`. Every building panel takes the same `BuildingPanelProps` (defined in
`pages/station/panels/types.ts`), so the registry is typed without `any`.
`toStationRendererData.ts` derives the renderer data for each slot kind. A `building_slot` entity
carries the `presentation` of its building type (name and icon path, from the catalog), so the
canvas draws the catalog icon and `BuildingPanelShell` titles every building panel with the
catalog name (`BuildingPanelData.buildingName`); panels do not hard-code their title. The way to another page
("Go to Map" on the mining docks and the scanner, "Open the market" on the Trade Dock) comes right
under the title.

### Construction panels

`pages/station/panels/construction/` holds what the station panels show about construction. It
reads only the station snapshot: each buildable entry and each building's `nextLevel` carry the
cost, duration and unmet prerequisites the API computed (`docs/route.md`), and a next level also
the constraint stats it changes (`effects`) and, for a factory, the level that life support allows
when it refuses the level (`lifeSupportGateLevel`).

- `EmptySlotPanel` lists one `BuildableBuildingItem` per buildable building: its catalog icon and
  name, its duration and its cost. A click anywhere on the item builds it. A building whose
  prerequisites are not met names them instead of its cost and comes last in the list
  (`sortBuildableBuildings`). A busy construction queue blocks them all, so it shows once above the
  list; for a VIP with room in the queue, a line says there that the pick is added to it. A slot that
  a waiting construction reserves shows the queue instead of the list. When a link opened the slot for a building that the station does not have, the panel says so,
  with the factories' speed for the radiators, and lists that building first.
- `BuildingPanelShell` ends every building panel with `BuildingConstructionSection`. While the
  building is constructing or upgrading, it shows `ConstructionProgress`: the level being reached,
  a progress bar and a countdown that advances four times a second (`useNowMs`), then
  `Finishing...` until the reload at the finish time applies it. Until the finish it also shows a
  `Cancel construction` or `Cancel upgrade` button, disabled while a station action is pending,
  with a line that says the full cost comes back. The button asks for a confirmation in its place,
  since the time already spent is lost: `Keep upgrade`, which takes the focus, or `Yes, cancel`,
  which cancels the job (`onCancelConstruction` of the panel context, section 9.4). It hides both once the finish is past, since the API then answers a cancel
  with `409 construction_not_running`; with a browser clock behind the server's, a click just
  before the finish can still get that refusal. At the maximum level
  (`nextLevel` is `null`) it says so. Otherwise it shows the next level with what it changes
  (`LevelEffectList`, such as `Power generation (with water): 120 kW -> 153.6 kW`), its duration, its
  cost and its blockers, on a card that is a button as a whole. Unmet prerequisites and the life
  support gate show instead of the cost.
- `WaitingBuildList` lists the jobs that wait, each with its cancel. `EmptySlotPanel` and every
  building panel show it while a job waits. For a VIP, a building that is upgrading also shows its
  next level, whose button adds the upgrade to the queue. `WaitingTripList`
  (`components/mining/`) does the same for the mining trips, in the mining docks panel and in
  `AsteroidPanel`, whose launch button reads `Add trip to queue` while every rig is out.
- `CostList` is the shared cost component: each resource of a cost with its catalog name and icon,
  the units the station holds and the units it takes, and the units missing on a line the station
  cannot pay.
- `constructionOrder.ts` holds the pure helpers. `assessConstructionOrder` lists the blockers of
  one level in the order the API checks them: unmet prerequisites, the life support gate of a
  factory's next level (`Life support allows factories up to level 2: upgrade Life Support
first.`), a busy construction queue (a building that is constructing or upgrading, since the API
  runs one job at a time, decision D4) or, for a VIP, a full one, and missing resources. Its
  `joinsQueue` tells that the order would wait, which the web app sends as `queue: true`. A build or upgrade button is enabled only when there is none and no
  station action is pending. The queue and the affordability are read from the last snapshot,
  which can be behind the server (the reactor burns water between snapshots), so the API may
  still refuse an order the panel allows.
- `constructionErrors.ts` gives the sentence of each refusal code of the build, upgrade and
  cancel commands (`insufficient_resources`, `prerequisite_not_met`,
  `life_support_level_too_low`, `construction_queue_full`,
  `max_level_reached`, `building_under_construction`, `building_already_upgrading`,
  `slot_occupied`, `building_type_already_exists`, `construction_not_running`, `vip_required`, `needed_by_queue`,
  `queue_item_not_found`, and the
  `404 building_not_found` of a building that no longer exists, such as a construction cancelled
  in another tab) and a generic sentence for each command for any other failure. The panels show
  the message of the last failed action.

### Constraint panels

The fusion reactor, radiators, life support and storage panels (roadmap item `P4-06`) show the
balance their building acts on, from the `stationStatus` of the panel context. The reactor, the
radiators and the storage show the power, heat or storage gauge of the status bar (`PanelGauge`,
around the `StatusGauge` of section 10): with the power factor when it is below 100%, the factories'
speed, or a line that the station is over capacity. Life support lists its figures
(`stationPanelFigures.ts`, `PanelFigureList`): the highest factory level, whether it is dry and the
factories' speed. The reactor and life support panels add `BurnedResourceList`: each resource the
station burns, its rate per hour, and whether it is dry or how long it lasts at that rate, a
countdown that advances every second (`useNowMs`); a resource that is not dry and has no `dryAt`
`lasts longer than the game can count`. The effect of the next level shows in the panel's
construction section, which the section above describes.

### Trade panels

The Trade Dock panel (`TradeDockPanel`, roadmap item `P7-05`) reads `useMarketFeed` (section 7.6),
so it loads when the panel opens. It shows the figures the API gives for the
station's Trade Dock (`trade_dock` of `GET /v1/hubs`): the freighters away against
`max_active_freighters` (delivery trips to the Aldrin Cycler included), the `cargo_units` of one leg
and the commission rate on sales. The trips themselves are on the market page, which it links to. A Trade Dock under construction (`trade_dock` is `null`) does not trade yet, which the
panel says. It has loading and error states with a retry.

The storage panel gives each resource of the inventory a "Sell" link to `marketSellPath` when the
station has a built Trade Dock (`hasBuiltTradeDock` of `features/station/tradeDock.ts`: a Trade
Dock at level 1 or more, as the API counts it). Without one, a Trade Dock being required to trade
(decision D22), it shows no link and says that selling needs a Trade Dock.

Each resource the station holds also has a "Discard" button, for goods that no hub buys. It opens
`DiscardGoodsForm` under the resource, for one resource at a time: the units to discard, everything
held at first, a line that says they are gone for good, a "Keep" button and a button that names the
units. A confirmed discard calls `onDiscardGoods` of the panel context; when the API answers
`409 insufficient_inventory`, the page says that the goods are gone and reloads the snapshot.

## 11.3 Factory Panel

The refinery and the assembler share one panel, `FactoryPanel` in `pages/station/panels/factory/`.
Like every building panel it renders inside `BuildingPanelShell`, so it ends with the construction
section (section 11.2): the running construction or upgrade of the factory, or its next level and
upgrade button. While the factory is under construction (level 0) every blueprint is locked, since
the API refuses production until the building is built. Its parts:

- `factoryPanelModel.ts`: pure functions, tested on their own. They list the blueprints of a
  building type with their lock state (a blueprint is locked while the building level is below
  its `minBuildingLevel`), choose the blueprint selected first, compute the cycle progress from
  `cycleStartedAt` and `cycleFinishAt` for the live clock, list why the factory is not at full
  speed, and read the batch count.
- `FactoryJobCard`: the current job, its status (running, blocked or batch complete), its cycle
  count, the progress bar of the running cycle (the shared `components/ProgressBar.tsx`, drawn at
  a clock that runs only with the cycle, `useNowMs`) and the button that stops the job or clears a completed batch.
- `FactorySpeedNotice`: the one area that says why the factory is not at full speed. It lists the
  blocked reason of the job (`missing_inputs` with the inputs of one cycle the station lacks, or
  `storage_full`) and then the `slowdownReason` of the job (`low_power`, `too_hot`,
  `no_water`), the station's reason, which the API sends for a running or blocked job. While a
  cycle runs, its title names the next cycle and a line says that the running one keeps the speed
  it started at (ADR-0007, section 7). It renders nothing when there is no reason.
- `ProductionOrderForm`: the blueprint picker (locked blueprints are listed, disabled, with the
  level they need), the recipe of the selected blueprint with the units the station holds
  (`RecipeLines`), the mode (continuous or batch) and the start button. The batch count is a whole
  number from 1 to the catalog's `maxBatchCycles`, so the web app does not repeat the config
  value. The start button is disabled while a job runs or is blocked: the player stops it first.

## 12. Data Flow: API to UI

```mermaid
sequenceDiagram
    participant UI as React Page
    participant Hook as useStationState
    participant API as features/station/api.ts
    participant BE as Beltwork API

    UI->>Hook: load on mount
    Hook->>API: fetchStationSnapshot()
    API->>BE: GET /v1/station
    BE-->>API: StationSnapshotResponse
    API-->>Hook: parsed StationSnapshot
    Hook-->>UI: state update (inventory/buildings/buildables)

    UI->>Hook: upgradeBuildingById(buildingId)
    Hook->>API: upgradeStationBuilding(buildingId)
    API->>BE: PATCH /v1/station/buildings/:buildingId {action:'upgrade'}
    BE-->>API: updated StationSnapshotResponse
    API-->>Hook: parsed StationSnapshot
    Hook-->>UI: immediate refresh from authoritative snapshot
```

## 13. Canvas Interaction Architecture

## 13.1 Shared Principles

Map and station canvases both implement:

- Resize-aware canvas dimensions and camera transforms (`scale`, `offset`) through
  `pages/render/useCanvasCamera.ts`
- Wheel zoom through `pages/render/useCanvasWheel.ts`, which adds a listener that is not passive:
  React's own is, so an `onWheel` prop could not keep the window from scrolling
- Pointer world-coordinate conversion
- A click that forgives a small movement: a pointer that moves up to `pointerSlipPx`
  (`features/input/pointerSlip.ts`) between the press and the release still clicks, and selects what
  was under the press. Above it, the press was a drag and selects nothing. The view follows the
  pointer from the first pixel, so a pan shorter than that also counts as a click
- Pointer capture from the press on, so a release outside the canvas still ends it
- Overlay panel opening on selected entity

`useCanvasCamera({ scene, getInitialView, clampOffset })` owns the camera of both pages:

- Measures the canvas container with a `ResizeObserver` (`useElementSize`, which the belt of the
  landing page uses too). A measurement that matches the stored
  size keeps the stored object, so it does not re-render the page.
- Applies the page's initial view the first time `getInitialView` returns one (the map waits
  for the player position), and applies it again for each new canvas size until the page sets a
  view (a pan or a zoom). The canvas pages share the shell's content slot with the
  credits and the status bar above them, which load after the canvas is first measured, so the
  first view is the one that fits the canvas as it is finally shown, and the end-to-end tests can
  compute it from the canvas's box. Once the page has set a view, a resize only clamps it. A view
  set before the initial view could be computed is replaced by it.
- Passes `scene` (the map world bounds, or the station image size) to `getInitialView` and
  `clampOffset`; the pages read their scene from that argument, not from a module constant.
- Clamps the stored view with the page's `clampOffset` on every render and on every `setView`
  call, and stores the result only when it differs from the stored view. Since a stored view is
  already clamped, that happens only after the canvas size or the scene changed. The clamped offset
  is stored, so a later resize starts from it. Because the result is compared, not the inputs,
  `scene` may be a new object on every render; `clampOffset` must be pure and idempotent.
- Makes these adjustments during render, so a frame is never drawn with an unclamped view.

## 13.2 Map Camera

The camera itself is in `pages/map/render/mapCamera.ts`, a module with no import, so the
end-to-end tests (`e2e/support/mapScreen.ts`) click an element where the page draws it with the same
functions:

- `initialMapView(...)` centres the player's station, zoomed so the scan area fits the canvas
  (at most `MAP_INITIAL_SCALE`); the page waits for the map snapshot to know the scan area
- `zoomMapViewAt(...)` applies one wheel step around the pointer, within `MAP_MIN_SCALE` and
  `MAP_MAX_SCALE`
- `clampMapCameraOffset(...)` enforces world-bound camera limits

Drawing and hit-testing are defined in `pages/map/render/mapCanvas.ts`:

- `drawBackgroundAndWorldBorder(...)` clears the canvas and paints the world border rectangle
- `drawEntity(...)` draws the icon (larger and lit under the pointer) and the selection reticle
- `drawScanArea(...)` and `drawScanRangeMarkers(...)` (`scanArea.ts`) draw the scan disk and the
  rings of the asteroids in range
- `driftAsteroids(snapshot, nowMs)` (`asteroidDrift.ts`) places the asteroids at an instant and tells
  which are in scan range; `rigTarget` gives where a rig flies to, just past the edge when its
  asteroid has crossed it during the trip; `drawDriftArrow` draws the arrow of the selected asteroid
- `drawCyclerPath(...)` (`cyclerPath.ts`) draws the cycler's path split at its position
- `findEntityHits(...)` gives the elements under a point in world coordinates, and `pickHit(...)` the one
  that a press selects: the player's own station first, then the next station with each press at the same place
- `drawStationCourse(...)` (`stationCourse.ts`) draws the line of a course and the ring of the parking spot with the time left

Under the map canvas, `MapAmbientCanvas` draws the ambient layer of `render/ambient.ts` on its own
animation clock (`components/canvas/useAnimationLoop.ts`): the nebula, three layers of stars that
move with the camera at different speeds, a faint grid, the scanner's sweep over the scan area and
a glow under the hovered or selected entity. It is decoration only: the main canvas draws the same
game state with or without it, so the main canvas still redraws only when the state or the view
changes. When the camera moves, every layer draws at once, in the same frame as the main canvas, so
nothing trails the entities. The ambient canvas comes after the main one in the document (tests and the end-to-end
helpers find the main canvas first, and skip `aria-hidden` canvases) and paints under it
(`-z-10`).

Between the two, `MapShipsCanvas` draws the other players' ships (`render/otherShips.ts`) at 10 frames
a second, placed for the current time from their stored times. They have a canvas of their own so that
hundreds of them move without a render of the page. `placeShips` gives the positions, and `drawShips`
draws one path per colour for each part: a dashed route line, dimmer and thinner than on the player's
own ships, and a small dim dot with a short trail. Only the part of the line in view is drawn, also when
the ship is out of view. A rig at its asteroid is a dot beside the icon, with no route line.

Over the main canvas, `MapFxLayer` draws the player's rigs at work (`render/miningWork.ts`: beam, sparks
and chips) and what happens once (`render/mapMoments.ts`): the ring of a scan, a launch with the light
that runs ahead on the route, an arrival, the ring that closes around the selection, and an emptied
asteroid that breaks. `useMapMoments` compares each snapshot with the one before (`mapChanges.ts`), so
the first snapshot of a visit shows nothing, nor does what happened during an absence. Freighters
arrive by the clock (`tripArrivals`). Other players' business shows nothing. A scan is
told by its action (`scan.done`), because launches and arrivals renew the date of the last scan too. The
hook also tells `HudFeedback` that the
goods come from the station on the map (`features/effects/gainOrigin.ts`).

A selected element that the panel would cover, or that lies outside the canvas, glides into the free part
(`revealOffset` of `mapCamera.ts`, `useViewGlide`). The player's own pan or zoom stops the glide. On a
phone the panel covers the canvas, so the view stays.

## 13.3 Station Camera

`pages/station/slotLayout.ts`, a module with no import, holds the scene's isometric grid
(`stationPoint(x, y, z)`), the slot positions on it, the outline of the deck's floor, the scene size and the first view
(`getFittingView`, which shows the whole station). The end-to-end tests
(`e2e/support/stationScreen.ts`) click a slot with them.

`pages/station/stationArt.ts` lists the images the scene is composed of. The platform is one image
with its pads, pipes, containers and berths; each large element of the outer ring is its own image
with a grid position, a width and the point it stands on, so it can be moved, swapped, given a lamp
or left out by editing one entry. The scene is drawn on three canvases:

- `StationSpaceLayer` (`render/stationSpace.ts`), under the scene: a nebula, stars and asteroids
  that drift at three distances. It stays in place when the station is panned.
- The scene (`drawStationScene(...)` in `render/stationScene.ts`), which redraws only when the state
  or the view changes: the platform, the ring's elements, the deck's floor again (it lies above
  the ring, so it hides their feet), then the slots from back to front.
- `StationFxLayer` (`render/stationFx.ts`), over it: the ships, the lamps and lit windows, a status
  lamp for each building (amber while it is constructed or upgraded, red while its factory is
  blocked, bright while it produces) and the ring of the hovered and selected pads. A flying ship has a trail, and it blows up dust at its berth.

The two layers are `components/canvas/AnimatedLayer.tsx`: decorative, at most 30 frames a second,
stopped while the tab is hidden, and still under `prefers-reduced-motion`, where only docked ships
show. All three canvases use the screen's pixel density, up to 2. The frame rate holds while the camera
is still: given a `view`, `useAnimationLoop` also draws in a layout effect when it changes, and the
scene draws in one too, so the ships and lamps stay on the buildings during a pan or a zoom.

On top of what the station is, the scene shows what happens to it:

- What changed since the last snapshot shows on the scene for a moment (`useSceneMoments`, over the
  pure `stationChanges`): the cost of an order flies from the storage gauge to its pad, a finished
  building drops in or hops with its level over it. The first snapshot of a visit shows nothing,
  nor does what finished over a minute ago, while the computer slept.
  `render/buildingMotion.ts` moves the buildings of the scene, which then redraws until all of them
  stand still, and `render/sceneMoments.ts` draws the rest on the layer of the effects.
  `render/buildingWork.ts` draws the welding at a building in progress and the warm air over a running
  factory.
- The scene tells `HudFeedback` where a gain came from, such as a factory or a berth
  (`features/effects/gainOrigin.ts`), so the goods fly from there to their gauge.
- `SceneAlertGlow`: the edge of the scene glows once when the power falls short, the storage is over
  capacity or life support runs dry.

`stationShips.ts` decides which ship is at which berth: the mining rigs use the left one and leave
and come home at the times of the active mining operations; the Trade Dock's freighters use the
right one at the times of the trips (`useStationTrips`). A service shuttle, which stands for nothing
in the game, calls once a minute at a berth no trip needs.

While a rig is home it waits for an assignment, so it blinks yellow at its berth, twice a second
(steady under `prefers-reduced-motion`). While the Trade Dock has a freighter free to leave, the one at
the right berth glows purple, swelling and fading over four seconds so that it distracts less.
`WaitingShipNote.tsx` lies over each and says how many ships wait, under a mouse, with the keyboard
focus or on a tap, with a link to the map or the market.

A building's base is measured on its image (`features/station/buildingBases.json`: its ends, and how
much to flatten the image, because the generated art is up to a few degrees off the grid), so every
look stands on the middle of its pad. Run `npm run assets:measure` after adding or changing a
building image; a test fails when one is not measured.

`stationScene.ts` also has:

- `clampCameraOffset(..., imageSize)`, which clamps the view to the bounds of the scene
- `findStationSlotAt(...)`, the hit-test: the pad's diamond, or the body of the building in front
- `findDropSlotAt(...)`, the hit-test of a dragged building: the pad first, since its base follows the
  pointer

## 13.4 Visual Design System

The palette, type and motion are tokens in the `@theme` block of `src/index.css`:

- The Tailwind scales `slate`, `sky`, `cyan`, `teal`, `amber`, `emerald` and `rose` are retuned to
  the Beltwork palette (navy ink, a cyan signal colour for actions and selection, brass for credits
  and construction, mint for success, coral for errors), so the utility classes across the app
  take it without being rewritten. Semantic names (`ink-*`, `signal`, `brass`, `mint`, `coral`,
  `mars`, `moon`) name the same colours for new code. The contrast test reads the retuned values
  from `index.css` (section 15.2).
- Inter (UI, tabular figures) and Space Grotesk (headings, wordmark) are bundled from
  `@fontsource-variable`, so no font is loaded from another origin.
- `.bw-glass` is the one card surface, `.bw-icon-tile` the one icon frame, and the animations
  of `index.css` share one easing. `.bw-stagger` lets the items of a list appear one after the other,
  and `.bw-skeleton` stands for content on its way. Everything that moves stops when
  `prefersReducedMotion()` is true (section 7.15), and the canvas layers then hold still.
- `components/canvas/AmbientBackdrop.tsx` draws a slow nebula with one WebGL fragment shader over
  the page background art, at a third of the screen's resolution and at most 24 frames a second,
  paused while the tab is hidden: at full strength on the login page and dimmed behind the shell.
  Without WebGL the CSS background shows alone.
- `components/icons/UiIcon.tsx` holds the line icons of the interface (navigation, gauges,
  actions), all on one 24 pixel grid and stroke.

The art is delivered as WebP copies: `build/optimizedImages.ts`, a Vite plugin, writes a copy of
each source PNG of `public/assets` into `public/img` (git-ignored) before the dev server or a build
starts, at the width each family is drawn (512 pixels for buildings, 256 for the other icons, 1024 for the
Aldrin Cycler of the landing page, 640
for the station's elements, 2048 for its platform, 1920 for page art, 720 and 2560 for the
screenshots of the landing page). The client loads only those copies (`features/station/iconPaths.ts`); the
1024 pixel PNGs stay in Git LFS as the sources. A copy is written again only when its source is
newer, and a source that is not a PNG (an LFS pointer) is skipped with a warning.

The images of the store (`public/assets/store/*.webp`) are the exception: they are delivered as they
are and stored in plain Git, not in Git LFS (`.gitattributes`).

Images are downloaded once. `getImagePath` (`features/assets/imagePath.ts`) adds the hash of the
file to the address of each image, from the list the plugin serves, and the plugin does the same in
the stylesheets, so the browser keeps an image until a release changes it (`apps/web/nginx.conf`).
Always build an address with `getImagePath`. The canvases also share their loaded images for the
life of the tab (`sharedImages` of `pages/render/loadImage.ts`), so the station and the map are
drawn at once when the player comes back to them.

## 14. State and Ownership Boundaries

- Auth state ownership: `useSessionProfileState` (wrapped by `AuthSessionProvider`)
- Gameplay read-model ownership: `useStationState` and the hooks it composes (wrapped by
  `StationProvider`)
- Credits ownership: `WalletProvider` (balances) and `useWalletEntries` (ledger pages)
- Store and purchase ownership: `ShopProvider`
- Route ownership: `App.tsx`
- Shell/layout ownership: `StationLayout`
- Screen interaction ownership: page components (`MapPage`, `StationHomePage`, `JournalPage`,
  `MarketPage`, `ContractsPage`)
- API transport/parsing ownership: `features/*/api.ts`

This separation keeps domain logic centralized while pages remain focused on interaction and rendering.

## 15. Testing Architecture

Web tests are Vitest + jsdom.

- Setup file: `src/test/setup.ts`
- Provides `@testing-library/jest-dom` matchers
- Before each test: stubs `ResizeObserver` (when jsdom lacks it) and mocks
  `HTMLCanvasElement.getContext` to return a fresh canvas context double
- After each test: unmounts rendered trees, restores real timers, restores and clears all mocks and
  spies, and removes stubbed globals

### 15.1 Test Isolation Rules

- Every test starts from a clean environment. Install spies, fake timers and global stubs inside
  the test or in `beforeEach`, never in `beforeAll` or at module level, because the shared
  `afterEach` removes them after each test.
- Test files do not repeat the teardown. `src/test/setup.ts` owns it.
- Wait for what the user sees, not for `window.location`. React Router applies navigation inside a
  React transition, so `window.location.pathname` changes before the new route is rendered. After
  a navigation, use `findBy*` queries (or `waitFor` on the DOM) before asserting on page content.

Typed test doubles live in `src/test/fixtures/`:

- `stationContext.ts` builds a complete `StationContextValue` (`buildStationContextValue(overrides)`)
  with spies for every action, so component tests do not use `any` and break at compile time when
  the context shape changes.
- `stationRows.ts` builds station view models from contract bodies mapped with
  `toStationSnapshot` (`buildBuildingRow`, `buildBuildableBuildingRow`), and the context of the
  station panels (`buildStationPanelContext(overrides)`) with spies for every action, production
  commands included.
- `canvasContext.ts` builds the 2D canvas context double (`createCanvasContextDouble()`) used by
  `setup.ts` and by the canvas drawing tests. It returns the context and its typed spies, so tests
  assert on what was drawn without casting. Page tests call `captureCanvasDrawing()` to make every
  canvas share one double and read the camera from what was drawn (pan, zoom around the pointer,
  upgrade progress).

- `apiResponses.ts` builds the API bodies and `Response` objects a stubbed `fetch` returns, from
  the schemas of `@beltwork/contracts` (section 7.4), so a fixture the API could not send fails
  the test that builds it. `buildCatalogResponse(overrides)` is the catalog fixture.
- `catalog.ts` (`buildTestCatalog()`) and `CatalogTestProvider.tsx` give components that call
  `useCatalog` a ready catalog built from that fixture (section 7.5). Every test that renders a
  page or panel under `CatalogProvider` in the app wraps it in `CatalogTestProvider`.
- `walletResponses.ts` builds the bodies of the wallet routes, and `walletContext.ts`
  (`buildWalletContextValue(overrides)`) a loaded `WalletContextValue` with a `refresh` spy, for
  the pages that read `useWallet` without `WalletProvider`.
- `marketResponses.ts` builds the bodies of the market routes with the builders of
  `apiResponses.ts`; `buildPricedHubCommodity` prices a commodity with the domain, as the API
  does. `marketApi.ts` (`stubMarketApi(handlers)`) stubs `fetch` with every route of the market
  page, answering each with its fixture unless a test gives a handler, and records the requests.
- `mapPanelContext.ts` builds a loaded market snapshot and feed from those fixtures
  (`buildMarketSnapshot`, `buildMarketFeed` with a `refresh` spy) and the context of a map panel
  (`buildMapPanelContext`), for the map panels and `AbstractPanel`, which take the market feed as a
  prop instead of loading it.

- `eventSource.ts` (`stubEventSource()`) replaces the global `EventSource`, which jsdom lacks, for
  one test, and records every stream the code opens; the test opens, refuses, breaks or sends events
  on them (`open`, `refuse`, `drop`, `emit`). Without it, `LiveUpdatesProvider` is `unavailable`
  and the world chat polls, as in a browser without `EventSource`.

`src/test/fixtures/canvasViewport.ts` (`stubCanvasViewport(size)`) gives elements a fixed size and
installs a `ResizeObserver` the test can trigger, for camera and hit-testing tests.

### 15.2 Accessibility Checks

- `src/test/axe.ts` runs `axe-core` on a rendered tree. `expectNoAxeViolations(container)` fails
  with one line per violated rule, its help text and the nodes it names. It turns off two rules
  that cannot hold in jsdom: `color-contrast` (jsdom loads no stylesheet and computes no layout,
  so axe reads no colour) and `region` (a component test renders a page without the shell's
  `<main>`). Every page has at least one test that calls it: the login, account, station, map,
  journal, market, contracts and leaderboard pages in their loaded state (the station and the map
  also with a details panel open, the market with a trip line), and the journal, market, contracts
  and leaderboard pages in their error state too. The shell (`App.test.tsx`), the "While you were away" dialog,
  the error boundaries and the state messages have one too.
- `src/test/colorContrast.test.ts` checks the contrast that axe cannot check here. It reads every
  non-test source file of `src/` as text (`import.meta.glob` with `?raw`), takes the Tailwind colour
  classes of each string literal, reads their values from the `@theme` block of `src/index.css`
  where it retunes them and from the `tailwindcss` package otherwise (OKLCH, converted to sRGB by
  `src/test/colorContrast.ts`), and requires a WCAG ratio of at least 4.5 for
  every text colour on `slate-800`, and for every text on each background or gradient end of the
  same string, composited over the page colour `slate-950`. A class with a `disabled:` variant is
  skipped: WCAG exempts inactive controls.
- What a test cannot see is checked by hand before a change to the layout or the interaction
  model is merged, with this checklist. Roadmap item `P8-03` ran the layout item and the focus of
  the drawer and the station panel in headless Chrome at 1366x768, 1280x800, 1024x768 and
  768x1024, against a local API:
  - Each page at a laptop and a tablet width: no sideways scroll of the page, nothing hidden under
    the Menu button or the chips.
  - The keyboard alone: start a guest, open the drawer below `lg`, reach every page, open a map
    element and a station slot from the lists, act in their panels, close them with Escape, and
    see the focus ring at every step.
  - The "While you were away" dialog: focus inside, Tab stays inside, Escape closes it.

Typical tests include:

- Route/auth flow behavior (`App.test.tsx`)
- Map canvas utility behavior (`mapCanvas.test.ts`, `scanArea.test.ts`, `freighterTrips.test.ts`)
- Panel rendering contracts (map and station panel tests)
- Station interaction behavior (`StationHomePage.test.tsx`)

## 16. How to Extend Safely

## 16.1 Add a New Authenticated Page

1. Create a page component in `pages/`.
2. Add an entry to `SHELL_PAGES` in `App.tsx` (path, name, `lazyPage` import): the route, its chunk,
   its error boundary and the station background follow from it. Never import a page statically.
3. Add nav link in `StationLayout` if user-facing.
4. Reuse context hooks (`useAuthSession` / `useStation`) instead of duplicating fetch logic.
5. Show its requests with `LoadingState`, `ErrorState` and `EmptyState` (section 10.1), and add a
   test that calls `expectNoAxeViolations` (section 15.2).

## 16.2 Add a New Station Building Panel Type

1. Create panel component in `pages/station/panels/`.
2. Type its props as `BuildingPanelProps` and register it in `buildingPanels.tsx` by building
   type key.
3. Ensure API returns matching `building_type` values.
4. Add the building's icon under `public/assets/icons/buildings/`, named after the `icon` id the
   building has in `gameconfig/buildings.json` (the client loads its WebP copy, section 13.4). The panel gets its title and the canvas its
   image from the catalog.

## 16.3 Add a New Map Entity Type

1. Extend `MapElement` and related types in `types/app.ts`.
2. Add renderer entry in `pages/map/panels/entityRenderers.tsx`, and a case for the new type in
   `withMapEntityRenderer` (the compiler flags the missing case).
3. Ensure `MapPage` receives entity data from `useMapSnapshot` and API parsing, and add the
   type to `toMapElements` and `selectionOnMap` (`features/station/mapElements.ts`).
4. Name its group in the keyboard list (`GROUP_BY_TYPE` of `pages/map/mapElementList.ts`, whose
   order is the order of the list; the compiler flags a missing group).

## 17. Quick Glossary

- Feature: domain module owning API calls and context contracts.
- Hook: reusable state+behavior unit.
- Provider: context wrapper that supplies hook state to descendants.
- Page: route-level screen orchestrating interactions.
- Component: reusable UI unit.
- Renderer registry: map from entity type to behavior for label/icon/tooltip/panel.
