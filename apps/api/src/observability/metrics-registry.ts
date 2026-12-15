/**
 * A small metrics registry that renders the Prometheus text exposition format (version 0.0.4),
 * which Prometheus, the OpenTelemetry collector, Grafana Agent and most other scrapers read.
 *
 * It has the three metric types the API needs (counter, gauge, histogram) and no dependency. A
 * metric declares its label names once; every update passes exactly those labels, so a typo
 * fails at once instead of creating a new series. Label values should come from a small set
 * (a route template, an event type, a result), never from user input or ids, so the number of
 * series stays bounded.
 */

/** Values of the labels of one series, by label name. */
export type LabelValues<Label extends string> = Readonly<Record<Label, string>>

/** Content type of the text exposition format, for the `Content-Type` of a scrape answer. */
export const PROMETHEUS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8'

const METRIC_NAME_PATTERN = /^[a-zA-Z_:][a-zA-Z0-9_:]*$/
const LABEL_NAME_PATTERN = /^[a-zA-Z_][a-zA-Z0-9_]*$/

/**
 * Formats a sample value: `+Inf`, `-Inf` and `NaN` are spelled the way the format expects.
 *
 * @param value Sample value.
 * @returns The value as text.
 */
export function formatSampleValue(value: number): string {
  if (value === Number.POSITIVE_INFINITY) {
    return '+Inf'
  }
  if (value === Number.NEGATIVE_INFINITY) {
    return '-Inf'
  }
  return String(value)
}

function escapeLabelValue(value: string): string {
  return value.replaceAll('\\', '\\\\').replaceAll('"', '\\"').replaceAll('\n', '\\n')
}

function escapeHelp(help: string): string {
  return help.replaceAll('\\', '\\\\').replaceAll('\n', '\\n')
}

/**
 * Renders a label set as `{a="1",b="2"}`, or an empty string when there is no label.
 *
 * @param entries Label names and values, in the order to print them.
 * @returns The label set as text.
 */
function formatLabels(entries: ReadonlyArray<readonly [string, string]>): string {
  if (entries.length === 0) {
    return ''
  }
  return `{${entries.map(([name, value]) => `${name}="${escapeLabelValue(value)}"`).join(',')}}`
}

/** Type of a metric, as written on its `# TYPE` line. */
type MetricType = 'counter' | 'gauge' | 'histogram'

/** The series of one metric, keyed by the serialized label values. */
abstract class Metric<Label extends string, Series> {
  private readonly series = new Map<string, { labels: string[]; value: Series }>()

  constructor(
    readonly name: string,
    readonly help: string,
    readonly labelNames: readonly Label[],
    private readonly type: MetricType,
  ) {
    if (!METRIC_NAME_PATTERN.test(name)) {
      throw new Error(`invalid metric name ${JSON.stringify(name)}`)
    }
    for (const label of labelNames) {
      if (!LABEL_NAME_PATTERN.test(label) || label.startsWith('__')) {
        throw new Error(`invalid label name ${JSON.stringify(label)} on ${name}`)
      }
    }
    if (new Set(labelNames).size !== labelNames.length) {
      throw new Error(`duplicate label name on ${name}`)
    }
  }

  /** The value of a new series. */
  protected abstract initialValue(): Series

  /** The sample lines of one series. */
  protected abstract renderSeries(labels: Array<[string, string]>, value: Series): string[]

  /**
   * Checks a label set and gives its key in the series map.
   *
   * @throws Error when the labels are not exactly the metric's label names.
   */
  private keyOf(labels: LabelValues<Label>): { key: string; values: string[] } {
    const given = Object.keys(labels)
    if (
      given.length !== this.labelNames.length ||
      !this.labelNames.every((name) => Object.hasOwn(labels, name))
    ) {
      throw new Error(
        `${this.name} takes the labels [${this.labelNames.join(', ')}], got [${given.join(', ')}]`,
      )
    }
    const values = this.labelNames.map((name) => labels[name])
    return { key: JSON.stringify(values), values }
  }

  /** Finds the series of a label set, creating it on first use. */
  protected seriesOf(labels: LabelValues<Label>): Series {
    const { key, values } = this.keyOf(labels)
    let entry = this.series.get(key)
    if (!entry) {
      entry = { labels: values, value: this.initialValue() }
      this.series.set(key, entry)
    }
    return entry.value
  }

