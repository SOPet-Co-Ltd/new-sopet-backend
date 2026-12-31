import type { RedisService } from '../../modules/redis/redis.service';
import { RedisThrottlerStorage } from './redis-throttler.storage';

interface MockRedis {
  isAvailable: jest.Mock<boolean, []>;
  get: jest.Mock<Promise<string | null>, [string]>;
  set: jest.Mock<Promise<void>, [string, string, number?]>;
  incr: jest.Mock<Promise<number>, [string, number?]>;
  ttl: jest.Mock<Promise<number>, [string]>;
  del: jest.Mock<Promise<void>, [string]>;
}

function createMockRedis(overrides: Partial<MockRedis> = {}): MockRedis {
  return {
    isAvailable: jest.fn(() => true),
    get: jest.fn().mockResolvedValue(null),
    set: jest.fn().mockResolvedValue(undefined),
    incr: jest.fn().mockResolvedValue(1),
    ttl: jest.fn().mockResolvedValue(55),
    del: jest.fn().mockResolvedValue(undefined),
    ...overrides,
  };
}

describe('RedisThrottlerStorage', () => {
  it('increments counters in Redis when available', async () => {
    const redis = createMockRedis({
      incr: jest.fn().mockResolvedValue(3),
      ttl: jest.fn().mockResolvedValue(42),
    });
    const storage = new RedisThrottlerStorage(redis as unknown as RedisService);

    const record = await storage.increment('ip:203.0.113.10', 60_000, 120, 0, 'default');

    expect(redis.incr).toHaveBeenCalledWith('throttle:default:ip:203.0.113.10', 60);
    expect(record).toEqual({
      totalHits: 3,
      timeToExpire: 42,
      isBlocked: false,
      timeToBlockExpire: 0,
    });
  });

  it('sets a Redis block key when hits exceed limit and blockDuration > 0', async () => {
    const redis = createMockRedis({
      incr: jest.fn().mockResolvedValue(11),
      ttl: jest.fn().mockResolvedValue(30),
    });
    const storage = new RedisThrottlerStorage(redis as unknown as RedisService);

    const record = await storage.increment('ip:203.0.113.10', 60_000, 10, 15_000, 'default');

    expect(redis.set).toHaveBeenCalledWith('throttle:default:ip:203.0.113.10:block', '1', 15);
    expect(record.isBlocked).toBe(true);
    expect(record.timeToBlockExpire).toBe(15);
  });

  it('falls back to bounded in-memory storage when Redis is unavailable', async () => {
    const redis = createMockRedis({
      isAvailable: jest.fn(() => false),
    });
    const storage = new RedisThrottlerStorage(redis as unknown as RedisService);

    const first = await storage.increment('ip:198.51.100.1', 60_000, 2, 0, 'default');
    const second = await storage.increment('ip:198.51.100.1', 60_000, 2, 0, 'default');

    expect(first.totalHits).toBe(1);
    expect(second.totalHits).toBe(2);
    expect(redis.incr).not.toHaveBeenCalled();
  });

  it('falls back to in-memory storage when Redis throws', async () => {
    const redis = createMockRedis({
      incr: jest.fn().mockRejectedValue(new Error('ECONNRESET')),
    });
    const storage = new RedisThrottlerStorage(redis as unknown as RedisService);

    const record = await storage.increment('ip:198.51.100.2', 60_000, 5, 0, 'default');
    expect(record.totalHits).toBe(1);
  });

  it('evicts oldest entries to stay within maxMemoryEntries cap', async () => {
    const redis = createMockRedis({
      isAvailable: jest.fn(() => false),
    });
    const storage = new RedisThrottlerStorage(redis as unknown as RedisService, 3);

    await storage.increment('ip:1', 60_000, 10, 0, 'default');
    await storage.increment('ip:2', 60_000, 10, 0, 'default');
    await storage.increment('ip:3', 60_000, 10, 0, 'default');
    await storage.increment('ip:4', 60_000, 10, 0, 'default');

    expect(storage.getMemoryBucketCount()).toBe(3);

    // ip:1 was evicted, so incrementing it starts at 1 again.
    const record = await storage.increment('ip:1', 60_000, 10, 0, 'default');
    expect(record.totalHits).toBe(1);
    expect(storage.getMemoryBucketCount()).toBe(3);
  });
});
