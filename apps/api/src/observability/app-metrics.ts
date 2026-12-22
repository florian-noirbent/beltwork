import { ledgerEntryTag } from '@beltwork/domain'
import type { MoneySupplyReport } from '../application/ports/ledger.js'
import { MetricsRegistry, type CollectorErrorListener } from './metrics-registry.js'

/**
 * Upper bounds, in seconds, of the duration histograms (HTTP requests, event handlers, station
 * settles).
 */
export const DURATION_BUCKETS_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]

/** Upper bounds, in seconds, of the event start lag histogram: from 100 ms to one hour. */
export const LAG_BUCKETS_SECONDS = [0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 300, 900, 3600]

/** The connection counts of a `pg` pool that the pool gauge reads. */
export type PoolStats = {
  readonly totalCount: number
  readonly idleCount: number
  readonly waitingCount: number
}

export type AppMetricsOptions = {
  /** Pool whose connections `beltwork_db_pool_connections` counts. Left out, no pool gauge. */
  pool?: PoolStats
  /** Called when a collector fails, to log it. */
  onCollectorError?: CollectorErrorListener
}

/**
 * Creates the metrics of one process (the API or a worker) and their registry. Every metric
 * here is about this process: a counter counts what this process did since it started, and two
 * processes report separate series that the scraper tells apart by their target. The world
 * metrics, read from the database, are added by `addDomainEventBacklogCollector` and
 * `addLedgerCollector` in the API only, so they are reported once whatever the number of workers.
 *
 * `docs/architecture.md`, section 4.14, lists every metric.
 *
 * @param options Pool to count connections of, and the collector error listener.
 * @returns The metrics, and the registry that renders them.
 */
export function createAppMetrics(options: AppMetricsOptions = {}) {
  const registry = new MetricsRegistry(options.onCollectorError)

  const metrics = {
    registry,
    httpRequests: registry.counter(
      'beltwork_http_requests_total',
      'HTTP requests answered, by method, route template (unmatched for an unknown route) and status code.',
      ['method', 'route', 'status_code'],
    ),
    httpRequestDuration: registry.histogram(
      'beltwork_http_request_duration_seconds',
      'Time to answer an HTTP request, by method and route template.',
      ['method', 'route'],
      DURATION_BUCKETS_SECONDS,
    ),
    domainEventRuns: registry.counter(
      'beltwork_domain_event_runs_total',
      'Calls of the event processor in this process, by event type and result: processed, not_due, superseded, retry_scheduled or failed (parked).',
      ['event_type', 'result'],
    ),
    domainEventDuration: registry.histogram(
      'beltwork_domain_event_duration_seconds',
      'Time from the claim of an event to its outcome, handler and failure record included, by event type and result.',
      ['event_type', 'result'],
      DURATION_BUCKETS_SECONDS,
    ),
    domainEventStartLag: registry.histogram(
      'beltwork_domain_event_start_lag_seconds',
      'Delay between the time an event attempt fell due and the time this process claimed it, by event type.',
      ['event_type'],
      LAG_BUCKETS_SECONDS,
    ),
    stationSettleDuration: registry.histogram(
      'beltwork_station_settle_duration_seconds',
      'Time to settle a station, from the request of the station lock to the end of the save, by trigger (read, command or event) and result (settled, rejected, missing or failed).',
      ['trigger', 'result'],
      DURATION_BUCKETS_SECONDS,
    ),
    tradeTripsCommitted: registry.counter(
      'beltwork_trade_trips_committed_total',
      'Trade trips committed by this process, by hub.',
      ['hub_id'],
    ),
    tradeUnits: registry.counter(
      'beltwork_trade_units_total',
      'Units traded in the trips committed by this process, by hub and side (sale or purchase, seen from the player).',
      ['hub_id', 'side'],
    ),
    chatChecks: registry.counter(
      'beltwork_chat_checks_total',
      'Chat messages checked by Jev before they are posted, by verdict: allowed, refused or unavailable (the check failed and the message was not posted).',
      ['verdict'],
    ),
    dbPoolClientErrors: registry.counter(
      'beltwork_db_pool_client_errors_total',
      'Errors of database connections outside a query, such as a PostgreSQL restart. The pool drops the connection and opens a new one when it needs one.',
    ),
    dbPoolConnections: registry.gauge(
      'beltwork_db_pool_connections',
      'Connections of the database pool: total open, idle, and waiting (queries queued for a connection).',
      ['state'],
    ),
    residentMemory: registry.gauge(
      'process_resident_memory_bytes',
      'Resident memory size of the process, in bytes.',
    ),
    heapUsed: registry.gauge('nodejs_heap_used_bytes', 'V8 heap in use, in bytes.'),
    uptime: registry.gauge('process_uptime_seconds', 'Seconds since the process started.'),
  }

  registry.addCollector({
    name: 'process',
    gauges: [metrics.residentMemory, metrics.heapUsed, metrics.uptime],
    collect: () => {
      const memory = process.memoryUsage()
      metrics.residentMemory.set({}, memory.rss)
      metrics.heapUsed.set({}, memory.heapUsed)
      metrics.uptime.set({}, process.uptime())
    },
  })

  const { pool } = options
  if (pool) {
    registry.addCollector({
      name: 'db_pool',
      gauges: [metrics.dbPoolConnections],
      collect: () => {
        metrics.dbPoolConnections.set({ state: 'total' }, pool.totalCount)
        metrics.dbPoolConnections.set({ state: 'idle' }, pool.idleCount)
        metrics.dbPoolConnections.set({ state: 'waiting' }, pool.waitingCount)
      },
    })
  }

  return metrics
}

