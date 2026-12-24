import { html, type Html, type HtmlValue } from './html.js'
import type {
  listAiCalls,
  listBots,
  listSessionsOfBot,
  readBot,
  readSession,
  summariseActions,
  summariseAiCalls,
} from './console-queries.js'

/** The pages of the operator console, as HTML without scripts. */

type Rows<Query extends (...args: never[]) => Promise<unknown>> = Awaited<ReturnType<Query>>
type SessionDetail = NonNullable<Rows<typeof readSession>>
type AiCallRow = SessionDetail['calls'][number]
type ActionRow = SessionDetail['actions'][number]

/** Outcomes and statuses that need no attention. */
const GOOD = new Set(['ok', 'completed', 'active'])
const QUIET = new Set(['skipped', 'running', 'interrupted', 'retired', 'budget'])

/** The style sheet of every page, served at `/style.css`. */
export const CONSOLE_STYLE = `
:root{color-scheme:light dark;--line:#8884;--dim:#888;--bad:#d33;--good:#2a8a4a}
body{font:14px/1.5 system-ui,sans-serif;margin:0 auto;max-width:1200px;padding:1rem}
nav a{margin-right:1rem}h1{font-size:1.4rem}h2{font-size:1.1rem;margin-top:2rem}
.scroll{overflow-x:auto}table{border-collapse:collapse;width:100%}
th,td{border-bottom:1px solid var(--line);padding:.35rem .6rem;text-align:left;vertical-align:top}
pre{background:#8881;max-height:32rem;overflow:auto;padding:.7rem;white-space:pre-wrap;overflow-wrap:anywhere}
.good{color:var(--good)}.bad{color:var(--bad)}.quiet,.dim{color:var(--dim)}
article{border-left:3px solid #58a;margin:1rem 0;padding:.2rem 0 .2rem .9rem}
dl{display:grid;gap:.2rem 1rem;grid-template-columns:max-content 1fr}dd{margin:0}
`

/** Wraps the content of a page. */
export function page(title: string, content: Html): string {
  return `<!doctype html>\n${
    html`<html lang="en">
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>${title} - Beltwork bots</title>
        <link rel="stylesheet" href="/style.css" />
      </head>
      <body>
        <nav>
          <a href="/">Bots</a><a href="/calls">Model calls</a
          ><a href="/calls?purpose=chat">Chat calls</a><a href="/metrics">Metrics</a>
        </nav>
        <h1>${title}</h1>
        ${content}
      </body>
    </html>`.text
  }`
}

/** The overview: how the last 24 hours went, then every bot. */
export function overviewPage(data: {
  readonly bots: Rows<typeof listBots>
  readonly calls: Rows<typeof summariseAiCalls>
  readonly actions: Rows<typeof summariseActions>
}): string {
  const active = data.bots.filter((bot) => bot.status === 'active').length
  return page(
    'Bots',
    html`<p>${active} active, ${data.bots.length - active} retired. Times are in UTC.</p>
      <h2>Model calls, last 24 hours</h2>
      ${table(
        ['Purpose', 'Model', 'Status', 'Calls', 'Input tokens', 'Output tokens', 'Average time'],
        data.calls.map((row) => [
          row.purpose,
          row.model,
          mark(row.status),
          row.calls,
          row.inputTokens,
          row.outputTokens,
          `${String(row.averageMs)} ms`,
        ]),
      )}
      <h2>Actions, last 24 hours</h2>
      ${table(
        ['Action', 'Outcome', 'Code', 'Count'],
        data.actions.map((row) => [row.kind, mark(row.outcome), row.code, row.actions]),
      )}
      <h2>All bots</h2>
      ${table(
        ['Name', 'Profile', 'Status', 'Chats', 'Created', 'Last session', 'Next session'],
        data.bots.map((bot) => [
          botLink(bot.playerId, bot.name),
          bot.profileId,
          html`${mark(bot.status)} ${bot.retiredReason}`,
          bot.chats ? 'yes' : 'no',
          time(bot.createdAt),
          time(bot.lastSessionAt),
          time(bot.nextSessionAt),
        ]),
      )}`,
  )
}

/** The latest model calls of all bots, with what each answered. */
export function callsPage(calls: Rows<typeof listAiCalls>): string {
  return page(
    'Model calls',
    html`<p>
        The latest calls, newest first. Show only
        <a href="/calls?status=invalid_output">invalid answers</a>,
        <a href="/calls?status=error">errors</a> or
        <a href="/calls?purpose=strategy">strategy calls</a>.
      </p>
      ${table(
        ['Time', 'Bot', 'Purpose', 'Status', 'Took', 'Answer'],
        calls.map((call) => [
          html`<a href="/sessions/${call.sessionId}#call-${call.id}">${time(call.startedAt)}</a>`,
          botLink(call.playerId, call.name),
          call.purpose,
          mark(call.status),
          `${String(call.latencyMs)} ms`,
          html`${call.error}${call.parsed === null ? null : json(call.parsed)}`,
        ]),
      )}`,
  )
}

