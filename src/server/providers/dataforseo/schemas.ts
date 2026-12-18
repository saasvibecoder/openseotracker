import { z } from 'zod';

/**
 * DataForSEO API v3 response schemas (permissive where the API is).
 * See docs/DATAFORSEO.md for endpoint semantics. Missing optional metrics
 * must survive as null — schemas never default numbers to zero.
 */

export const monthlySearchSchema = z.object({
  year: z.number(),
  month: z.number(),
  search_volume: z.number().nullable().optional(),
});

export const keywordInfoSchema = z.object({
  search_volume: z.number().nullable().optional(),
  competition: z.number().nullable().optional(),
  competition_level: z.string().nullable().optional(),
  cpc: z.number().nullable().optional(),
  monthly_searches: z.array(monthlySearchSchema).nullable().optional(),
});

export const searchIntentInfoSchema = z
  .object({
    main_intent: z.string().nullable().optional(),
    last_updated_time: z.string().nullable().optional(),
  })
  .partial()
  .optional();

/** Labs keyword items wrap metrics under `keyword_info`; Ads endpoints are flat. */
export const keywordItemSchema = z.object({
  keyword: z.string(),
  location_code: z.number().optional(),
  language_code: z.union([z.string(), z.number()]).optional(),
  keyword_info: keywordInfoSchema.optional(),
  search_volume: z.number().nullable().optional(),
  competition: z.number().nullable().optional(),
  competition_level: z.string().nullable().optional(),
  cpc: z.number().nullable().optional(),
  monthly_searches: z.array(monthlySearchSchema).nullable().optional(),
  search_intent_info: searchIntentInfoSchema,
  keyword_properties: z
    .object({
      keyword_difficulty: z.number().nullable().optional(),
      last_updated_time: z.string().nullable().optional(),
    })
    .partial()
    .optional(),
});

export const serpItemSchema = z.object({
  type: z.string(),
  rank_group: z.number().optional(),
  rank_absolute: z.number().optional(),
  position: z.string().optional(),
  title: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  domain: z.string().nullable().optional(),
  description: z.string().nullable().optional(),
  displayed_url: z.string().nullable().optional(),
  breadcrumb: z.string().nullable().optional(),
  main_domain: z.string().nullable().optional(),
});

export const serpResultSchema = z.object({
  keyword: z.string().nullable().optional(),
  location_code: z.number().nullable().optional(),
  language_code: z.union([z.string(), z.number()]).nullable().optional(),
  device: z.string().nullable().optional(),
  datetime: z.string().nullable().optional(),
  se_results_count: z.number().nullable().optional(),
  items: z.array(serpItemSchema).nullable().optional(),
});

export const taskSchema = z.object({
  id: z.string().nullable().optional(),
  status_code: z.number().nullable().optional(),
  status_message: z.string().nullable().optional(),
  cost: z.number().nullable().optional(),
  result_count: z.number().nullable().optional(),
  result: z.array(z.unknown()).nullable().optional(),
});

export const apiEnvelopeSchema = z.object({
  status_code: z.number().nullable().optional(),
  status_message: z.string().nullable().optional(),
  cost: z.number().nullable().optional(),
  tasks_count: z.number().nullable().optional(),
  tasks_error: z.number().nullable().optional(),
  tasks: z.array(taskSchema).nullable().optional(),
});

export type MonthlySearchRaw = z.infer<typeof monthlySearchSchema>;
export type KeywordItemRaw = z.infer<typeof keywordItemSchema>;
export type SerpItemRaw = z.infer<typeof serpItemSchema>;
export type SerpResultRaw = z.infer<typeof serpResultSchema>;
export type TaskRaw = z.infer<typeof taskSchema>;
export type ApiEnvelope = z.infer<typeof apiEnvelopeSchema>;

// ---------------------------------------------------------------------------
// DataForSEO Labs — competitor analysis (Phase 4)
// Permissive: optional metrics stay null, never defaulted to zero.
// ---------------------------------------------------------------------------

export const labsMetricsSchema = z
  .object({
    organic: z
      .object({
        count: z.number().nullable().optional(),
        etv: z.number().nullable().optional(),
        pos_1: z.number().nullable().optional(),
        pos_2_3: z.number().nullable().optional(),
        pos_4_10: z.number().nullable().optional(),
        pos_11_20: z.number().nullable().optional(),
        pos_21_30: z.number().nullable().optional(),
        pos_31_40: z.number().nullable().optional(),
        pos_41_51: z.number().nullable().optional(),
        pos_51_60: z.number().nullable().optional(),
        pos_61_70: z.number().nullable().optional(),
        pos_71_80: z.number().nullable().optional(),
        pos_81_90: z.number().nullable().optional(),
        pos_91_100: z.number().nullable().optional(),
      })
      .partial()
      .optional(),
    paid: z
      .object({
        count: z.number().nullable().optional(),
        etv: z.number().nullable().optional(),
        cost: z.number().nullable().optional(),
      })
      .partial()
      .optional(),
  })
  .partial()
  .optional();

export const competitorsDomainItemSchema = z.object({
  domain: z.string(),
  metrics: labsMetricsSchema,
});

export const rankedKeywordsItemSchema = z.object({
  keyword: z.string(),
  keyword_info: keywordInfoSchema.optional(),
  search_intent_info: searchIntentInfoSchema,
  metrics: z
    .object({
      organic: z
        .object({
          position: z.number().nullable().optional(),
          url: z.string().nullable().optional(),
          etv: z.number().nullable().optional(),
        })
        .partial()
        .optional(),
    })
    .partial()
    .optional(),
});

export const domainIntersectionItemSchema = z.object({
  keyword: z.string(),
  keyword_info: keywordInfoSchema.optional(),
  search_intent_info: searchIntentInfoSchema,
  metrics_1: z
    .object({
      organic: z
        .object({
          position: z.number().nullable().optional(),
          url: z.string().nullable().optional(),
        })
        .partial()
        .optional(),
    })
    .partial()
    .optional(),
  metrics_2: z
    .object({
      organic: z
        .object({
          position: z.number().nullable().optional(),
          url: z.string().nullable().optional(),
        })
        .partial()
        .optional(),
    })
    .partial()
    .optional(),
});

export const domainRankOverviewResultSchema = z.object({
  metrics: labsMetricsSchema,
});

export const historicalRankOverviewItemSchema = z.object({
  year: z.number(),
  month: z.number(),
  metrics: labsMetricsSchema,
});

export const serpCompetitorsItemSchema = z.object({
  domain: z.string(),
  metrics: labsMetricsSchema,
});