/** The metrics of one process (`createAppMetrics`). */
export type AppMetrics = ReturnType<typeof createAppMetrics>

/** The domain event backlog, as read from `domain_events` at one instant. */
export type DomainEventBacklog = {
  /** Pending events whose next attempt is at or before the instant. */
  dueCount: number
  /** Seconds since the oldest of those fell due, or `0` when there is none. */
  oldestDueAgeSeconds: number
  /** Parked events: their last allowed attempt failed. */
  failedCount: number
}

/**
 * Adds the gauges of the domain event backlog, read from the database on every scrape. Only the
 * API adds them: the table is shared, so a worker would report the same values again.
 *
 * @param metrics Metrics of the process.
 * @param readBacklog Reads the backlog (`readDomainEventBacklog`).
 */
export function addDomainEventBacklogCollector(
  metrics: AppMetrics,
  readBacklog: () => Promise<DomainEventBacklog>,
): void {
  const due = metrics.registry.gauge(
    'beltwork_domain_events_due',
    'Pending domain events whose next attempt time has passed. It stays near 0 while an agent runs.',
  )
  const oldestDueAge = metrics.registry.gauge(
    'beltwork_domain_events_oldest_due_age_seconds',
    'Event lag: seconds since the oldest pending event fell due, 0 when none is due. It grows when no agent runs or the agents fall behind.',
  )
  const failed = metrics.registry.gauge(
    'beltwork_domain_events_failed',
    'Parked domain events (failed_at set): their handler failed on every allowed attempt. Each one needs a look.',
  )

  metrics.registry.addCollector({
    name: 'domain_event_backlog',
    gauges: [due, oldestDueAge, failed],
    collect: async () => {
      const backlog = await readBacklog()
      due.set({}, backlog.dueCount)
      oldestDueAge.set({}, backlog.oldestDueAgeSeconds)
      failed.set({}, backlog.failedCount)
    },
  })
}

/**
 * Adds the gauges of the ledger (ADR-0008, section 7), read from the database on every scrape: the
 * money supply, and the credits each entry kind has moved since the first entry, labelled with the
 * kind and its tag. A faucet total raises the money supply, a sink total lowers it, and a transfer
 * total leaves it as it is, so the money supply equals the faucet totals minus the sink totals.
 * Only the API adds them, like the event backlog.
 *
 * @param metrics Metrics of the process.
 * @param readReport Reads the report from the first entry to now (`readMoneySupplyReport`).
 */
export function addLedgerCollector(
  metrics: AppMetrics,
  readReport: () => Promise<MoneySupplyReport>,
): void {
  const moneySupply = metrics.registry.gauge(
    'beltwork_money_supply_credits',
    'Money supply: the credits in every wallet and transit account, read from the ledger entries.',
  )
  const entryKindCredits = metrics.registry.gauge(
    'beltwork_ledger_entry_kind_credits',
    'Credits moved by each ledger entry kind since the first entry, by kind and tag (faucet, sink or transfer). The money supply equals the faucets minus the sinks.',
    ['kind', 'tag'],
  )

  metrics.registry.addCollector({
    name: 'ledger',
    gauges: [moneySupply, entryKindCredits],
    collect: async () => {
      const report = await readReport()
      moneySupply.set({}, report.closingMoneySupply)
      for (const { kind, credits } of report.totals) {
        entryKindCredits.set({ kind, tag: ledgerEntryTag(kind) }, credits)
      }
    },
  })
}
