import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { ConfigModule } from '@nestjs/config';
import { TypeOrmModule } from '@nestjs/typeorm';
import { isRedisConfigured } from '../../common/utils/is-redis-configured';
import searchConfig from '../../config/search.config';
import { SearchSynonym } from '../../database/entities/search-synonym.entity';
import { SearchKeywordRule } from '../../database/entities/search-keyword-rule.entity';
import { SearchKeywordSignal } from '../../database/entities/search-keyword-signal.entity';
import { SearchEvent } from '../../database/entities/search-event.entity';
import { SearchSuggestionEvent } from '../../database/entities/search-suggestion-event.entity';
import { UserSearchProfile } from '../../database/entities/user-search-profile.entity';
import { ProductEmbedding } from '../../database/entities/product-embedding.entity';
import { Product } from '../../database/entities/product.entity';
import { Setting } from '../../database/entities/setting.entity';
import { RedisModule } from '../redis/redis.module';
import { EmbeddingService } from './embedding/embedding.service';
import { SearchEmbeddingProcessor } from './embedding/search-embedding.processor';
import { SearchEmbeddingQueueService } from './embedding/search-embedding-queue.service';
import { SEARCH_EMBEDDING_QUEUE } from './embedding/search-embedding.constants';
import { PersonalizationService } from './personalization.service';
import { RankingEngine } from './ranking.engine';
import { RrfEngine } from './rrf.engine';
import { SearchAnalyticsService } from './search-analytics.service';
import { SearchRepository } from './search.repository';
import { SearchResolver } from './search.resolver';
import { SearchService } from './search.service';
import { SearchSettingsService } from './search-settings.service';
import { SearchSynonymService } from './search-synonym.service';
import { SearchKeywordService } from './search-keyword.service';
import { SearchKeywordLearnService } from './search-keyword-learn.service';
import { SearchSuggestionsService } from './search-suggestions.service';
import { VectorSearchSupport } from './vector-search.support';

const searchQueueImports = isRedisConfigured()
  ? [
      BullModule.registerQueue({
        name: SEARCH_EMBEDDING_QUEUE,
        defaultJobOptions: {
          attempts: 3,
          backoff: {
            type: 'exponential',
            delay: 5000,
          },
          removeOnComplete: true,
        },
      }),
    ]
  : [];

const searchQueueProviders = isRedisConfigured() ? [SearchEmbeddingProcessor] : [];

@Module({
  imports: [
    ConfigModule.forFeature(searchConfig),
    RedisModule,
    ...searchQueueImports,
    TypeOrmModule.forFeature([
      Product,
      Setting,
      SearchSynonym,
      SearchKeywordRule,
      SearchKeywordSignal,
      SearchEvent,
      SearchSuggestionEvent,
      UserSearchProfile,
      ProductEmbedding,
    ]),
  ],
  providers: [
    SearchService,
    SearchRepository,
    SearchSettingsService,
    SearchSynonymService,
    SearchKeywordService,
    SearchKeywordLearnService,
    SearchSuggestionsService,
    SearchAnalyticsService,
    PersonalizationService,
    RankingEngine,
    RrfEngine,
    VectorSearchSupport,
    EmbeddingService,
    SearchEmbeddingQueueService,
    ...searchQueueProviders,
    SearchResolver,
  ],
  exports: [
    SearchService,
    SearchRepository,
    SearchSettingsService,
    SearchSynonymService,
    SearchKeywordService,
    SearchSuggestionsService,
    SearchAnalyticsService,
    SearchEmbeddingQueueService,
    PersonalizationService,
  ],
})
export class SearchModule {}