/** One bot: what it remembers, what it plans, and its sessions. */
export function botPage(
  { bot, name, lastSeenAt }: NonNullable<Rows<typeof readBot>>,
  sessions: Rows<typeof listSessionsOfBot>,
): string {
  return page(
    name,
    html`<dl>
        <dt>Profile</dt>
        <dd>${bot.profileId}${bot.chats ? ', chats' : ', does not chat'}</dd>
        <dt>Status</dt>
        <dd>${mark(bot.status)} ${bot.retiredReason}</dd>
        <dt>Created</dt>
        <dd>${time(bot.createdAt)}</dd>
        <dt>Last seen</dt>
        <dd>${time(lastSeenAt)}</dd>
        <dt>Next session</dt>
        <dd>${time(bot.nextSessionAt)}, ${bot.nextSessionMinutes ?? '-'} minutes</dd>
      </dl>
      <h2>Memory</h2>
      <pre>${bot.memory === '' ? '(empty)' : bot.memory}</pre>
      <h2>Character</h2>
      ${
        bot.character === null
          ? html`<p>None yet.</p>`
          : html`<p>${bot.character.personality}</p>
              <p>${bot.character.backstory}</p>`
      }
      <h2>Current strategy</h2>
      ${bot.strategy === null ? html`<p>None yet.</p>` : json(bot.strategy)}
      <h2>Sessions</h2>
      ${table(
        ['Start', 'End', 'Status', 'Actions', 'Model calls', 'Error'],
        sessions.map((session) => [
          html`<a href="/sessions/${session.id}">${time(session.startedAt)}</a>`,
          time(session.endedAt),
          mark(session.status),
          session.actions,
          session.calls,
          session.error,
        ]),
      )}`,
  )
}

/** One session as a timeline of model calls and actions, in the order they happened. */
export function sessionPage({ session, name, profileId, actions, calls }: SessionDetail): string {
  const entries = [
    ...calls.map((call) => ({ at: call.startedAt.getTime(), content: aiCallEntry(call) })),
    ...actions.map((action) => ({ at: action.at.getTime(), content: actionEntry(action) })),
  ].sort((left, right) => left.at - right.at)
  return page(
    `Session of ${name}`,
    html`<p>
        ${botLink(session.playerId, name)}, ${profileId}. ${time(session.startedAt)} to
        ${time(session.endedAt)}, ${mark(session.status)}. ${session.error}
      </p>
      ${entries.length === 0 ? html`<p>Nothing recorded yet.</p>` : null}
      ${entries.map(({ content }) => content)}`,
  )
}

function aiCallEntry(call: AiCallRow): Html {
  const tokens = `${String(call.inputTokens ?? '?')} tokens in (${String(
    call.cachedInputTokens ?? 0,
  )} cached), ${String(call.outputTokens ?? '?')} out`
  return html`<article id="call-${call.id}">
    <p>
      ${time(call.startedAt)} <strong>${call.purpose} call</strong> ${mark(call.status)}
      <span class="dim">${call.model}, ${call.latencyMs} ms, ${tokens}</span>
    </p>
    ${call.error === null ? null : html`<p class="bad">${call.error}</p>`}
    ${call.parsed === null ? null : json(call.parsed)}
    ${
      call.memoryBefore === call.memoryAfter
        ? null
        : html`${fold('Memory before', call.memoryBefore)}${fold('Memory after', call.memoryAfter)}`
    }
    ${fold('Prompt', call.prompt)}${fold('System prompt', call.systemPrompt)}
    ${call.responseText === null ? null : fold('Raw answer', call.responseText)}
  </article>`
}

function actionEntry(action: ActionRow): Html {
  return html`<p>
    ${time(action.at)} <strong>${action.kind}</strong> ${mark(action.outcome)} ${action.code}
    ${action.reason}
    <span class="dim">${JSON.stringify(action.detail)}</span>
  </p>`
}

function table(heads: readonly string[], rows: readonly (readonly HtmlValue[])[]): Html {
  if (rows.length === 0) {
    return html`<p class="dim">None.</p>`
  }
  return html`<div class="scroll">
    <table>
      <thead>
        <tr>
          ${heads.map((head) => html`<th>${head}</th>`)}
        </tr>
      </thead>
      <tbody>
        ${rows.map(
          (cells) =>
            html`<tr>
              ${cells.map((cell) => html`<td>${cell}</td>`)}
            </tr>`,
        )}
      </tbody>
    </table>
  </div>`
}

function mark(status: string): Html {
  const tone = GOOD.has(status) ? 'good' : QUIET.has(status) ? 'quiet' : 'bad'
  return html`<span class="${tone}">${status}</span>`
}

function botLink(playerId: string, name: string): Html {
  return html`<a href="/bots/${playerId}">${name}</a>`
}

function fold(title: string, text: string): Html {
  return html`<details>
    <summary>${title}</summary>
    <pre>${text}</pre>
  </details>`
}

function json(value: unknown): Html {
  return html`<pre>${JSON.stringify(value, null, 2)}</pre>`
}

function time(at: Date | null): string {
  return at === null ? '-' : at.toISOString().slice(0, 19).replace('T', ' ')
}
