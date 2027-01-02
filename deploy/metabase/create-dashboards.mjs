#!/usr/bin/env node
/**
 * Creates the dashboards of `dashboards.mjs` in a Metabase, in the collection "Beltwork", and their
 * charts in its sub-collection "Charts" (docs/deployment.md, "Statistics").
 *
 *   METABASE_URL=https://metabase.example METABASE_API_KEY=mb_... node deploy/metabase/create-dashboards.mjs
 *
 * The API key belongs to the group of the administrators. The first run also needs
 * ANALYTICS_DB_PASSWORD, to add the database. Another run brings the cards and dashboards of the same
 * name back to what the file says. It changes nothing outside its collection and its database.
 */
import { dashboards } from './dashboards.mjs'

const NAME = 'Beltwork'
const CHARTS_NAME = 'Charts'
const DB_USER = 'beltwork_analytics'

const {
  METABASE_URL: url,
  METABASE_API_KEY: apiKey,
  ANALYTICS_DB_PASSWORD: password,
  ANALYTICS_DB_HOST: host = '172.20.0.1',
  ANALYTICS_DB_PORT: port = '8301',
  ANALYTICS_DB_NAME: dbname = 'beltwork',
} = process.env
if (!url || !apiKey) {
  throw new Error('Set METABASE_URL and METABASE_API_KEY.')
}

async function api(method, path, body) {
  const response = await fetch(new URL(`/api/${path}`, url), {
    method,
    headers: { 'x-api-key': apiKey, 'content-type': 'application/json' },
    body: body && JSON.stringify(body),
  })
  const text = await response.text()
  if (!response.ok) {
    throw new Error(`${method} ${path}: ${response.status} ${text.slice(0, 500)}`)
  }
  return text === '' ? null : JSON.parse(text)
}

const choice = (id, name, slug, values, extra = {}) => ({
  id,
  name,
  slug,
  type: 'category',
  sectionId: 'string',
  isMultiSelect: false,
  values_query_type: 'list',
  values_source_type: 'static-list',
  values_source_config: { values },
  ...extra,
})

/** The filters of a dashboard. Each sets the variable of the SQL that `slug` names. */
const FILTERS = [
  choice('be17a001', 'Compare by', 'split', ['Nothing', 'Platform', 'Status'], {
    default: ['Nothing'],
    required: true,
  }),
  choice('be17a002', 'Platform', 'platform', [
    ['web_desktop', 'Computer'],
    ['web_phone', 'Phone browser'],
    ['android', 'Android app'],
    ['ios', 'iOS app'],
  ]),
  choice('be17a003', 'Status', 'status', [
    ['guest', 'Guest'],
    ['registered', 'Registered'],
    ['paid_once', 'Paid once'],
    ['subscribed', 'Subscribed'],
  ]),
  { id: 'be17a004', name: 'Since', slug: 'since', type: 'date/single', sectionId: 'date' },
]

const isUsed = (sql, slug) => sql.includes(`{{${slug}}}`)

function filtersOf(cards, { sinceFirstDay, withoutStatus }) {
  return FILTERS.filter(({ slug }) => cards.some(({ sql }) => isUsed(sql, slug))).map((filter) => {
    if (filter.slug === 'since' && sinceFirstDay) {
      return { ...filter, name: 'First day since' }
    }
    if (filter.slug === 'split' && withoutStatus) {
      return { ...filter, values_source_config: { values: ['Nothing', 'Platform'] } }
    }
    return filter
  })
}

/** The variables of a card. The ids stay the same, so a new run changes nothing. */
function templateTags(sql) {
  return Object.fromEntries(
    FILTERS.filter(({ slug }) => isUsed(sql, slug)).map(({ id, name, slug }) => [
      slug,
      {
        id: `${id}-0000-4000-8000-000000000000`,
        name: slug,
        'display-name': name,
        type: slug === 'since' ? 'date' : 'text',
        ...(slug === 'split' && { default: 'Nothing', required: true }),
      },
    ]),
  )
}

