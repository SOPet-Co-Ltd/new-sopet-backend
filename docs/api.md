# API Layer

## GraphQL (primary API)

**Endpoint:** `POST /graphql` (port 3002)

**Playground:** Available at the same URL when `NODE_ENV !== 'production'`.

### Schema

Auto-generated code-first schema at `src/schema.gql`. Regenerated on `yarn start:dev`.

Root types (line numbers from current `src/schema.gql`, ~1907 lines):

| Type           | Line in schema.gql | Contents                                        |
| -------------- | ------------------ | ----------------------------------------------- |
| `Mutation`     | 575                | Auth, CRUD, checkout, taxonomy, reviews         |
| `Query`        | 1038               | Catalog, cart, orders, search, admin, analytics |
| `Subscription` | 1531               | `paymentStatusUpdated`                          |

Do not edit `schema.gql` manually. Change resolvers/entities and restart the server.

### Resolver pattern

From `src/modules/orders/orders.resolver.ts` (typical structure):

```typescript
@Resolver(() => OrderType)
export class OrdersResolver {
  constructor(private readonly ordersService: OrdersService) {}

  @Mutation(() => OrderType)
  @Public() // or @Roles('customer') for protected
  async createOrder(
    @Args('input') input: CreateOrderInput,
    @CurrentUser() user?: JwtPayload,
  ): Promise<OrderType> {
    const order = await this.ordersService.create(/* map input */);
    return mapOrder(order);
  }
}
```

### Input validation

GraphQL inputs use `@InputType()` classes with `class-validator`:

```typescript
// src/modules/auth/auth.inputs.ts
@InputType()
export class SendCustomerOtpInput {
  @Field()
  @IsPhoneNumber('TH')
  phone: string;
}
```

Global `ValidationPipe` (`src/common/pipes/validation.pipe.ts`) validates before the resolver runs.

### GraphQL context

`src/graphql/loaders/graphql-context.factory.ts` provides:

- `req`, `res` — Express request/response
- DataLoaders — e.g. `productSoldCountLoader`

Access in resolvers via `@Context()`.

### Error format

GraphQL errors are formatted in `graphql.module.ts` via `exception-response.util.ts`
(`mapException` / `responseFromHttpException` for logs, then `toClientError` for the response).

Clients receive **code only** — `message` is set to the same string as `extensions.code`:

```json
{
  "errors": [
    {
      "message": "INSUFFICIENT_STOCK",
      "extensions": { "code": "INSUFFICIENT_STOCK" }
    }
  ]
}
```

REST uses the same contract in `HttpExceptionFilter`:

```json
{
  "success": false,
  "error": {
    "code": "INSUFFICIENT_STOCK",
    "message": "INSUFFICIENT_STOCK"
  }
}
```

Human throw text stays on the server for logs only. Known codes live in
`src/common/errors/error-codes.ts`.

### Subscriptions

WebSocket endpoint: same `/graphql` path via `graphql-ws`.

Used by: `PaymentsResolver.paymentStatusUpdated`.

Storefront connects via `getGraphqlWsUrl()` in `sopet-storefront/src/lib/config.ts`.

### Order tracking (public, no auth)

| Operation                    | Role        | Notes                                                                                                                                                        |
| ---------------------------- | ----------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `orderTracking(orderNumber)` | `@Public()` | Returns `OrderTrackingType` — capability-URL lookup, dedicated mapper excludes all PII (`shippingAddress`, `guest*`, `customerId`, `paymentReference`, etc.) |

Unknown, malformed, or whitespace-only `orderNumber` all throw the identical `NotFoundException({ code: 'ORDER_NOT_FOUND' })` to prevent order enumeration. Implementation: `src/modules/orders/orders.service.ts` (`findByOrderNumber`), `src/modules/orders/orders.resolver.ts`, mapper in `src/graphql/models/mappers.ts`. Consumed by storefront `/track/[orderNumber]` and linked from the admin vendor orders action menu.

## REST endpoints (limited)

