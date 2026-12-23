import { z } from 'zod';
import { gqlTool, storeIdField } from '../helpers';
import type { SopetToolDefinition } from '../types';
import { storeGetOrderTool } from './store-order-lookup';

const PROMOTION_FIELDS = `
  id storeId code name description type scope discountValue
  minPurchaseAmount maxDiscountAmount usageLimit usagePerCustomer usageCount
  isActive autoApply showInPromotionList priority conditions startsAt expiresAt createdAt
`;

const SALE_CAMPAIGN_SUMMARY_FIELDS = `
  id name description isActive startsAt expiresAt priority storeId
`;

const SALE_CAMPAIGN_DETAIL_FIELDS = `
  ${SALE_CAMPAIGN_SUMMARY_FIELDS}
  items {
    id productId productName variantId variantSku discountPercent compareAtPrice
  }
`;

const STORE_SHIPPING_OPTION_FIELDS = `
  id storeId name description price sortOrder isActive providerId
`;

const MY_STORE_FIELDS = `
  id name slug description logoUrl bannerUrl status
  contactPhone contactEmail address
  bankAccountName bankAccountNumber bankName bankCode
  bankAccountVerificationStatus bankAccountRejectionReason
`;

export const storeOpsTools: SopetToolDefinition[] = [
  gqlTool({
    name: 'store_get_settings',
    description:
      'Get store profile, branding, contacts, address, and bank verification status for payout setup.',
    role: 'store',
    inputSchema: { storeId: storeIdField.optional() },
    query: `
      query MyStore($storeId: String) {
        myStore(storeId: $storeId) {
          ${MY_STORE_FIELDS}
        }
      }
    `,
    pick: 'myStore',
  }),
  gqlTool({
    name: 'store_update_settings',
    description: 'Update store profile settings (name, description, contacts, address).',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      name: z.string().optional(),
      description: z.string().optional(),
      contactPhone: z.string().optional(),
      contactEmail: z.string().optional(),
      address: z.string().optional(),
    },
    query: `
      mutation UpdateStore($storeId: String, $input: UpdateStoreSettingsInput!) {
        updateStore(storeId: $storeId, input: $input) {
          id name slug description contactPhone contactEmail address
        }
      }
    `,
    variables: (args) => {
      const { storeId, ...input } = args;
      return { storeId, input };
    },
    pick: 'updateStore',
  }),
  gqlTool({
    name: 'store_list_orders',
    description:
      'List order summaries for a store. For product names and full shipping address, use store_get_order with orderNumber or id.',
    role: 'store',
    inputSchema: {
      storeId: storeIdField,
      page: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      status: z.string().optional(),
      search: z.string().optional(),
      paymentMethod: z.string().optional(),
      queue: z.enum(['ALL', 'ACTION']).optional(),
    },
    query: `
      query VendorOrders(
        $storeId: String!
        $page: Int
        $limit: Int
        $queue: VendorOrderQueueFilter
        $status: String
        $paymentMethod: String
        $search: String
      ) {
        vendorOrders(
          storeId: $storeId
          page: $page
          limit: $limit
          queue: $queue
          status: $status
          paymentMethod: $paymentMethod
          search: $search
        ) {
          items {
            id
            orderNumber
            status
            createdAt
            subtotal
            shippingFee
            discountAmount
            total
            paymentMethod
            guestPhone
            guestName
            guestEmail
            items {
              id
              storeId
              fulfillmentStatus
              trackingNumber
              fulfillmentProvider
              trackingUrl
            }
          }
          pagination { page limit total totalPages }
          actionableCount
        }
      }
    `,
    variables: (args) => ({
      storeId: args.storeId,
      page: args.page ?? 1,
      limit: args.limit ?? 20,
      status: args.status,
      search: args.search,
      paymentMethod: args.paymentMethod,
      queue: args.queue ?? 'ALL',
    }),
    pick: 'vendorOrders',
  }),
  storeGetOrderTool,
  gqlTool({
    name: 'store_acknowledge_order',
    description: 'Acknowledge a vendor order (accept for fulfillment).',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      orderId: z.string().uuid(),
    },
    query: `
      mutation AcknowledgeVendorOrder($storeId: String, $orderId: String!) {
        acknowledgeVendorOrder(storeId: $storeId, orderId: $orderId) { id status }
      }
    `,
    pick: 'acknowledgeVendorOrder',
  }),
  gqlTool({
    name: 'store_ship_order',
    description: 'Mark a vendor order as shipped with tracking info.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      orderId: z.string().uuid(),
      trackingNumber: z.string().min(1),
      fulfillmentProvider: z.string().min(1),
      trackingUrl: z.string().optional(),
    },
    query: `
      mutation ShipVendorOrder($storeId: String, $input: ShipVendorOrderInput!) {
        shipVendorOrder(storeId: $storeId, input: $input) { id status }
      }
    `,
    variables: (args) => {
      const { storeId, ...input } = args;
      return { storeId, input };
    },
    pick: 'shipVendorOrder',
  }),
  gqlTool({
    name: 'store_cancel_order',
    description: 'Cancel a vendor order.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      orderId: z.string().uuid(),
    },
    query: `
      mutation CancelVendorOrder($storeId: String, $orderId: String!) {
        cancelVendorOrder(storeId: $storeId, orderId: $orderId) { id status }
      }
    `,
    pick: 'cancelVendorOrder',
  }),
  gqlTool({
    name: 'store_mark_order_paid',
    description:
      'Confirm a pending COD order as paid. Beam and bank-transfer orders are rejected; those become paid only after the payment itself succeeds.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      orderId: z.string().uuid(),
    },
    query: `
      mutation MarkVendorOrderPaid($storeId: String, $orderId: String!) {
        markVendorOrderPaid(storeId: $storeId, orderId: $orderId) { id orderNumber status }
      }
    `,
    pick: 'markVendorOrderPaid',
  }),
  gqlTool({
    name: 'store_list_promotions',
    description: 'List promotions for a store.',
    role: 'store',
    inputSchema: {
      storeId: storeIdField,
      page: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    query: `
      query StorePromotions($storeId: String!, $page: Int, $limit: Int) {
        storePromotions(storeId: $storeId, page: $page, limit: $limit) {
          items { ${PROMOTION_FIELDS} }
          pagination { page limit total totalPages }
        }
      }
    `,
    variables: (args) => ({
      storeId: args.storeId,
      page: args.page ?? 1,
      limit: args.limit ?? 20,
    }),
    pick: 'storePromotions',
  }),
  gqlTool({
    name: 'store_get_promotion',
    description: 'Get one store promotion by id with full discount rules, limits, and usage.',
    role: 'store',
    inputSchema: {
      storeId: storeIdField.optional(),
      id: z.string().uuid(),
    },
    query: `
      query Promotion($id: String!) {
        promotion(id: $id) { ${PROMOTION_FIELDS} }
      }
    `,
    variables: (args) => ({ id: args.id }),
    pick: 'promotion',
  }),
  gqlTool({
    name: 'store_create_promotion',
    description: 'Create a store-scoped promotion (admin must pass storeId).',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField,
      name: z.string(),
      code: z.string(),
      type: z.string(),
      discountValue: z.number(),
      startsAt: z.string().optional(),
      expiresAt: z.string().optional(),
      isActive: z.boolean().optional(),
      autoApply: z.boolean().optional(),
      showInPromotionList: z.boolean().optional(),
      minPurchaseAmount: z.number().optional(),
      maxDiscountAmount: z.number().optional(),
      usageLimit: z.number().int().optional(),
      usagePerCustomer: z.number().int().optional(),
    },
    query: `
      mutation CreatePromotion($input: CreatePromotionInput!) {
        createPromotion(input: $input) { id name type isActive storeId code }
      }
    `,
    variables: (args) => ({ input: args }),
    pick: 'createPromotion',
  }),
  gqlTool({
    name: 'store_update_promotion',
    description: 'Update a store promotion.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      id: z.string().uuid(),
      name: z.string().optional(),
      code: z.string().optional(),
      type: z.string().optional(),
      discountValue: z.number().optional(),
      startsAt: z.string().optional(),
      expiresAt: z.string().optional(),
      isActive: z.boolean().optional(),
      autoApply: z.boolean().optional(),
      showInPromotionList: z.boolean().optional(),
      minPurchaseAmount: z.number().optional(),
      maxDiscountAmount: z.number().optional(),
      usageLimit: z.number().int().optional(),
      usagePerCustomer: z.number().int().optional(),
      description: z.string().optional(),
    },
    query: `
      mutation UpdatePromotion($id: String!, $input: UpdatePromotionInput!) {
        updatePromotion(id: $id, input: $input) { id name type isActive code }
      }
    `,
    variables: (args) => {
      const input = { ...args };
      const id = input.id as string;
      delete input.id;
      delete input.storeId;
      return { id, input };
    },
    pick: 'updatePromotion',
  }),
  gqlTool({
    name: 'store_delete_promotion',
    description: 'Delete a store promotion.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      id: z.string().uuid(),
    },
    query: `
      mutation DeletePromotion($id: String!) {
        deletePromotion(id: $id)
      }
    `,
    variables: (args) => ({ id: args.id }),
    pick: 'deletePromotion',
  }),
  gqlTool({
    name: 'store_list_sale_campaigns',
    description: 'List sale campaigns for a store.',
    role: 'store',
    inputSchema: { storeId: storeIdField },
    query: `
      query StoreSaleCampaigns($storeId: String!) {
        storeSaleCampaigns(storeId: $storeId) {
          ${SALE_CAMPAIGN_SUMMARY_FIELDS}
        }
      }
    `,
    pick: 'storeSaleCampaigns',
  }),
  gqlTool({
    name: 'store_get_sale_campaign',
    description: 'Get one sale campaign by id.',
    role: 'store',
    inputSchema: {
      storeId: storeIdField.optional(),
      id: z.string().uuid(),
    },
    query: `
      query SaleCampaign($id: String!) {
        saleCampaign(id: $id) { ${SALE_CAMPAIGN_DETAIL_FIELDS} }
      }
    `,
    variables: (args) => ({ id: args.id }),
    pick: 'saleCampaign',
  }),
  gqlTool({
    name: 'store_create_sale_campaign',
    description: 'Create a sale campaign for a store. items is required.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField,
      name: z.string(),
      startsAt: z.string().optional(),
      expiresAt: z.string().optional(),
      isActive: z.boolean().optional(),
      items: z.array(
        z.object({
          productId: z.string().uuid(),
          discountType: z.string().optional(),
          discountValue: z.number().optional(),
        }),
      ),
    },
    query: `
      mutation CreateSaleCampaign($input: CreateSaleCampaignInput!) {
        createSaleCampaign(input: $input) { id name isActive }
      }
    `,
    variables: (args) => ({ input: args }),
    pick: 'createSaleCampaign',
  }),
  gqlTool({
    name: 'store_update_sale_campaign',
    description: 'Update a sale campaign.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      id: z.string().uuid(),
      name: z.string().optional(),
      startsAt: z.string().optional(),
      expiresAt: z.string().optional(),
      isActive: z.boolean().optional(),
      description: z.string().optional(),
      priority: z.number().int().optional(),
      items: z
        .array(
          z.object({
            productId: z.string().uuid(),
            discountType: z.string().optional(),
            discountValue: z.number().optional(),
          }),
        )
        .optional(),
    },
    query: `
      mutation UpdateSaleCampaign($id: String!, $input: UpdateSaleCampaignInput!) {
        updateSaleCampaign(id: $id, input: $input) { id name isActive }
      }
    `,
    variables: (args) => {
      const input = { ...args };
      const id = input.id as string;
      delete input.id;
      delete input.storeId;
      return { id, input };
    },
    pick: 'updateSaleCampaign',
  }),
  gqlTool({
    name: 'store_delete_sale_campaign',
    description: 'Delete a sale campaign.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      id: z.string().uuid(),
    },
    query: `
      mutation DeleteSaleCampaign($id: String!) {
        deleteSaleCampaign(id: $id)
      }
    `,
    variables: (args) => ({ id: args.id }),
    pick: 'deleteSaleCampaign',
  }),
  gqlTool({
    name: 'store_list_shipping_options',
    description: 'List shipping options for a store.',
    role: 'store',
    inputSchema: { storeId: storeIdField.optional() },
    query: `
      query MyStoreShippingOptions($storeId: String) {
        myStoreShippingOptions(storeId: $storeId) {
          ${STORE_SHIPPING_OPTION_FIELDS}
        }
      }
    `,
    pick: 'myStoreShippingOptions',
  }),
  gqlTool({
    name: 'store_create_shipping_option',
    description: 'Create a shipping option for a store.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      name: z.string(),
      price: z.number(),
      description: z.string().optional(),
      providerId: z.string().uuid().optional(),
      isActive: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    },
    query: `
      mutation CreateShippingOption($storeId: String, $input: CreateShippingOptionInput!) {
        createShippingOption(storeId: $storeId, input: $input) {
          id name price isActive
        }
      }
    `,
    variables: (args) => {
      const { storeId, ...input } = args;
      return { storeId, input };
    },
    pick: 'createShippingOption',
  }),
  gqlTool({
    name: 'store_update_shipping_option',
    description: 'Update a store shipping option.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      id: z.string().uuid(),
      name: z.string().optional(),
      price: z.number().optional(),
      description: z.string().optional(),
      providerId: z.string().uuid().optional(),
      isActive: z.boolean().optional(),
      sortOrder: z.number().int().optional(),
    },
    query: `
      mutation UpdateShippingOption($storeId: String, $id: String!, $input: UpdateShippingOptionInput!) {
        updateShippingOption(storeId: $storeId, id: $id, input: $input) { id name price isActive }
      }
    `,
    variables: (args) => {
      const { storeId, id, ...input } = args;
      return { storeId, id, input };
    },
    pick: 'updateShippingOption',
  }),
  gqlTool({
    name: 'store_delete_shipping_option',
    description: 'Delete a store shipping option.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      id: z.string().uuid(),
    },
    query: `
      mutation DeleteShippingOption($storeId: String, $id: String!) {
        deleteShippingOption(storeId: $storeId, id: $id)
      }
    `,
    pick: 'deleteShippingOption',
  }),
  gqlTool({
    name: 'store_list_reviews',
    description: 'List product reviews for a store with customer name, reply, and images.',
    role: 'store',
    inputSchema: {
      storeId: storeIdField,
      page: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(100).optional(),
      replyFilter: z.string().optional(),
      ratingFilter: z.string().optional(),
    },
    query: `
      query StoreProductReviews(
        $storeId: String!
        $page: Int
        $limit: Int
        $replyFilter: String
        $ratingFilter: String
      ) {
        storeProductReviews(
          storeId: $storeId
          page: $page
          limit: $limit
          replyFilter: $replyFilter
          ratingFilter: $ratingFilter
        ) {
          items {
            id rating comment productId productName productSlug productImageUrl createdAt
            customerId customerName customerProfilePhotoUrl
            reply { id body createdAt updatedAt }
            images { id url }
          }
          pagination { page limit total totalPages }
        }
      }
    `,
    variables: (args) => ({
      storeId: args.storeId,
      page: args.page ?? 1,
      limit: args.limit ?? 20,
      replyFilter: args.replyFilter,
      ratingFilter: args.ratingFilter,
    }),
    pick: 'storeProductReviews',
  }),
  gqlTool({
    name: 'store_create_review_reply',
    description: 'Reply to a product review as the store.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      reviewId: z.string().uuid(),
      body: z.string().min(1),
    },
    query: `
      mutation CreateReviewReply($input: CreateReviewReplyInput!) {
        createReviewReply(input: $input) { id body reviewId }
      }
    `,
    variables: (args) => {
      const input = { ...args };
      delete input.storeId;
      return { input };
    },
    pick: 'createReviewReply',
  }),
  gqlTool({
    name: 'store_update_review_reply',
    description: 'Update a review reply for the store.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      replyId: z.string().uuid(),
      body: z.string().min(1),
    },
    query: `
      mutation UpdateReviewReply($input: UpdateReviewReplyInput!) {
        updateReviewReply(input: $input) { id body reviewId }
      }
    `,
    variables: (args) => ({
      input: { replyId: args.replyId, body: args.body },
    }),
    pick: 'updateReviewReply',
  }),
  gqlTool({
    name: 'store_list_members',
    description: 'List team members for a store.',
    role: 'store',
    inputSchema: { storeId: storeIdField.optional() },
    query: `
      query StoreMembers($storeId: String) {
        storeMembers(storeId: $storeId) {
          id userId storeId role email fullName
        }
      }
    `,
    pick: 'storeMembers',
  }),
  gqlTool({
    name: 'store_list_api_keys',
    description: 'List store API keys (secrets are never returned after creation).',
    role: 'store',
    inputSchema: { storeId: storeIdField },
    query: `
      query StoreApiKeys($storeId: String!) {
        storeApiKeys(storeId: $storeId) {
          id name keyPrefix createdAt lastUsedAt revokedAt
        }
      }
    `,
    pick: 'storeApiKeys',
  }),
  gqlTool({
    name: 'store_create_api_key',
    description: 'Create a store API key. Returns the secret once — store it securely.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField,
      name: z.string().min(1),
    },
    query: `
      mutation CreateStoreApiKey($storeId: String!, $name: String!) {
        createStoreApiKey(storeId: $storeId, name: $name) {
          secret
          apiKey { id name keyPrefix createdAt }
        }
      }
    `,
    pick: 'createStoreApiKey',
  }),
  gqlTool({
    name: 'store_revoke_api_key',
    description: 'Revoke a store API key.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField,
      id: z.string().uuid(),
    },
    query: `
      mutation RevokeStoreApiKey($storeId: String!, $id: String!) {
        revokeStoreApiKey(storeId: $storeId, id: $id)
      }
    `,
    pick: 'revokeStoreApiKey',
  }),
  gqlTool({
    name: 'store_upload_image',
    description: 'Upload an image (base64) to storage and return its public URL.',
    role: 'store',
    writes: true,
    inputSchema: {
      storeId: storeIdField.optional(),
      folder: z.string().optional().describe('Upload folder, e.g. products'),
      base64: z.string().describe('Base64-encoded file bytes (no data: prefix)'),
    },
    query: `
      mutation UploadImage($base64: String!, $folder: String) {
        uploadImage(base64: $base64, folder: $folder) { url key }
      }
    `,
    variables: (args) => ({
      base64: args.base64,
      folder: args.folder,
    }),
    pick: 'uploadImage',
  }),
];