async function findOrAddDatabase() {
  const { data } = await api('GET', 'database')
  const existing = data.find(({ name }) => name === NAME)
  if (existing && existing.details?.user !== DB_USER) {
    throw new Error(
      `The database "${NAME}" of Metabase is another one: its user is not ${DB_USER}.`,
    )
  }
  if (existing) {
    return existing.id
  }
  if (!password) {
    throw new Error(`Metabase has no database "${NAME}" yet: set ANALYTICS_DB_PASSWORD to add it.`)
  }
  const added = await api('POST', 'database', {
    name: NAME,
    engine: 'postgres',
    details: {
      host,
      port: Number(port),
      dbname,
      user: DB_USER,
      password,
      ssl: false,
      'schema-filters-type': 'inclusion',
      'schema-filters-patterns': 'analytics',
    },
  })
  return added.id
}

/** At the top level: a person may have a collection of the same name elsewhere. */
async function findOrAddCollection() {
  const collections = await api('GET', 'collection')
  const existing = collections.find(
    (collection) =>
      collection.name === NAME &&
      collection.location === '/' &&
      collection.personal_owner_id == null &&
      !collection.archived,
  )
  return (existing ?? (await api('POST', 'collection', { name: NAME }))).id
}

/** Keeps the single charts out of the list of dashboards. It gets the permissions of its parent. */
async function findOrAddChartsCollection(parentId) {
  const { data } = await api('GET', `collection/${parentId}/items?models=collection&limit=1000`)
  const existing = data.find(({ name }) => name === CHARTS_NAME)
  return (existing ?? (await api('POST', 'collection', { name: CHARTS_NAME, parent_id: parentId })))
    .id
}

async function main() {
  const databaseId = await findOrAddDatabase()
  const collectionId = await findOrAddCollection()
  const chartsCollectionId = await findOrAddChartsCollection(collectionId)
  const itemsOf = async (id) =>
    (await api('GET', `collection/${id}/items?models=card&models=dashboard&limit=1000`)).data
  const items = [...(await itemsOf(chartsCollectionId)), ...(await itemsOf(collectionId))]
  const save = async (model, name, fields) => {
    const existing = items.find((item) => item.model === model && item.name === name)
    const body = {
      ...fields,
      collection_id: model === 'card' ? chartsCollectionId : collectionId,
    }
    return existing
      ? api('PUT', `${model}/${existing.id}`, body)
      : api('POST', model, { ...body, name })
  }

  for (const { name, description, cards, ...options } of dashboards) {
    const parameters = filtersOf(cards, options)
    const dashcards = []
    let row = 0
    let column = 0
    let rowHeight = 0
    for (const card of cards) {
      const saved = await save('card', card.name, {
        description: card.description ?? null,
        display: card.display,
        visualization_settings: card.settings ?? {},
        dataset_query: {
          type: 'native',
          database: databaseId,
          native: { query: card.sql, 'template-tags': templateTags(card.sql) },
        },
      })
      if (column + card.width > 24) {
        row += rowHeight
        column = 0
        rowHeight = 0
      }
      dashcards.push({
        id: -1 - dashcards.length,
        card_id: saved.id,
        row,
        col: column,
        size_x: card.width,
        size_y: card.height,
        visualization_settings: {},
        parameter_mappings: parameters
          .filter(({ slug }) => isUsed(card.sql, slug))
          .map(({ id, slug }) => ({
            parameter_id: id,
            card_id: saved.id,
            target: ['variable', ['template-tag', slug]],
          })),
      })
      column += card.width
      rowHeight = Math.max(rowHeight, card.height)
    }
    const dashboard = await save('dashboard', name, { description })
    await api('PUT', `dashboard/${dashboard.id}`, { parameters, dashcards })
    console.log(`${name}: ${new URL(`/dashboard/${dashboard.id}`, url)}`)
  }
}

await main()