| Method   | Path                                                              | Auth                         | Module                                                                                 |
| -------- | ----------------------------------------------------------------- | ---------------------------- | -------------------------------------------------------------------------------------- |
| `POST`   | `/webhooks/beam`                                                  | HMAC (`BEAM_WEBHOOK_SECRET`) | `payments-webhook.controller.ts`                                                       |
| `POST`   | `/api/v1/stores/:storeId/products`                                | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (create draft; optional `images` URLs → storage)            |
| `GET`    | `/api/v1/stores/:storeId/products`                                | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (paginated list; all statuses)                              |
| `GET`    | `/api/v1/stores/:storeId/products/:productId`                     | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (detail; store-scoped)                                      |
| `PATCH`  | `/api/v1/stores/:storeId/products/:productId`                     | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (info + optional `images` replace)                          |
| `DELETE` | `/api/v1/stores/:storeId/products/:productId`                     | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (soft delete)                                               |
| `PATCH`  | `/api/v1/stores/:storeId/products/:productId/variants/:variantId` | API key                      | `public-api.controller.ts` (stock / absolute price)                                    |
| `PATCH`  | `/api/v1/stores/:storeId/variants/by-sku/:sku`                    | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (stock / absolute price by SKU)                             |
| `PUT`    | `/api/v1/stores/:storeId/webhook`                                 | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (upsert outbound order webhook)                             |
| `GET`    | `/api/v1/stores/:storeId/webhook`                                 | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (get webhook config)                                        |
| `DELETE` | `/api/v1/stores/:storeId/webhook`                                 | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (remove webhook)                                            |
| `GET`    | `/api/v1/stores/:storeId/orders`                                  | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (paginated store-scoped order list / catch-up)              |
| `PATCH`  | `/api/v1/stores/:storeId/orders/:orderId/tracking`                | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (tracking / ship)                                           |
| `POST`   | `/api/v1/stores/:storeId/products/:productId/reviews`             | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (import review → pending; optional `images` URLs → storage) |
| `GET`    | `/api/v1/stores/:storeId/reviews`                                 | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (list store reviews; filter product/status/source)          |
| `DELETE` | `/api/v1/stores/:storeId/reviews/:reviewId`                       | API key (`ApiKeyGuard`)      | `public-api.controller.ts` (soft-delete `vendor_import` only)                          |
| `POST`   | `/api/v1/stores/:storeId/imported-customers`                      | API key (`ApiKeyGuard`)      | upsert `customers` with `source=vendor_import` (payout-safe)                           |
| `GET`    | `/api/v1/stores/:storeId/imported-customers`                      | API key (`ApiKeyGuard`)      | list imported customers for store                                                      |
| `POST`   | `/api/v1/stores/:storeId/imported-customers/:id/addresses`        | API key (`ApiKeyGuard`)      | create `saved_addresses`                                                               |
| `GET`    | `/api/v1/stores/:storeId/imported-customers/:id/addresses`        | API key (`ApiKeyGuard`)      | list addresses                                                                         |
| `POST`   | `/api/v1/stores/:storeId/imported-orders`                         | API key (`ApiKeyGuard`)      | seed historical `orders`/`order_items` (`source=vendor_import`)                        |
| `GET`    | `/api/v1/stores/:storeId/imported-orders`                         | API key (`ApiKeyGuard`)      | list imported orders                                                                   |
| `PATCH`  | `/api/v1/stores/:storeId/imported-orders/:orderId`                | API key (`ApiKeyGuard`)      | update imported order (`vendor_import` only; no stock/payment/webhook)                 |
| `DELETE` | `/api/v1/stores/:storeId/imported-orders/:orderId`                | API key (`ApiKeyGuard`)      | remove imported order (`409` if platform-linked rows exist; reviews unlink `order_id`) |
| `GET`    | `/health`, `/health/ready`                                        | `@Public()`                  | `health.controller.ts` (Terminus: Postgres ping + Redis when configured)               |
| `GET`    | `/health/live`                                                    | `@Public()`                  | `health.controller.ts` (static liveness, no dependency checks)                         |

There are **no** other `/v1/*` REST routes for application features. Admin and storefront use GraphQL exclusively.

**Vendor REST contract (human docs):** Field tables, Thai copy, and curl examples live in `sopet-admin` at `/vendor/api/docs` and machine-readable `/vendor/api/llms.txt`. Imported historical orders (`source=vendor_import`) support `POST`/`GET`/`PATCH`/`DELETE` on `/imported-orders/:orderId` without affecting payouts, stock, or webhooks; see `import-data.service.ts`.

Ops: `yarn backfill:review-images` re-ingests existing `review_images` rows that still point at remote URLs into storage (`--dry-run`, `--limit=N` supported).

## Static assets

`main.ts` mounts `public/` via Nest `useStaticAssets`. Used for email brand assets:

| Path                                     | File                                       |
| ---------------------------------------- | ------------------------------------------ |
| `GET /images/email/sopet-logo-white.png` | `public/images/email/sopet-logo-white.png` |

Absolute URL in templates: `${API_URL}/images/email/sopet-logo-white.png` (`app.apiUrl` / env `API_URL`). See [Authentication — email templates](authentication.md#email-templates).

### Beam webhook (Charges)

1. In Beam Lighthouse, point webhooks at `https://<host>/webhooks/beam`
2. Subscribe at least to `charge.succeeded` and `charge.failed` (other events are acknowledged and ignored)
3. Set `BEAM_WEBHOOK_SECRET` (base64 HMAC key from Lighthouse) in `.env`
4. Verifies `X-Beam-Signature` against the **raw** request body; uses `X-Beam-Event` to filter handlers
5. Amounts on create charge are satang (`Math.round(baht * 100)`). Fulfillment is driven by webhook (or immediate `SUCCEEDED`), not by HTTP 201 alone

`main.ts` enables `rawBody: true` for HMAC verification.

## GraphQL module registration

New resolvers must be:

1. Declared in the feature `*.module.ts`
2. Feature module imported in `src/graphql/graphql.module.ts`
3. Feature module imported in `src/app.module.ts` (if not already)

## Frontend consumption

| Frontend   | Operations location                                     | Generated types        |
| ---------- | ------------------------------------------------------- | ---------------------- |
| Storefront | `src/lib/graphql/operations/*.graphql`                  | `generated/graphql.ts` |
| Admin      | `src/lib/graphql/documents.ts` + `operations/*.graphql` | `generated/graphql.ts` |

After schema changes, frontends run `yarn graphql:codegen`.

## Related docs

- [Authentication](authentication.md)
- [Feature development](feature-development.md)
