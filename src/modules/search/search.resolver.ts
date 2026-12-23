import { Args, Context, Int, Mutation, Query, Resolver } from '@nestjs/graphql';
import { UseGuards } from '@nestjs/common';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { RolesGuard } from '../auth/guards/roles.guard';
import { CurrentUser, Public, Roles, RequireAdminPermission } from '../../common/decorators';
import { SearchAnalyticsService } from './search-analytics.service';
import { SearchRepository } from './search.repository';
import { SearchSettingsService } from './search-settings.service';
import { SearchSuggestionsService } from './search-suggestions.service';
import { SearchSynonymService } from './search-synonym.service';
import { SearchKeywordService } from './search-keyword.service';
import { SearchKeywordLearnService } from './search-keyword-learn.service';
import {
  CreateSearchKeywordRuleInput,
  CreateSearchSynonymInput,
  ProductSearchKeywordsType,
  RecordSearchKeywordSignalInput,
  RecordSearchKeywordSignalResultType,
  ReapplySearchKeywordsResultType,
  SearchAnalyticsQueryRowType,
  SearchAnalyticsSummaryType,
  SearchKeywordRuleType,
  SearchRankingWeightsType,
  SearchSuggestionCtrRowType,
  SearchSuggestionsPayloadType,
  SearchSynonymType,
  UpdateSearchKeywordRuleInput,
  UpdateSearchRankingWeightsInput,
  UpdateSearchSynonymInput,
} from './search.inputs';
import type { SearchRankingWeights } from './search.types';
import { AuditLogsService } from '../audit-logs/audit-logs.service';
import { AuditAction, AuditResourceType } from '../audit-logs/audit-log.constants';
import { getAuditRequestContext } from '../audit-logs/audit-request-context';
import { AuditActorType } from '../../database/entities/audit-log.entity';
import type { GraphqlContext } from '../../graphql/loaders/graphql-context.types';

@Resolver()
export class SearchResolver {
  constructor(
    private readonly searchSettingsService: SearchSettingsService,
    private readonly searchSuggestionsService: SearchSuggestionsService,
    private readonly searchSynonymService: SearchSynonymService,
    private readonly searchKeywordService: SearchKeywordService,
    private readonly searchKeywordLearnService: SearchKeywordLearnService,
    private readonly searchAnalyticsService: SearchAnalyticsService,
    private readonly searchRepository: SearchRepository,
    private readonly auditLogsService: AuditLogsService,
  ) {}

  @Mutation(() => RecordSearchKeywordSignalResultType)
  @Public()
  async recordSearchKeywordSignal(
    @Args('input') input: RecordSearchKeywordSignalInput,
  ): Promise<RecordSearchKeywordSignalResultType> {
    return this.searchKeywordLearnService.recordSignal({
      productId: input.productId,
      query: input.query,
      sessionId: input.sessionId,
      source: input.source as 'product_view' | 'add_to_cart' | 'zero_result_followup',
    });
  }

