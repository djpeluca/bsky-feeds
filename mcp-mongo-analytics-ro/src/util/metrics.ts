export interface CounterSnapshot {
  name: string
  value: number
}

export interface HistogramSnapshot {
  name: string
  count: number
  sum: number
  min: number
  max: number
}

export interface MetricsSnapshot {
  counters: CounterSnapshot[]
  histograms: HistogramSnapshot[]
}

class Counter {
  value = 0

  increment(by = 1): void {
    this.value += by
  }
}

class Histogram {
  count = 0
  sum = 0
  min = Number.POSITIVE_INFINITY
  max = Number.NEGATIVE_INFINITY

  record(value: number): void {
    this.count += 1
    this.sum += value
    if (value < this.min) this.min = value
    if (value > this.max) this.max = value
  }
}

export class MetricsRegistry {
  private counters = new Map<string, Counter>()
  private histograms = new Map<string, Histogram>()

  incrementCounter(name: string, by = 1): void {
    const counter = this.counters.get(name) ?? new Counter()
    counter.increment(by)
    this.counters.set(name, counter)
  }

  recordHistogram(name: string, value: number): void {
    const histogram = this.histograms.get(name) ?? new Histogram()
    histogram.record(value)
    this.histograms.set(name, histogram)
  }

  snapshot(): MetricsSnapshot {
    return {
      counters: Array.from(this.counters.entries()).map(([name, counter]) => ({
        name,
        value: counter.value,
      })),
      histograms: Array.from(this.histograms.entries()).map(([name, histogram]) => ({
        name,
        count: histogram.count,
        sum: histogram.sum,
        min: histogram.count === 0 ? 0 : histogram.min,
        max: histogram.count === 0 ? 0 : histogram.max,
      })),
    }
  }
}

export const metricsRegistry = new MetricsRegistry()
