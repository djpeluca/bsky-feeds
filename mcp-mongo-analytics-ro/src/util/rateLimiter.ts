import { RateLimitError } from './errors.js'

export interface RateLimitConfig {
  tokens: number
  refillIntervalMs: number
  refillAmount: number
}

interface BucketState {
  tokens: number
  lastRefill: number
}

export class TokenBucketRateLimiter {
  private buckets = new Map<string, BucketState>()

  constructor(private readonly config: RateLimitConfig) {}

  tryConsume(identifier: string, cost = 1): void {
    const now = Date.now()
    const bucket = this.getBucket(identifier)
    if (now - bucket.lastRefill >= this.config.refillIntervalMs) {
      const refills = Math.floor((now - bucket.lastRefill) / this.config.refillIntervalMs)
      bucket.tokens = Math.min(
        this.config.tokens,
        bucket.tokens + refills * this.config.refillAmount,
      )
      bucket.lastRefill += refills * this.config.refillIntervalMs
    }
    if (bucket.tokens < cost) {
      throw new RateLimitError(`Rate limit exceeded for ${identifier}`)
    }
    bucket.tokens -= cost
  }

  private getBucket(identifier: string): BucketState {
    const existing = this.buckets.get(identifier)
    if (existing) return existing
    const bucket: BucketState = {
      tokens: this.config.tokens,
      lastRefill: Date.now(),
    }
    this.buckets.set(identifier, bucket)
    return bucket
  }
}
