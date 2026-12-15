import { describe, expect, it, vi } from 'vitest'
import {
  Counter,
  Gauge,
  Histogram,
  MetricsRegistry,
  formatSampleValue,
} from './metrics-registry.js'

describe('metrics registry', () => {
  it('renders counters, gauges and histograms in the text exposition format', async () => {
    const registry = new MetricsRegistry()
    const requests = registry.counter('app_requests_total', 'Requests.', ['route'])
    const queue = registry.gauge('app_queue_length', 'Queue length.')
    const duration = registry.histogram('app_duration_seconds', 'Duration.', ['route'], [0.1, 1])

    requests.inc({ route: '/a' })
    requests.inc({ route: '/a' }, 2)
    requests.inc({ route: '/b' })
    queue.set({}, 7)
    duration.observe({ route: '/a' }, 0.05)
    duration.observe({ route: '/a' }, 0.5)
    duration.observe({ route: '/a' }, 3)

    const text = await registry.render()

    expect(text).toContain(
      [
        '# HELP app_requests_total Requests.',
        '# TYPE app_requests_total counter',
        'app_requests_total{route="/a"} 3',
        'app_requests_total{route="/b"} 1',
        '# HELP app_queue_length Queue length.',
        '# TYPE app_queue_length gauge',
        'app_queue_length 7',
        '# HELP app_duration_seconds Duration.',
        '# TYPE app_duration_seconds histogram',
        'app_duration_seconds_bucket{route="/a",le="0.1"} 1',
        'app_duration_seconds_bucket{route="/a",le="1"} 2',
        'app_duration_seconds_bucket{route="/a",le="+Inf"} 3',
        'app_duration_seconds_sum{route="/a"} 3.55',
        'app_duration_seconds_count{route="/a"} 3',
      ].join('\n'),
    )
    expect(text.endsWith('\n')).toBe(true)
  })

  it('renders a metric without labels from the first scrape, at zero', async () => {
    const registry = new MetricsRegistry()
    registry.counter('app_errors_total', 'Errors.')

    expect(await registry.render()).toContain('app_errors_total 0\n')
  })

  it('escapes label values and help text', async () => {
    const registry = new MetricsRegistry()
    registry
      .counter('app_paths_total', 'Paths, one per\nline \\ escaped.', ['path'])
      .inc({ path: 'a"b\\c\nd' })

    const text = await registry.render()

    expect(text).toContain('# HELP app_paths_total Paths, one per\\nline \\\\ escaped.')
    expect(text).toContain('app_paths_total{path="a\\"b\\\\c\\nd"} 1')
  })

  it('formats infinite sample values the way the format expects', () => {
    expect(formatSampleValue(Number.POSITIVE_INFINITY)).toBe('+Inf')
    expect(formatSampleValue(Number.NEGATIVE_INFINITY)).toBe('-Inf')
    expect(formatSampleValue(Number.NaN)).toBe('NaN')
    expect(formatSampleValue(0.25)).toBe('0.25')
  })

  it('refuses labels that are not exactly the declared ones', () => {
    const counter = new Counter('app_total', 'Total.', ['a', 'b'])

    expect(() => counter.inc({ a: '1' } as never)).toThrow(/takes the labels \[a, b\]/)
    expect(() => counter.inc({ a: '1', b: '2', c: '3' } as never)).toThrow(/takes the labels/)
    expect(counter.get({ a: '1', b: '2' })).toBeUndefined()
  })

  it('refuses a counter decrease, invalid names and bad buckets', () => {
    const counter = new Counter('app_total', 'Total.')
    expect(() => counter.inc({}, -1)).toThrow(/can only grow/)
    expect(() => new Gauge('app-total', 'Bad name.')).toThrow(/invalid metric name/)
    expect(() => new Gauge('app_total', 'Bad label.', ['__reserved'])).toThrow(/invalid label/)
    expect(() => new Histogram('app_seconds', 'Le.', ['le'], [1])).toThrow(/le/)
    expect(() => new Histogram('app_seconds', 'Order.', [], [1, 1])).toThrow(/increasing/)
    expect(() => new Histogram('app_seconds', 'Empty.', [], [])).toThrow(/increasing/)
  })

  it('refuses two metrics with one name', () => {
    const registry = new MetricsRegistry()
    registry.counter('app_total', 'Total.')

    expect(() => registry.gauge('app_total', 'Again.')).toThrow(/already registered/)
  })

  it('runs the collectors before rendering', async () => {
    const registry = new MetricsRegistry()
    const gauge = registry.gauge('app_rows', 'Rows.')
    let rows = 1
    registry.addCollector({
      name: 'rows',
      gauges: [gauge],
      collect: () => {
        gauge.set({}, rows)
      },
    })

    expect(await registry.render()).toContain('app_rows 1\n')
    rows = 4
    expect(await registry.render()).toContain('app_rows 4\n')
  })

  it('leaves out the gauges of a failed collector, counts the failure and reports it', async () => {
    const onCollectorError = vi.fn()
    const registry = new MetricsRegistry(onCollectorError)
    const gauge = registry.gauge('app_rows', 'Rows.', ['table'])
    const failure = new Error('database down')
    let fail = false
    registry.addCollector({
      name: 'rows',
      gauges: [gauge],
      collect: () => {
        if (fail) {
          return Promise.reject(failure)
        }
        gauge.set({ table: 'events' }, 3)
        return Promise.resolve()
      },
    })

    expect(await registry.render()).toContain('app_rows{table="events"} 3')
    fail = true
    const text = await registry.render()

    expect(text).not.toContain('app_rows{')
    expect(text).toContain('beltwork_metrics_collector_failures_total{collector="rows"} 1')
    expect(onCollectorError).toHaveBeenCalledWith('rows', failure)
  })
})
