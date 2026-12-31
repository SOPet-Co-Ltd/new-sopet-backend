import { Logger } from '@nestjs/common';
import type { ThrottlerStorage } from '@nestjs/throttler';
import type { ThrottlerStorageRecord } from '@nestjs/throttler/dist/throttler-storage-record.interface';
import type { RedisService } from '../../modules/redis/redis.service';

const DEFAULT_MAX_MEMORY_ENTRIES = 10_000;

type MemoryBucket = {
  totalHits: number;
  expiresAt: number;
  blockedUntil: number;
};

/**
 * Redis-backed NestJS ThrottlerStorage with a bounded in-memory fallback.
 * Prevents unbounded heap growth when Redis is unavailable or under high
 * cardinality key traffic.
 */
export class RedisThrottlerStorage implements ThrottlerStorage {
  private readonly logger = new Logger(RedisThrottlerStorage.name);
  private readonly memoryBuckets = new Map<string, MemoryBucket>();

  constructor(
    private readonly redisService: RedisService,
    private readonly maxMemoryEntries: number = DEFAULT_MAX_MEMORY_ENTRIES,
  ) {}

  async increment(
    key: string,
    ttl: number,
    limit: number,
    blockDuration: number,
    throttlerName: string,
  ): Promise<ThrottlerStorageRecord> {
    const scopedKey = `throttle:${throttlerName}:${key}`;

    if (this.redisService.isAvailable()) {
      try {
        return await this.incrementRedis(scopedKey, ttl, limit, blockDuration);
      } catch (err) {
        this.logger.warn(
          `Redis throttle increment failed; falling back to bounded memory store: ${
            err instanceof Error ? err.message : String(err)
          }`,
        );
      }
    }

    return this.incrementInMemory(scopedKey, ttl, limit, blockDuration);
  }

  getMemoryBucketCount(): number {
    return this.memoryBuckets.size;
  }

  private async incrementRedis(
    scopedKey: string,
    ttl: number,
    limit: number,
    blockDuration: number,
  ): Promise<ThrottlerStorageRecord> {
    const ttlSeconds = Math.max(1, Math.ceil(ttl / 1000));
    const blockSeconds = blockDuration > 0 ? Math.max(1, Math.ceil(blockDuration / 1000)) : 0;
    const blockKey = `${scopedKey}:block`;

    if (blockSeconds > 0) {
      const blocked = await this.redisService.get(blockKey);
      if (blocked !== null) {
        const blockTtl = await this.redisService.ttl(blockKey);
        const hitTtl = await this.redisService.ttl(scopedKey);
        return {
          totalHits: limit + 1,
          timeToExpire: hitTtl != null && hitTtl > 0 ? hitTtl : ttlSeconds,
          isBlocked: true,
          timeToBlockExpire: blockTtl != null && blockTtl > 0 ? blockTtl : blockSeconds,
        };
      }
    }

    const count = await this.redisService.incr(scopedKey, ttlSeconds);
    if (count == null) {
      return this.incrementInMemory(scopedKey, ttl, limit, blockDuration);
    }

    const remaining = await this.redisService.ttl(scopedKey);
    const timeToExpire = remaining != null && remaining > 0 ? remaining : ttlSeconds;

    let isBlocked = false;
    let timeToBlockExpire = 0;

    if (count > limit && blockSeconds > 0) {
      await this.redisService.set(blockKey, '1', blockSeconds);
      isBlocked = true;
      timeToBlockExpire = blockSeconds;
    }

    return {
      totalHits: count,
      timeToExpire,
      isBlocked,
      timeToBlockExpire,
    };
  }

  private incrementInMemory(
    scopedKey: string,
    ttl: number,
    limit: number,
    blockDuration: number,
  ): ThrottlerStorageRecord {
    const now = Date.now();
    const existing = this.memoryBuckets.get(scopedKey);

    if (existing && existing.blockedUntil > now) {
      return {
        totalHits: existing.totalHits,
        timeToExpire: Math.max(1, Math.ceil((existing.expiresAt - now) / 1000)),
        isBlocked: true,
        timeToBlockExpire: Math.max(1, Math.ceil((existing.blockedUntil - now) / 1000)),
      };
    }

    let bucket: MemoryBucket;
    if (!existing || existing.expiresAt <= now) {
      this.ensureCapacity(now);
      bucket = {
        totalHits: 1,
        expiresAt: now + Math.max(1, ttl),
        blockedUntil: 0,
      };
      this.memoryBuckets.set(scopedKey, bucket);
    } else {
      existing.totalHits += 1;
      bucket = existing;
    }

    let isBlocked = false;
    let timeToBlockExpire = 0;
    if (bucket.totalHits > limit && blockDuration > 0) {
      bucket.blockedUntil = now + blockDuration;
      isBlocked = true;
      timeToBlockExpire = Math.max(1, Math.ceil(blockDuration / 1000));
    }

    return {
      totalHits: bucket.totalHits,
      timeToExpire: Math.max(1, Math.ceil((bucket.expiresAt - now) / 1000)),
      isBlocked,
      timeToBlockExpire,
    };
  }

  private ensureCapacity(now: number): void {
    if (this.memoryBuckets.size < this.maxMemoryEntries) {
      return;
    }

    // First pass: drop expired entries.
    for (const [key, bucket] of this.memoryBuckets) {
      if (bucket.expiresAt <= now && bucket.blockedUntil <= now) {
        this.memoryBuckets.delete(key);
      }
    }

    // Second pass: evict oldest entries (Map preserves insertion order).
    while (this.memoryBuckets.size >= this.maxMemoryEntries) {
      const oldestKey = this.memoryBuckets.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.memoryBuckets.delete(oldestKey);
    }
  }
}
