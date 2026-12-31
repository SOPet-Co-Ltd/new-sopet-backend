import { buildSchema, GraphQLError, parse } from 'graphql';
import {
  countOperationRootFields,
  createGraphqlComplexityPlugin,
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

  it('rejects aliased root fields exceeding maxRootFields', async () => {
    const aliases = Array.from({ length: 16 }, (_, i) => `a${i}: ping`).join('\n');
    await expect(runDidResolveOperation(`query { ${aliases} }`)).rejects.toMatchObject({
      extensions: { code: 'QUERY_TOO_MANY_ROOT_FIELDS' },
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

  it('rejects high limit list queries via listMultiplierEstimator', async () => {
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
      extensions: { code: 'QUERY_TOO_COMPLEX' },
    });
  });

  it('rejects queries with excessive take argument', async () => {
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
      extensions: { code: 'QUERY_TOO_COMPLEX' },
    });
  });
});