  /** Finds the series of a label set without creating it. */
  protected peekSeries(labels: LabelValues<Label>): Series | undefined {
    return this.series.get(this.keyOf(labels).key)?.value
  }

  /** Removes every series. */
  reset(): void {
    this.series.clear()
  }

  /**
   * Renders the metric: its `# HELP` and `# TYPE` lines, then one block per series. A metric
   * without labels that was never updated renders its initial value, so the series exists from
   * the first scrape.
   */
  render(): string {
    if (this.labelNames.length === 0 && this.series.size === 0) {
      this.seriesOf({} as LabelValues<Label>)
    }

    const lines = [
      `# HELP ${this.name} ${escapeHelp(this.help)}`,
      `# TYPE ${this.name} ${this.type}`,
    ]
    for (const { labels, value } of this.series.values()) {
      const entries = this.labelNames.map((name, index): [string, string] => [
        name,
        labels[index] ?? '',
      ])
      lines.push(...this.renderSeries(entries, value))
    }
    return lines.join('\n')
  }
}

/** A value that only goes up, such as a number of requests. */
export class Counter<Label extends string = never> extends Metric<Label, { value: number }> {
  constructor(name: string, help: string, labelNames: readonly Label[] = []) {
    super(name, help, labelNames, 'counter')
  }

  protected initialValue() {
    return { value: 0 }
  }

  /**
   * Adds to the series of a label set.
   *
   * @param labels Label values.
   * @param amount What to add. Must be zero or more.
   */
  inc(labels: LabelValues<Label>, amount = 1): void {
    if (!(amount >= 0)) {
      throw new Error(`${this.name} can only grow, got ${amount}`)
    }
    this.seriesOf(labels).value += amount
  }

  /** Current value of the series of a label set, `undefined` if it has none. For tests. */
  get(labels: LabelValues<Label>): number | undefined {
    return this.peekSeries(labels)?.value
  }

  protected renderSeries(labels: Array<[string, string]>, series: { value: number }) {
    return [`${this.name}${formatLabels(labels)} ${formatSampleValue(series.value)}`]
  }
}

/** A value that goes up and down, such as a queue length, set when it is read. */
export class Gauge<Label extends string = never> extends Metric<Label, { value: number }> {
  constructor(name: string, help: string, labelNames: readonly Label[] = []) {
    super(name, help, labelNames, 'gauge')
  }

  protected initialValue() {
    return { value: 0 }
  }

  /**
   * Sets the series of a label set.
   *
   * @param labels Label values.
   * @param value New value.
   */
  set(labels: LabelValues<Label>, value: number): void {
    this.seriesOf(labels).value = value
  }

  /** Current value of the series of a label set, `undefined` if it has none. For tests. */
  get(labels: LabelValues<Label>): number | undefined {
    return this.peekSeries(labels)?.value
  }

  protected renderSeries(labels: Array<[string, string]>, series: { value: number }) {
    return [`${this.name}${formatLabels(labels)} ${formatSampleValue(series.value)}`]
  }
}

type HistogramSeries = { bucketCounts: number[]; sum: number; count: number }

/**
 * Observations sorted into buckets, such as durations. It renders, per series, the cumulative
 * count of each bucket (`_bucket{le="..."}`, `+Inf` last), the sum and the count.
 */
export class Histogram<Label extends string = never> extends Metric<Label, HistogramSeries> {
  private readonly buckets: readonly number[]

  /**
   * @param buckets Upper bounds of the buckets, in increasing order. `+Inf` is added.
   */
  constructor(
    name: string,
    help: string,
    labelNames: readonly Label[],
    buckets: readonly number[],
  ) {
    super(name, help, labelNames, 'histogram')
    if (labelNames.some((label) => label === 'le')) {
      throw new Error(`${name}: a histogram may not have a label named le`)
    }
    if (
      buckets.length === 0 ||
      buckets.some((bound, index) => index > 0 && bound <= (buckets[index - 1] ?? 0))
    ) {
      throw new Error(`${name}: buckets must be a non-empty increasing list`)
    }
    this.buckets = buckets
  }

  protected initialValue(): HistogramSeries {
    return { bucketCounts: this.buckets.map(() => 0), sum: 0, count: 0 }
  }

