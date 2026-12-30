/**
 * Mock factory for Convex document types and database reader.
 * Provides typed defaults for tests that need Convex-like data without a real Convex runtime.
 */

type Id<T extends string> = string & { __tableName: T };

export interface MockUser {
  _id: Id<'users'>;
  _creationTime: number;
  email?: string;
  name?: string;
  isAdmin?: boolean;
  isTester?: boolean;
  testerActivatedAt?: number;
  currentSalary?: number;
  isAnonymous?: boolean;
  skippedOnboarding?: boolean;
  createdAt?: number;
}

export interface MockSubscription {
  _id: Id<'billingSubscriptions'>;
  _creationTime: number;
  userId: Id<'users'>;
  planCode: string;
  status: string;
  stripeSubscriptionId?: string;
  stripeCheckoutSessionId?: string;
  stripeCustomerId?: string;
  currentPeriodStart?: number;
  currentPeriodEnd?: number;
  expiresAt?: number;
  cancelAtPeriodEnd?: boolean;
  createdAt: number;
  updatedAt: number;
}

export interface MockUserLimits {
  _id: Id<'userLimits'>;
  _creationTime: number;
  userId: Id<'users'>;
  cvRoastLimit?: number;
  salaryLimit?: number;
  linkedinLimit?: number;
  mockInterviewLimit?: number;
  coverLetterLimit?: number;
  resumeBuilderLimit?: number;
  isBlocked: boolean;
  blockedReason?: string;
  updatedAt: number;
}

export interface MockWhitelistedEmail {
  _id: Id<'whitelistedEmails'>;
  _creationTime: number;
  email: string;
  addedAt: number;
  note?: string;
}

export interface MockFeatureRow {
  _id: string;
  _creationTime: number;
  userId: Id<'users'>;
  createdAt: number;
  [key: string]: unknown;
}

const DEFAULT_USER_ID = 'user_test_123' as Id<'users'>;
const NOW = Date.now();

export function mockUser(overrides: Partial<MockUser> = {}): MockUser {
  return {
    _id: DEFAULT_USER_ID,
    _creationTime: NOW,
    email: 'test@example.com',
    name: 'Test User',
    ...overrides,
  };
}

export function mockSubscription(overrides: Partial<MockSubscription> = {}): MockSubscription {
  return {
    _id: 'sub_test_123' as Id<'billingSubscriptions'>,
    _creationTime: NOW,
    userId: DEFAULT_USER_ID,
    planCode: 'pro_3m_150',
    status: 'active',
    createdAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

export function mockUserLimits(overrides: Partial<MockUserLimits> = {}): MockUserLimits {
  return {
    _id: 'limits_test_123' as Id<'userLimits'>,
    _creationTime: NOW,
    userId: DEFAULT_USER_ID,
    isBlocked: false,
    updatedAt: NOW,
    ...overrides,
  };
}

export function mockWhitelistedEmail(overrides: Partial<MockWhitelistedEmail> = {}): MockWhitelistedEmail {
  return {
    _id: 'wl_test_123' as Id<'whitelistedEmails'>,
    _creationTime: NOW,
    email: 'vip@example.com',
    addedAt: NOW,
    ...overrides,
  };
}

export function mockFeatureRow(overrides: Partial<MockFeatureRow> = {}): MockFeatureRow {
  return {
    _id: `row_${Math.random().toString(36).slice(2, 8)}`,
    _creationTime: NOW,
    userId: DEFAULT_USER_ID,
    createdAt: NOW,
    ...overrides,
  };
}

interface QueryChain {
  withIndex: (indexName: string, filter?: (q: IndexFilter) => IndexFilter) => QueryChain;
  order: (direction: 'asc' | 'desc') => QueryChain;
  collect: () => Promise<unknown[]>;
  take: (n: number) => Promise<unknown[]>;
  first: () => Promise<unknown | null>;
  /** A real Convex query is an async iterable: `for await (const row of q)`. */
  [Symbol.asyncIterator]: () => AsyncIterator<unknown>;
}

interface IndexFilter {
  eq: (field: string, value: unknown) => IndexFilter;
  gte: (field: string, value: unknown) => IndexFilter;
  gt: (field: string, value: unknown) => IndexFilter;
  lte: (field: string, value: unknown) => IndexFilter;
}

type TableData = Record<string, unknown[]>;

/**
 * Creates a mock Convex database reader that resolves queries from in-memory data.
 *
 * Usage:
 *   const db = mockDb({
 *     billingSubscriptions: [mockSubscription({ planCode: 'elite_6m_1500' })],
 *     users: [mockUser({ isAdmin: true })],
 *   });
 */
export function mockDb(tables: TableData = {}) {
  const db = {
    query(table: string): QueryChain {
      const rows = [...(tables[table] ?? [])];
      const conditions: Array<{ field: string; op: 'eq' | 'gte' | 'gt' | 'lte'; value: unknown }> = [];
      let orderDir: 'asc' | 'desc' = 'asc';

      const chain: QueryChain = {
        withIndex(_indexName: string, filterFn?: (q: IndexFilter) => IndexFilter) {
          if (filterFn) {
            const tracker: IndexFilter = {
              eq(field: string, value: unknown) {
                conditions.push({ field, op: 'eq', value });
                return tracker;
              },
              gte(field: string, value: unknown) {
                conditions.push({ field, op: 'gte', value });
                return tracker;
              },
              gt(field: string, value: unknown) {
                conditions.push({ field, op: 'gt', value });
                return tracker;
              },
              lte(field: string, value: unknown) {
                conditions.push({ field, op: 'lte', value });
                return tracker;
              },
            };
            filterFn(tracker);
          }
          return chain;
        },
        order(direction: 'asc' | 'desc') {
          orderDir = direction;
          return chain;
        },
        async collect() {
          let result = rows.filter((r) =>
            conditions.every(({ field, op, value }) => {
              const actual = (r as Record<string, unknown>)[field];
              if (op === 'eq') return actual === value;
              if (op === 'lte') return (actual as number) <= (value as number);
              return op === 'gt' ? (actual as number) > (value as number) : (actual as number) >= (value as number);
            }),
          );

          if (orderDir === 'desc') {
            result = [...result].reverse();
          }
          return result;
        },
        async take(n: number) {
          return (await chain.collect()).slice(0, n);
        },
        async first() {
          const all = await chain.collect();
          return all[0] ?? null;
        },
        async *[Symbol.asyncIterator]() {
          yield* await chain.collect();
        },
      };
      return chain;
    },

    async get(id: string) {
      for (const rows of Object.values(tables)) {
        const found = (rows as Array<Record<string, unknown>>).find((r) => r._id === id);
        if (found) return found;
      }
      return null;
    },
  };

  return db;
}

export { DEFAULT_USER_ID };
