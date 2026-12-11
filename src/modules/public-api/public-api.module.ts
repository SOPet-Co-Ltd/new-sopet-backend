import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ProductsModule } from '../products/products.module';
import { ApiKeysModule } from '../api-keys/api-keys.module';
import { StoresModule } from '../stores/stores.module';
import { OrdersModule } from '../orders/orders.module';
import { VendorWebhooksModule } from '../vendor-webhooks/vendor-webhooks.module';
import { ReviewsModule } from '../reviews/reviews.module';
import { AnalyticsModule } from '../analytics/analytics.module';
import { Customer } from '../../database/entities/customer.entity';
import { SavedAddress } from '../../database/entities/saved-address.entity';
import { Order } from '../../database/entities/order.entity';
import { Product } from '../../database/entities/product.entity';
import { ProductVariant } from '../../database/entities/product-variant.entity';
import { Review } from '../../database/entities/review.entity';
import { Payment } from '../../database/entities/payment.entity';
import { PayoutItem } from '../../database/entities/payout-item.entity';
import { PromotionUsage } from '../../database/entities/promotion-usage.entity';
import { Dispute } from '../../database/entities/dispute.entity';
import { OrderStatusHistory } from '../../database/entities/order-status-history.entity';
import { OrderItem } from '../../database/entities/order-item.entity';
import { OrderShippingAddress } from '../../database/entities/order-shipping-address.entity';
import { PublicApiController } from './public-api.controller';
import { ImportDataService } from './import-data.service';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Customer,
      SavedAddress,
      Order,
      OrderItem,
      OrderShippingAddress,
      Product,
      ProductVariant,
      Review,
      Payment,
      PayoutItem,
      PromotionUsage,
      Dispute,
      OrderStatusHistory,
    ]),
    ProductsModule,
    ApiKeysModule,
    StoresModule,
    OrdersModule,
    VendorWebhooksModule,
    ReviewsModule,
    AnalyticsModule,
  ],
  controllers: [PublicApiController],
  providers: [ImportDataService],
})
export class PublicApiModule {}
