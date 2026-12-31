import { buildSchema, GraphQLError, parse } from 'graphql';
import {
  countOperationRootFields,
  createGraphqlComplexityPlugin,
  DEFAULT_GRAPHQL_MAX_COMPLEXITY,
  getGraphqlMaxComplexity,
} from './graphql-complexity.plugin';

const testSchema = buildSchema(`
  type Item {
    id: ID!
    name: String!
    description: String
    price: Float
    tags: [String!]
    details: Details
  }

  type Details {
    weight: Float
    origin: String
    notes: String
  }

  type Query {
    ping: String!
    items(limit: Int, take: Int, first: Int, pageSize: Int): [Item!]!
  }
`);

async function runDidResolveOperation(
  query: string,
  variables: Record<string, unknown> = {},
  maxComplexity = 1000,
  maxRootFields = 15,
) {
  const plugin = createGraphqlComplexityPlugin(maxComplexity, maxRootFields);
  const requestHooks = await plugin.requestDidStart?.({} as never);
  await requestHooks?.didResolveOperation?.({
    schema: testSchema,
    document: parse(query),
    request: { variables },
  } as never);
}

describe('createGraphqlComplexityPlugin', () => {
  it('allows a normal query within complexity and root-field limits', async () => {
    await expect(
      runDidResolveOperation('query { items(limit: 10) { id name price } }'),
    ).resolves.toBeUndefined();
  });

  it('rejects aliased root fields exceeding maxRootFields with HTTP 400', async () => {
    const aliases = Array.from({ length: 16 }, (_, i) => `a${i}: ping`).join('\n');
    await expect(runDidResolveOperation(`query { ${aliases} }`)).rejects.toMatchObject({
      extensions: { code: 'QUERY_TOO_MANY_ROOT_FIELDS', http: { status: 400 } },
    });
  });

  it('counts root fields expanded through named and inline fragments', () => {
    const doc = parse(`
      fragment RootFields on Query {
        f1: ping
        f2: ping
      }
      query {
        ...RootFields
        ... on Query {
          f3: ping
        }
        f4: ping
      }
    `);
    expect(countOperationRootFields(doc)).toBe(4);
  });

  it('rejects high limit list queries via listMultiplierEstimator with HTTP 400', async () => {
    const query = `
      query($limit: Int) {
        items(limit: $limit) {
          id
          name
          description
          price
          tags
          details {
            weight
            origin
            notes
          }
        }
      }
    `;
    await expect(runDidResolveOperation(query, { limit: 100 }, 500, 15)).rejects.toBeInstanceOf(
      GraphQLError,
    );
    await expect(runDidResolveOperation(query, { limit: 100 }, 500, 15)).rejects.toMatchObject({
      extensions: { code: 'QUERY_TOO_COMPLEX', http: { status: 400 } },
    });
  });

  it('rejects queries with excessive take argument with HTTP 400', async () => {
    const query = `
      query {
        items(take: 50) {
          id
          name
          description
          price
          tags
          details {
            weight
            origin
            notes
          }
        }
      }
    `;
    await expect(runDidResolveOperation(query, {}, 400, 15)).rejects.toMatchObject({
      extensions: { code: 'QUERY_TOO_COMPLEX', http: { status: 400 } },
    });
  });

  it('allows paginated catalog-sized queries under the default complexity ceiling', async () => {
    const query = `
      query($limit: Int) {
        items(limit: $limit) {
          id
          name
          description
          price
          tags
          details {
            weight
            origin
            notes
          }
        }
      }
    `;
    await expect(
      runDidResolveOperation(query, { limit: 250 }, DEFAULT_GRAPHQL_MAX_COMPLEXITY, 15),
    ).resolves.toBeUndefined();
  });

  it('rejects abusive queries exceeding the default complexity ceiling with HTTP 400', async () => {
    const listFields = Array.from(
      { length: 5 },
      (_, i) =>
        `l${i}: items(limit: 100) { id name description price tags details { weight origin notes } }`,
    ).join('\n');
    await expect(
      runDidResolveOperation(`query { ${listFields} }`, {}, DEFAULT_GRAPHQL_MAX_COMPLEXITY, 15),
    ).rejects.toMatchObject({
      extensions: { code: 'QUERY_TOO_COMPLEX', http: { status: 400 } },
    });
  });
});

describe('getGraphqlMaxComplexity', () => {
  it('returns DEFAULT_GRAPHQL_MAX_COMPLEXITY (4000) when unset, invalid, or non-positive', () => {
    expect(DEFAULT_GRAPHQL_MAX_COMPLEXITY).toBe(4000);
    expect(getGraphqlMaxComplexity({})).toBe(4000);
    expect(getGraphqlMaxComplexity({ GRAPHQL_MAX_COMPLEXITY: '' })).toBe(4000);
    expect(getGraphqlMaxComplexity({ GRAPHQL_MAX_COMPLEXITY: 'abc' })).toBe(4000);
    expect(getGraphqlMaxComplexity({ GRAPHQL_MAX_COMPLEXITY: '0' })).toBe(4000);
    expect(getGraphqlMaxComplexity({ GRAPHQL_MAX_COMPLEXITY: '-500' })).toBe(4000);
  });

  it('parses positive integers from GRAPHQL_MAX_COMPLEXITY', () => {
    expect(getGraphqlMaxComplexity({ GRAPHQL_MAX_COMPLEXITY: '5000' })).toBe(5000);
    expect(getGraphqlMaxComplexity({ GRAPHQL_MAX_COMPLEXITY: ' 2500.9 ' })).toBe(2500);
  });
});
