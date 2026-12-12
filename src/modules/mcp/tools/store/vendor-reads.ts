import { z } from 'zod';
import { gqlTool, storeIdField } from '../helpers';
import type { SopetToolDefinition } from '../types';

const PAYOUT_LIST_FIELDS = `
  id storeId amount netAmount status settlementRail notes failureReason
  processedAt createdAt productSold shippingFees commissionAmount commissionRate
`;

const STORE_REQUEST_FIELDS = `
  id vendorUserId storeName description contactPhone contactEmail address logoUrl
  status rejectionReason createdStoreId createdAt updatedAt
`;

/** Vendor MCP read tools aligned with vendor dashboard GraphQL. */
export const storeVendorReadTools: SopetToolDefinition[] = [
  gqlTool({
    name: 'store_get_analytics',
    description:
      'Dashboard metrics for the store: orders, revenue, products, pending orders, and recent order count. Use for sales or performance questions.',
    role: 'store',
    inputSchema: {
      storeId: storeIdField,
      fromDate: z.string().optional(),
      toDate: z.string().optional(),
    },
    query: `
      query StoreAnalytics($storeId: String!, $fromDate: String, $toDate: String) {
        storeAnalytics(storeId: $storeId, fromDate: $fromDate, toDate: $toDate) {
          totalOrders totalRevenue totalProducts pendingOrders recentOrders
        }
      }
    `,
    pick: 'storeAnalytics',
  }),
  gqlTool({
    name: 'store_get_customer_summary',
    description:
      'Monthly customer cohort summary for the store (repeat rate, new vs returning buyers, AOV). Use for customer insight questions.',
    role: 'store',
    inputSchema: {
      storeId: storeIdField,
      year: z.number().int().min(2000).max(2100),
      month: z.number().int().min(1).max(12),
    },
    query: `
      query StoreCustomerSummary($storeId: String!, $year: Int!, $month: Int!) {
        storeCustomerSummary(storeId: $storeId, year: $year, month: $month) {
          year month lifetimeMonths repeatRate purchasesPerMonth averageOrderValue
          newCustomerCount oldCustomerCount oldCustomerPercent orderCount buyersInMonth totalCustomers
        }
      }
    `,
    pick: 'storeCustomerSummary',
  }),
  gqlTool({
    name: 'store_get_review_summary',
    description:
      'Review ratings breakdown and per-product averages for the store. Use for reputation or rating questions.',
    role: 'store',
    inputSchema: {
      storeId: storeIdField,
    },
    query: `
      query StoreReviewSummary($storeId: String!) {
        storeReviewSummary(storeId: $storeId) {
          averageRating totalCount
          rating5Count rating4Count rating3Count rating2Count rating1Count
          productBreakdown { productId productName averageRating reviewCount }
        }
      }
    `,
    pick: 'storeReviewSummary',
  }),
  gqlTool({
    name: 'store_list_notifications',
    description:
      'List in-app notifications for the logged-in vendor user. Use when the vendor asks about alerts or recent system messages.',
    role: 'vendor',
    inputSchema: {
      unreadOnly: z.boolean().optional(),
      page: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    query: `
      query Notifications($unreadOnly: Boolean, $page: Int, $limit: Int) {
        notifications(unreadOnly: $unreadOnly, page: $page, limit: $limit) {
          id type title message metadata isRead createdAt
        }
      }
    `,
    variables: (args) => ({
      unreadOnly: args.unreadOnly,
      page: args.page ?? 1,
      limit: args.limit ?? 50,
    }),
    pick: 'notifications',
  }),
  gqlTool({
    name: 'store_get_unread_notifications_count',
    description: 'Count of unread notifications for the logged-in vendor user.',
    role: 'vendor',
    inputSchema: {},
    query: `
      query {
        unreadNotificationsCount
      }
    `,
    pick: 'unreadNotificationsCount',
  }),
  gqlTool({
    name: 'store_list_invitations',
    description: 'List pending and past team invitations for the store.',
    role: 'store',
    inputSchema: { storeId: storeIdField.optional() },
    query: `
      query StoreInvitations($storeId: String) {
        storeInvitations(storeId: $storeId) {
          id storeId email role status expiresAt
        }
      }
    `,
    pick: 'storeInvitations',
  }),
  gqlTool({
    name: 'store_list_store_requests',
    description: 'List store open/registration requests submitted by the vendor user.',
    role: 'vendor',
    inputSchema: {},
    query: `
      query {
        myStoreRequests {
          ${STORE_REQUEST_FIELDS}
        }
      }
    `,
    pick: 'myStoreRequests',
  }),
  gqlTool({
    name: 'vendor_list_payouts',
    description:
      'Payout history for the session store (amounts, status, commission). Use for payout or settlement history questions.',
    role: 'vendor',
    inputSchema: {
      page: z.number().int().min(1).optional(),
      limit: z.number().int().min(1).max(100).optional(),
    },
    query: `
      query StorePayouts($page: Int!, $limit: Int!) {
        storePayouts(page: $page, limit: $limit) {
          items { ${PAYOUT_LIST_FIELDS} }
          pagination { page limit total totalPages }
        }
      }
    `,
    variables: (args) => ({
      page: args.page ?? 1,
      limit: args.limit ?? 20,
    }),
    pick: 'storePayouts',
  }),
];
