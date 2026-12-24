import { ledgerEntryTag } from '@beltwork/domain'
import type { MoneySupplyReport } from '../application/ports/ledger.js'
import { MetricsRegistry, type CollectorErrorListener } from './metrics-registry.js'

/** For HTTP requests, event handlers and station settles. */
const DURATION_BUCKETS_SECONDS = [0.005, 0.01, 0.025, 0.05, 0.1, 0.25, 0.5, 1, 2.5, 5, 10]

/** From 100 ms to one hour. */
const LAG_BUCKETS_SECONDS = [0.1, 0.5, 1, 2.5, 5, 10, 30, 60, 300, 900, 3600]

type PoolStats = {
  readonly totalCount: number
  readonly idleCount: number
  readonly waitingCount: number
}

type AppMetricsOptions = {
  /** Without a pool, there is no pool gauge. */
  pool?: PoolStats
  onCollectorError?: CollectorErrorListener
}

/**
 * The metrics of one process. The metrics of the shared world are added by the API only
 * (`addDomainEventBacklogCollector`, `addLedgerCollector`), so they are reported once whatever the
 * number of workers. `docs/architecture.md`, section 4.14, lists every metric.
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

export type AppMetrics = ReturnType<typeof createAppMetrics>

export type DomainEventBacklog = {
  /** Pending events whose next attempt is at or before the instant. */
  dueCount: number
  /** `0` when there is none. */
  oldestDueAgeSeconds: number
  /** Their last allowed attempt failed. */
  failedCount: number
}

/**
 * Read from the database on every scrape. Only the API adds them: a worker would report the same
 * values again.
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
 * Read from the database on every scrape (ADR-0008, section 7). The money supply equals the faucet
 * totals minus the sink totals. Only the API adds them.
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