  /**
   * Records one observation in the series of a label set.
   *
   * @param labels Label values.
   * @param value Observed value, such as a duration in seconds.
   */
  observe(labels: LabelValues<Label>, value: number): void {
    const series = this.seriesOf(labels)
    const index = this.buckets.findIndex((bound) => value <= bound)
    if (index >= 0) {
      series.bucketCounts[index] = (series.bucketCounts[index] ?? 0) + 1
    }
    series.sum += value
    series.count += 1
  }

  /** Number of observations of the series of a label set, `0` if it has none. For tests. */
  count(labels: LabelValues<Label>): number {
    return this.peekSeries(labels)?.count ?? 0
  }

  protected renderSeries(labels: Array<[string, string]>, series: HistogramSeries) {
    const lines: string[] = []
    let cumulative = 0
    this.buckets.forEach((bound, index) => {
      cumulative += series.bucketCounts[index] ?? 0
      lines.push(
        `${this.name}_bucket${formatLabels([...labels, ['le', formatSampleValue(bound)]])} ${cumulative}`,
      )
    })
    lines.push(`${this.name}_bucket${formatLabels([...labels, ['le', '+Inf']])} ${series.count}`)
    lines.push(`${this.name}_sum${formatLabels(labels)} ${formatSampleValue(series.sum)}`)
    lines.push(`${this.name}_count${formatLabels(labels)} ${series.count}`)
    return lines
  }
}

/**
 * Reads values at scrape time, such as a count from the database, and sets its gauges with
 * them. When `collect` throws, the registry removes every series of `gauges`, so a value that
 * could not be read is absent rather than stale.
 */
export type MetricsCollector = {
  /** Name of the collector, the `collector` label of the failure counter. */
  name: string
  /** The gauges that `collect` sets. */
  gauges: ReadonlyArray<Gauge<string>>
  collect: () => void | Promise<void>
}

/** Called with the error of a collector that failed, so the process can log it. */
export type CollectorErrorListener = (collector: string, error: unknown) => void

/** A set of metrics rendered together, in the order they were created. */
export class MetricsRegistry {
  private readonly metrics = new Map<string, Metric<string, unknown>>()
  private readonly collectors: MetricsCollector[] = []
  private readonly collectorFailures: Counter<'collector'>

  constructor(private readonly onCollectorError: CollectorErrorListener = () => {}) {
    this.collectorFailures = this.counter(
      'beltwork_metrics_collector_failures_total',
      'Scrapes in which a collector could not read its values. Its gauges are absent from those scrapes.',
      ['collector'],
    )
  }

  private add<M extends Metric<string, unknown>>(metric: M): M {
    if (this.metrics.has(metric.name)) {
      throw new Error(`metric ${metric.name} is already registered`)
    }
    this.metrics.set(metric.name, metric)
    return metric
  }

  counter<Label extends string = never>(
    name: string,
    help: string,
    labelNames: readonly Label[] = [],
  ) {
    return this.add(new Counter<Label>(name, help, labelNames))
  }

  gauge<Label extends string = never>(
    name: string,
    help: string,
    labelNames: readonly Label[] = [],
  ) {
    return this.add(new Gauge<Label>(name, help, labelNames))
  }

  histogram<Label extends string = never>(
    name: string,
    help: string,
    labelNames: readonly Label[],
    buckets: readonly number[],
  ) {
    return this.add(new Histogram<Label>(name, help, labelNames, buckets))
  }

  /** Adds a collector, run before every render. */
  addCollector(collector: MetricsCollector): void {
    this.collectors.push(collector)
  }

  /**
   * Runs the collectors, then renders every metric. A collector that throws does not fail the
   * scrape: its gauges are left out, `beltwork_metrics_collector_failures_total` grows and the
   * error goes to the listener given to the constructor.
   *
   * @returns The exposition text, ending with a line feed.
   */
  async render(): Promise<string> {
    await Promise.all(
      this.collectors.map(async (collector) => {
        try {
          await collector.collect()
        } catch (error) {
          for (const gauge of collector.gauges) {
            gauge.reset()
          }
          this.collectorFailures.inc({ collector: collector.name })
          this.onCollectorError(collector.name, error)
        }
      }),
    )

    return `${[...this.metrics.values()].map((metric) => metric.render()).join('\n')}\n`
  }
}
