import type { ApolloServerPlugin } from '@apollo/server';
import {
  type DocumentNode,
  type FragmentDefinitionNode,
  GraphQLError,
  Kind,
  type OperationDefinitionNode,
  type SelectionSetNode,
} from 'graphql';
import {
  fieldExtensionsEstimator,
  getComplexity,
  type ComplexityEstimatorArgs,
  simpleEstimator,
} from 'graphql-query-complexity';

export const DEFAULT_GRAPHQL_MAX_COMPLEXITY = 4000;
export const DEFAULT_GRAPHQL_MAX_ROOT_FIELDS = 15;
const MAX_LIST_MULTIPLIER = 100;
const LIST_ARG_NAMES = ['limit', 'take', 'first', 'pageSize'] as const;

export function getGraphqlMaxComplexity(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.GRAPHQL_MAX_COMPLEXITY?.trim();
  if (!raw) {
    return DEFAULT_GRAPHQL_MAX_COMPLEXITY;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_GRAPHQL_MAX_COMPLEXITY;
  }
  return Math.floor(parsed);
}

export function getGraphqlMaxRootFields(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.GRAPHQL_MAX_ROOT_FIELDS?.trim();
  if (!raw) {
    return DEFAULT_GRAPHQL_MAX_ROOT_FIELDS;
  }
  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_GRAPHQL_MAX_ROOT_FIELDS;
  }
  return Math.floor(parsed);
}

function findOperation(
  document: DocumentNode,
  operationName?: string | null,
): OperationDefinitionNode | null {
  const operations = document.definitions.filter(
    (def): def is OperationDefinitionNode => def.kind === Kind.OPERATION_DEFINITION,
  );
  if (operationName) {
    return operations.find((op) => op.name?.value === operationName) ?? null;
  }
  return operations.length === 1 ? operations[0] : (operations[0] ?? null);
}

function countFieldsInSelectionSet(
  selectionSet: SelectionSetNode,
  fragments: Map<string, FragmentDefinitionNode>,
  visitedFragments: Set<string>,
): number {
  let count = 0;
  for (const selection of selectionSet.selections) {
    if (selection.kind === Kind.FIELD) {
      count += 1;
    } else if (selection.kind === Kind.INLINE_FRAGMENT) {
      count += countFieldsInSelectionSet(selection.selectionSet, fragments, visitedFragments);
    } else if (selection.kind === Kind.FRAGMENT_SPREAD) {
      const name = selection.name.value;
      if (visitedFragments.has(name)) {
        continue;
      }
      const fragment = fragments.get(name);
      if (fragment) {
        visitedFragments.add(name);
        count += countFieldsInSelectionSet(fragment.selectionSet, fragments, visitedFragments);
      }
    }
  }
  return count;
}

/** Count resolved top-level fields (including aliases and root fragment spreads). */
export function countOperationRootFields(
  document: DocumentNode,
  operationName?: string | null,
): number {
  const operation = findOperation(document, operationName);
  if (!operation) {
    return 0;
  }

  const fragments = new Map<string, FragmentDefinitionNode>();
  for (const def of document.definitions) {
    if (def.kind === Kind.FRAGMENT_DEFINITION) {
      fragments.set(def.name.value, def);
    }
  }

  return countFieldsInSelectionSet(operation.selectionSet, fragments, new Set<string>());
}

/**
 * Multiplies child complexity by pagination argument (`limit`, `take`, `first`, `pageSize`)
 * capped to prevent single-request amplification bypassing HTTP rate limits.
 */
export function listMultiplierEstimator(options: ComplexityEstimatorArgs): number | void {
  for (const argName of LIST_ARG_NAMES) {
    const raw = options.args?.[argName];
    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 0) {
      const multiplier = Math.min(Math.max(1, Math.ceil(raw)), MAX_LIST_MULTIPLIER);
      return multiplier * Math.max(1, options.childComplexity);
    }
  }
  return undefined;
}

/**
 * Complexity and root-field/alias cap check after Apollo validates variables
 * (static validationRules cannot inspect request.variables).
 */
export function createGraphqlComplexityPlugin(
  maximumComplexity: number = getGraphqlMaxComplexity(),
  maximumRootFields: number = getGraphqlMaxRootFields(),
): ApolloServerPlugin {
  return {
    requestDidStart: () =>
      Promise.resolve({
        didResolveOperation: (requestContext) => {
          const operationName = requestContext.request.operationName ?? undefined;
          const rootFieldCount = countOperationRootFields(requestContext.document, operationName);
          if (rootFieldCount > maximumRootFields) {
            throw new GraphQLError(
              `Query has too many root fields: ${rootFieldCount}. Maximum allowed root fields: ${maximumRootFields}`,
              { extensions: { code: 'QUERY_TOO_MANY_ROOT_FIELDS', http: { status: 400 } } },
            );
          }

          const complexity = getComplexity({
            schema: requestContext.schema,
            query: requestContext.document,
            operationName,
            variables: requestContext.request.variables ?? {},
            estimators: [
              fieldExtensionsEstimator(),
              listMultiplierEstimator,
              simpleEstimator({ defaultComplexity: 1 }),
            ],
          });

          if (complexity > maximumComplexity) {
            throw new GraphQLError(
              `Query is too complex: ${complexity}. Maximum allowed complexity: ${maximumComplexity}`,
              { extensions: { code: 'QUERY_TOO_COMPLEX', http: { status: 400 } } },
            );
          }

          return Promise.resolve();
        },
      }),
  };
}
