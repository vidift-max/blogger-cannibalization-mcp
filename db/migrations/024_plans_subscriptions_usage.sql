-- Plan entitlements and subscription foundation. Prices and payment provider
-- are intentionally not hard-coded; billing integration is a separate step.
CREATE TABLE IF NOT EXISTS plans (
  plan_key TEXT PRIMARY KEY,
  display_name TEXT NOT NULL,
  max_blogs INTEGER NOT NULL CHECK (max_blogs > 0),
  max_mcp_credentials INTEGER NOT NULL CHECK (max_mcp_credentials > 0),
  max_monthly_mcp_requests INTEGER NOT NULL CHECK (max_monthly_mcp_requests >= 0),
  max_monthly_pagespeed_runs INTEGER NOT NULL CHECK (max_monthly_pagespeed_runs >= 0),
  max_monthly_drafts INTEGER NOT NULL CHECK (max_monthly_drafts >= 0),
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO plans(plan_key,display_name,max_blogs,max_mcp_credentials,max_monthly_mcp_requests,max_monthly_pagespeed_runs,max_monthly_drafts)
VALUES
 ('free','Free',1,1,500,10,20),
 ('starter','Starter',3,2,2000,100,100),
 ('pro','Pro',9,5,10000,500,500),
 ('agency','Agency',25,10,50000,2000,2000),
 ('founder','Founder',9,5,10000,500,500)
ON CONFLICT(plan_key) DO NOTHING;

CREATE TABLE IF NOT EXISTS user_subscriptions (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES app_users(id) ON DELETE CASCADE,
  plan_key TEXT NOT NULL REFERENCES plans(plan_key) ON DELETE RESTRICT,
  status TEXT NOT NULL CHECK (status IN ('trialing','active','past_due','canceled','expired')),
  current_period_start TIMESTAMPTZ NOT NULL DEFAULT now(),
  current_period_end TIMESTAMPTZ,
  cancel_at_period_end BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS user_subscriptions_plan_status_idx
  ON user_subscriptions(plan_key,status);

-- Preserve existing customers' current access; accounts with nine or more
-- connected blogs receive the founder entitlement rather than being downgraded.
INSERT INTO user_subscriptions(user_id,plan_key,status)
SELECT u.id,
       CASE WHEN COUNT(b.id)>=9 THEN 'founder' ELSE 'free' END,
       'active'
FROM app_users u
LEFT JOIN blogs b ON b.user_id=u.id
GROUP BY u.id
ON CONFLICT(user_id) DO NOTHING;

CREATE TABLE IF NOT EXISTS billing_customers (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL UNIQUE REFERENCES app_users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL,
  provider_customer_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(provider,provider_customer_id)
);

CREATE TABLE IF NOT EXISTS subscription_events (
  id BIGSERIAL PRIMARY KEY,
  provider TEXT NOT NULL,
  provider_event_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  signature_verified BOOLEAN NOT NULL DEFAULT FALSE,
  processed_at TIMESTAMPTZ,
  processing_error TEXT,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(provider,provider_event_id)
);

CREATE TABLE IF NOT EXISTS usage_records (
  id BIGSERIAL PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
  metric TEXT NOT NULL,
  period_start DATE NOT NULL,
  quantity BIGINT NOT NULL DEFAULT 0 CHECK (quantity >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(user_id,metric,period_start)
);
CREATE INDEX IF NOT EXISTS usage_records_period_idx
  ON usage_records(user_id,period_start DESC);
