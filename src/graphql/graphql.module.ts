import { HttpException, Module } from '@nestjs/common';
import { GraphQLModule } from '@nestjs/graphql';
import { ApolloDriver, ApolloDriverConfig } from '@nestjs/apollo';
import { unwrapResolverError } from '@apollo/server/errors';
import { GraphQLError, type GraphQLFormattedError } from 'graphql';
import depthLimit from 'graphql-depth-limit';
import { join } from 'node:path';
import {
  mapException,
  mapUnknownException,
  responseFromHttpException,
  toClientError,
} from '../common/utils/exception-response.util';
import { reportServerError } from '../common/utils/report-server-error.util';
import { createGraphqlComplexityPlugin } from './graphql-complexity.plugin';
import { AppGraphqlResolver } from './app.resolver';
import { AuthModule } from '../modules/auth/auth.module';
import { CartModule } from '../modules/cart/cart.module';
import { ProductsModule } from '../modules/products/products.module';
import { StoresModule } from '../modules/stores/stores.module';
import { OrdersModule } from '../modules/orders/orders.module';
import { PaymentsModule } from '../modules/payments/payments.module';
import { UsersModule } from '../modules/users/users.module';
import { PromotionsModule } from '../modules/promotions/promotions.module';
import { SaleCampaignsModule } from '../modules/sale-campaigns/sale-campaigns.module';
import { ReviewsModule } from '../modules/reviews/reviews.module';
import { PayoutsModule } from '../modules/payouts/payouts.module';
import { StorageModule } from '../modules/storage/storage.module';
import { AnalyticsModule } from '../modules/analytics/analytics.module';
import { PlatformModule } from '../modules/platform/platform.module';
import { BlogModule } from '../modules/blog/blog.module';
import { AdminTeamModule } from '../modules/admin-team/admin-team.module';
import { NotificationsModule } from '../modules/notifications/notifications.module';
import { TaxonomyModule } from '../modules/taxonomy/taxonomy.module';
import { CustomersModule } from '../modules/customers/customers.module';
import { ApiKeysModule } from '../modules/api-keys/api-keys.module';
import { SearchModule } from '../modules/search/search.module';
import { AuditLogsModule } from '../modules/audit-logs/audit-logs.module';
import { OrderAuditLogsModule } from '../modules/order-audit-logs/order-audit-logs.module';
import { DashboardEventsModule } from '../modules/dashboard-events/dashboard-events.module';
import { IamModule } from '../modules/iam/iam.module';
import { GraphqlLoadersModule } from './loaders/graphql-loaders.module';
import { GraphqlContextFactory } from './loaders/graphql-context.factory';

const GRAPHQL_MAX_DEPTH = 10;
const GRAPHQL_MAX_COMPLEXITY = 1000;

@Module({
  imports: [
    GraphqlLoadersModule,
    GraphQLModule.forRootAsync<ApolloDriverConfig>({
      driver: ApolloDriver,
      imports: [GraphqlLoadersModule],
      inject: [GraphqlContextFactory],
      useFactory: (contextFactory: GraphqlContextFactory) => ({
        autoSchemaFile: join(process.cwd(), 'src/schema.gql'),
        sortSchema: true,
        playground: process.env.NODE_ENV !== 'production',
        // SOPET-M-06: disable introspection in production
        introspection: process.env.NODE_ENV !== 'production',
        // Depth does not need variables. Complexity must run as a plugin so it
        // receives request.variables (createComplexityRule in validationRules cannot).
        validationRules: [depthLimit(GRAPHQL_MAX_DEPTH)],
        plugins: [createGraphqlComplexityPlugin(GRAPHQL_MAX_COMPLEXITY)],
        subscriptions: {
          'graphql-ws': {
            // SOPET-M-05: wire JWT / guestPayToken from connectionParams onto the
            // upgrade request so JwtAuthGuard and future guest-pay checks can use them.
            // Anonymous connect remains allowed for legacy guest payment subscriptions
            // until storefront sends credentials and H-07 enforces guestPayToken.
            onConnect: (context: {
              connectionParams?: Record<string, unknown> | undefined;
              // graphql-ws types `extra` as unknown; Nest upgrade request is attached here.
              extra?: unknown;
            }) => {
              const params = context.connectionParams ?? {};
              const extra = context.extra as
                | { request?: { headers?: Record<string, unknown>; guestPayToken?: string } }
                | undefined;
              if (!extra) {
                return true;
              }

              const request = (extra.request ??= { headers: {} });
              request.headers = request.headers ?? {};

              const authRaw =
                params.Authorization ?? params.authorization ?? params.authToken ?? params.token;
              if (typeof authRaw === 'string' && authRaw.trim()) {
                const value = authRaw.trim();
                request.headers.authorization = value.toLowerCase().startsWith('bearer ')
                  ? value
                  : `Bearer ${value}`;
              }

              const guestPayToken = params.guestPayToken;
              if (typeof guestPayToken === 'string' && guestPayToken.trim()) {
                request.guestPayToken = guestPayToken.trim();
              }

              return true;
            },
          },
        },
        context: ({
          req,
          res,
          extra,
        }: {
          req: unknown;
          res: unknown;
          extra?: { request?: unknown };
        }) => contextFactory.create({ req: extra?.request ?? req, res }),
        formatError: (
          formattedError: GraphQLFormattedError,
          error: unknown,
        ): GraphQLFormattedError => {
          const originalError = unwrapResolverError(error);

          // Apollo validation / complexity client errors — keep as GraphQL client errors.
          if (
            originalError instanceof GraphQLError &&
            !(originalError.originalError instanceof HttpException)
          ) {
            const code =
              (typeof originalError.extensions?.code === 'string' &&
                originalError.extensions.code) ||
              (typeof formattedError.extensions?.code === 'string' &&
                formattedError.extensions.code) ||
              'BAD_USER_INPUT';
            if (code !== 'INTERNAL_SERVER_ERROR') {
              return {
                ...formattedError,
                message: originalError.message,
                extensions: {
                  ...formattedError.extensions,
                  code,
                },
              };
            }
          }

          const mapped =
            originalError instanceof HttpException
              ? responseFromHttpException(originalError)
              : (mapUnknownException(originalError) ?? mapException(originalError));

          if (mapped.code === 'INTERNAL_SERVER_ERROR') {
            reportServerError({
              code: mapped.code,
              message:
                originalError instanceof Error ? originalError.message : String(originalError),
              stack: originalError instanceof Error ? originalError.stack : undefined,
              operationName:
                typeof formattedError.path?.[0] === 'string' ? formattedError.path[0] : undefined,
            });
          }

          const client = toClientError(mapped);
          return {
            ...formattedError,
            message: client.message,
            extensions: {
              ...formattedError.extensions,
              code: client.code,
              ...(client.details !== undefined ? { details: client.details } : {}),
            },
          };
        },
      }),
    }),
    AuthModule,
    CartModule,
    ProductsModule,
    StoresModule,
    OrdersModule,
    PaymentsModule,
    UsersModule,
    PromotionsModule,
    SaleCampaignsModule,
    ReviewsModule,
    PayoutsModule,
    StorageModule,
    AnalyticsModule,
    PlatformModule,
    BlogModule,
    AdminTeamModule,
    NotificationsModule,
    TaxonomyModule,
    CustomersModule,
    ApiKeysModule,
    SearchModule,
    AuditLogsModule,
    OrderAuditLogsModule,
    DashboardEventsModule,
    IamModule,
  ],
  providers: [AppGraphqlResolver],
})
export class AppGraphqlModule {}
