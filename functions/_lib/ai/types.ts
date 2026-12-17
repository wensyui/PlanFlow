import type {
  AiCostStatus,
  AiCurrency,
  AiFeature,
  AiProtocol,
  AiRollupStatus,
  AiTestStatus,
  AiUsageSource,
  AiUsageStatus,
} from '../../../src/lib/ai/types'

export interface AiProviderConfigSummaryRow {
  id: string
  user_id: string
  name: string
  protocol: AiProtocol
  base_url: string
  default_model_id: string
  is_default: boolean
  enabled: boolean
  last_test_status: AiTestStatus
  last_test_at: string | null
  last_test_error: string | null
  last_test_latency_ms: number | null
  api_key_last4: string
  key_updated_at: string
  created_at: string
  updated_at: string
}

export interface AiProviderConfigRow extends AiProviderConfigSummaryRow {
  price_mode?: 'official'|'manual'|'locked'
  locked_edition?: string|null
  api_key_ciphertext: string
  api_key_iv: string
  api_key_version: string
}

export interface AiProviderConfigInsert {
  id: string
  user_id: string
  name: string
  protocol: AiProtocol
  base_url: string
  default_model_id: string
  api_key_ciphertext: string
  api_key_iv: string
  api_key_version: string
  api_key_last4: string
  is_default?: boolean
  enabled?: boolean
}

export interface AiProviderConfigPatch {
  name?: string
  protocol?: AiProtocol
  base_url?: string
  default_model_id?: string
  api_key_ciphertext?: string
  api_key_iv?: string
  api_key_version?: string
  api_key_last4?: string
  key_updated_at?: string
  is_default?: boolean
  enabled?: boolean
  last_test_status?: AiTestStatus
  last_test_at?: string | null
  last_test_error?: string | null
  last_test_latency_ms?: number | null
  updated_at?: string
}

export interface AiModelPricingRow {
  id: string
  user_id: string
  provider_config_id: string
  model: string
  currency: AiCurrency
  input_price_per_million: number
  cached_input_price_per_million: number | null
  output_price_per_million: number
  fx_rate_to_cny: number
  fx_rate_date: string | null
  pricing_version: string
  effective_from: string
  effective_to: string | null
  created_at: string
}

export interface AiModelPricingInsert {
  user_id: string
  provider_config_id: string
  model: string
  currency: AiCurrency
  input_price_per_million: number
  cached_input_price_per_million: number | null
  output_price_per_million: number
  fx_rate_to_cny: number
  fx_rate_date: string | null
  pricing_version: string
  effective_from: string
}

export interface AiUsageEventRow {
  id: string
  user_id: string
  request_id: string
  provider_config_id: string | null
  provider_key: string
  provider_name: string
  protocol: AiProtocol
  model: string
  feature: AiFeature
  status: AiUsageStatus
  input_tokens: number | null
  cached_input_tokens: number | null
  output_tokens: number | null
  total_tokens: number | null
  usage_source: AiUsageSource
  pricing_id: string | null
  pricing_version: string | null
  price_currency: AiCurrency | null
  input_price_per_million: number | null
  cached_input_price_per_million: number | null
  output_price_per_million: number | null
  fx_rate_to_cny: number | null
  input_cost_cny: number | null
  cached_input_cost_cny: number | null
  output_cost_cny: number | null
  total_cost_cny: number | null
  cost_status: AiCostStatus
  latency_ms: number | null
  error_code: string | null
  occurred_at: string
  created_at: string
  voided_at: string | null
  voided_reason: string | null
}

export interface AiUsageEventInsert {
  user_id: string
  request_id: string
  provider_config_id: string | null
  provider_key: string
  provider_name: string
  protocol: AiProtocol
  model: string
  feature: AiFeature
  status: AiUsageStatus
  input_tokens: number | null
  cached_input_tokens: number | null
  output_tokens: number | null
  total_tokens: number | null
  usage_source: AiUsageSource
  pricing_id: string | null
  pricing_version: string | null
  price_currency: AiCurrency | null
  input_price_per_million: number | null
  cached_input_price_per_million: number | null
  output_price_per_million: number | null
  fx_rate_to_cny: number | null
  input_cost_cny: number | null
  cached_input_cost_cny: number | null
  output_cost_cny: number | null
  total_cost_cny: number | null
  cost_status: AiCostStatus
  latency_ms: number | null
  error_code: string | null
  occurred_at: string
}

export interface AiUsageDailyRow {
  user_id: string
  usage_date: string
  provider_key: string
  provider_config_id: string | null
  provider_name: string
  model: string
  feature: AiFeature
  requests: number
  failed_requests: number
  invalid_output_requests: number
  unknown_usage_requests: number
  estimated_usage_requests: number
  manual_usage_requests: number
  unknown_cost_requests: number
  input_tokens: number
  cached_input_tokens: number
  output_tokens: number
  total_tokens: number
  known_cost_cny: number
  generated_at: string
}

export interface AiUsageRollupDayRow {
  usage_date: string
  status: AiRollupStatus
  attempts: number
  source_events: number
  aggregated_rows: number
  cleaned_events: number
  last_error: string | null
  started_at: string | null
  completed_at: string | null
  cleaned_at: string | null
}

export interface AiUsageRollupDayUpsert {
  usage_date: string
  status: AiRollupStatus
  attempts?: number
  source_events?: number
  aggregated_rows?: number
  cleaned_events?: number
  last_error?: string | null
  started_at?: string | null
  completed_at?: string | null
  cleaned_at?: string | null
}