  @Query(() => SearchSuggestionsPayloadType)
  @Public()
  async searchSuggestions(
    @Args('query') query: string,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 10 }) limit?: number,
    @Args('sessionId', { nullable: true }) sessionId?: string,
  ): Promise<SearchSuggestionsPayloadType> {
    const payload = await this.searchSuggestionsService.getSuggestions(query, limit, sessionId);

    this.searchAnalyticsService.recordSuggestionEvent({
      queryPrefix: query.trim().slice(0, 200),
      sessionId,
      clicked: false,
    });

    return payload;
  }

  @Query(() => [String])
  @Public()
  async searchRecoverySuggestions(@Args('query') query: string): Promise<string[]> {
    const analyticsSuggestions = await this.searchAnalyticsService.suggestRecoveryQueries(query, 5);
    if (analyticsSuggestions.length > 0) {
      return analyticsSuggestions;
    }

    return this.searchRepository.suggestFuzzyQueries(query, 5);
  }

  @Query(() => SearchRankingWeightsType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async searchRankingWeights(): Promise<SearchRankingWeightsType> {
    const weights = await this.searchSettingsService.getRankingWeights();
    return this.mapWeights(weights);
  }

  @Mutation(() => SearchRankingWeightsType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async updateSearchRankingWeights(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('input') input: UpdateSearchRankingWeightsInput,
    @Context() context?: GraphqlContext,
  ): Promise<SearchRankingWeightsType> {
    const weights = await this.searchSettingsService.updateRankingWeights(input);
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.SEARCH_RANKING_WEIGHTS_UPDATED,
      resourceType: AuditResourceType.SEARCH,
      resourceId: null,
      metadata: { settingsKey: 'search.ranking_weights' },
      ...getAuditRequestContext(context?.req),
    });
    return this.mapWeights(weights);
  }

  @Query(() => [SearchSynonymType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async searchSynonyms(): Promise<SearchSynonymType[]> {
    const rows = await this.searchSynonymService.findAll();
    return rows.map((row) => this.mapSynonym(row));
  }

  @Mutation(() => SearchSynonymType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async createSearchSynonym(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('input') input: CreateSearchSynonymInput,
    @Context() context?: GraphqlContext,
  ): Promise<SearchSynonymType> {
    const row = await this.searchSynonymService.create(input);
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.SEARCH_SYNONYM_CREATED,
      resourceType: AuditResourceType.SEARCH,
      resourceId: row.id,
      metadata: { terms: row.terms },
      ...getAuditRequestContext(context?.req),
    });
    return this.mapSynonym(row);
  }

  @Mutation(() => SearchSynonymType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async updateSearchSynonym(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('id') id: string,
    @Args('input') input: UpdateSearchSynonymInput,
    @Context() context?: GraphqlContext,
  ): Promise<SearchSynonymType> {
    const row = await this.searchSynonymService.update(id, input);
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.SEARCH_SYNONYM_UPDATED,
      resourceType: AuditResourceType.SEARCH,
      resourceId: row.id,
      metadata: { terms: row.terms },
      ...getAuditRequestContext(context?.req),
    });
    return this.mapSynonym(row);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async deleteSearchSynonym(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('id') id: string,
    @Context() context?: GraphqlContext,
  ): Promise<boolean> {
    const result = await this.searchSynonymService.delete(id);
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.SEARCH_SYNONYM_DELETED,
      resourceType: AuditResourceType.SEARCH,
      resourceId: id,
      ...getAuditRequestContext(context?.req),
    });
    return result;
  }

  @Query(() => [SearchKeywordRuleType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async searchKeywordRules(): Promise<SearchKeywordRuleType[]> {
    const rows = await this.searchKeywordService.findAll();
    return rows.map((row) => this.mapKeywordRule(row));
  }

  @Mutation(() => SearchKeywordRuleType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async createSearchKeywordRule(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('input') input: CreateSearchKeywordRuleInput,
    @Context() context?: GraphqlContext,
  ): Promise<SearchKeywordRuleType> {
    const row = await this.searchKeywordService.create(input);
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.SEARCH_KEYWORD_RULE_CREATED,
      resourceType: AuditResourceType.SEARCH,
      resourceId: row.id,
      metadata: { keyword: row.keyword },
      ...getAuditRequestContext(context?.req),
    });
    return this.mapKeywordRule(row);
  }

  @Mutation(() => SearchKeywordRuleType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async updateSearchKeywordRule(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('id') id: string,
    @Args('input') input: UpdateSearchKeywordRuleInput,
    @Context() context?: GraphqlContext,
  ): Promise<SearchKeywordRuleType> {
    const row = await this.searchKeywordService.update(id, input);
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.SEARCH_KEYWORD_RULE_UPDATED,
      resourceType: AuditResourceType.SEARCH,
      resourceId: row.id,
      metadata: { keyword: row.keyword },
      ...getAuditRequestContext(context?.req),
    });
    return this.mapKeywordRule(row);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async deleteSearchKeywordRule(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('id') id: string,
    @Context() context?: GraphqlContext,
  ): Promise<boolean> {
    const result = await this.searchKeywordService.delete(id);
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.SEARCH_KEYWORD_RULE_DELETED,
      resourceType: AuditResourceType.SEARCH,
      resourceId: id,
      ...getAuditRequestContext(context?.req),
    });
    return result;
  }

  @Query(() => ProductSearchKeywordsType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async productSearchKeywords(
    @Args('productId') productId: string,
  ): Promise<ProductSearchKeywordsType> {
    return this.searchKeywordService.getProductKeywords(productId);
  }

  @Query(() => [ProductSearchKeywordsType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async adminProductSearchKeywordLookup(
    @Args('query') query: string,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 20 }) limit?: number,
  ): Promise<ProductSearchKeywordsType[]> {
    return this.searchKeywordService.searchProductsForKeywordAdmin(query, limit);
  }

  @Mutation(() => ProductSearchKeywordsType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async updateProductSearchKeywords(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Args('productId') productId: string,
    @Args('keywords', { type: () => [String] }) keywords: string[],
    @Context() context?: GraphqlContext,
  ): Promise<ProductSearchKeywordsType> {
    const row = await this.searchKeywordService.applyManualKeywords(productId, keywords);
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.SEARCH_PRODUCT_KEYWORDS_UPDATED,
      resourceType: AuditResourceType.SEARCH,
      resourceId: productId,
      metadata: { keywords: row.searchKeywords },
      ...getAuditRequestContext(context?.req),
    });
    return row;
  }

  @Mutation(() => ReapplySearchKeywordsResultType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async reapplySearchKeywords(
    @CurrentUser('id') adminId: string,
    @CurrentUser('email') adminEmail: string | undefined,
    @Context() context?: GraphqlContext,
  ): Promise<ReapplySearchKeywordsResultType> {
    const result = await this.searchKeywordService.reapplyAll();
    await this.auditLogsService.log({
      actorType: AuditActorType.ADMIN,
      actorId: adminId,
      actorLabel: adminEmail ?? null,
      action: AuditAction.SEARCH_KEYWORDS_REAPPLIED,
      resourceType: AuditResourceType.SEARCH,
      resourceId: null,
      metadata: { updated: result.updated },
      ...getAuditRequestContext(context?.req),
    });
    return result;
  }

  @Query(() => SearchAnalyticsSummaryType)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async searchAnalyticsSummary(
    @Args('fromDate', { nullable: true }) fromDate?: Date,
    @Args('toDate', { nullable: true }) toDate?: Date,
  ): Promise<SearchAnalyticsSummaryType> {
    return this.searchAnalyticsService.getSummary(fromDate, toDate);
  }

  @Query(() => [SearchAnalyticsQueryRowType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async searchAnalyticsTopQueries(
    @Args('fromDate', { nullable: true }) fromDate?: Date,
    @Args('toDate', { nullable: true }) toDate?: Date,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 50 }) limit?: number,
  ): Promise<SearchAnalyticsQueryRowType[]> {
    return this.searchAnalyticsService.getTopQueries(fromDate, toDate, limit);
  }

  @Query(() => [SearchAnalyticsQueryRowType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async searchAnalyticsZeroResultQueries(
    @Args('fromDate', { nullable: true }) fromDate?: Date,
    @Args('toDate', { nullable: true }) toDate?: Date,
    @Args('limit', { type: () => Int, nullable: true, defaultValue: 50 }) limit?: number,
  ): Promise<SearchAnalyticsQueryRowType[]> {
    return this.searchAnalyticsService.getZeroResultQueries(fromDate, toDate, limit);
  }

  @Query(() => [SearchSuggestionCtrRowType])
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async searchAnalyticsSuggestionCtr(
    @Args('fromDate', { nullable: true }) fromDate?: Date,
    @Args('toDate', { nullable: true }) toDate?: Date,
  ): Promise<SearchSuggestionCtrRowType[]> {
    return this.searchAnalyticsService.getSuggestionCtrByPrefix(fromDate, toDate);
  }

  @Query(() => String)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.read')
  async exportSearchAnalyticsCsv(
    @Args('fromDate', { nullable: true }) fromDate?: Date,
    @Args('toDate', { nullable: true }) toDate?: Date,
  ): Promise<string> {
    return this.searchAnalyticsService.exportCsv(fromDate, toDate);
  }

  @Mutation(() => Boolean)
  @UseGuards(JwtAuthGuard, RolesGuard)
  @Roles('admin', 'admin_staff')
  @RequireAdminPermission('admin.search.write')
  async resetSearchAnalytics(): Promise<boolean> {
    await this.searchAnalyticsService.resetAll();
    return true;
  }

  private mapWeights(weights: SearchRankingWeights): SearchRankingWeightsType {
    return {
      text: weights.text,
      prefixBoost: weights.prefixBoost,
      soldCount: weights.soldCount,
      averageRating: weights.averageRating,
      reviewCount: weights.reviewCount,
      personalizationCap: weights.personalizationCap,
      trigramFallbackThreshold: weights.trigramFallbackThreshold,
      trigramMinSimilarity: weights.trigramMinSimilarity,
      rrfK: weights.rrfK,
    };
  }

  private mapSynonym(row: {
    id: string;
    terms: string[];
    expansion: string;
    isActive: boolean;
    updatedAt: Date;
  }): SearchSynonymType {
    return {
      id: row.id,
      terms: row.terms,
      expansion: row.expansion,
      isActive: row.isActive,
      updatedAt: row.updatedAt,
    };
  }

  private mapKeywordRule(row: {
    id: string;
    keyword: string;
    matchTerms: string[];
    isActive: boolean;
    updatedAt: Date;
  }): SearchKeywordRuleType {
    return {
      id: row.id,
      keyword: row.keyword,
      matchTerms: row.matchTerms,
      isActive: row.isActive,
      updatedAt: row.updatedAt,
    };
  }
}
