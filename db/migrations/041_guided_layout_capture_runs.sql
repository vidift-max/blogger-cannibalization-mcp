-- Central, tenant-scoped Layout inspection runs. Never auto-applied.
-- Legacy captures remain NULL-run and are never silently attached to new runs.
CREATE TABLE IF NOT EXISTS guided_layout_capture_runs (
 id UUID PRIMARY KEY,
 user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 blog_id BIGINT NOT NULL,
 architecture_fingerprint CHAR(64) NOT NULL CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}
 status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 completed_at TIMESTAMPTZ,
 CONSTRAINT guided_layout_capture_runs_blog_owner_fk FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
 CONSTRAINT guided_layout_capture_runs_state_check CHECK ((status='active' AND completed_at IS NULL) OR (status='completed' AND completed_at IS NOT NULL)),
 CONSTRAINT guided_layout_capture_runs_id_owner_blog_unique UNIQUE (id,user_id,blog_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_capture_runs_one_active_fingerprint
 ON guided_layout_capture_runs(user_id,blog_id,architecture_fingerprint) WHERE status='active';
CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_capture_runs_source_run_unique
 ON guided_layout_capture_runs(user_id,blog_id,source_capture_run_id) WHERE source_capture_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS guided_layout_capture_runs_blog_history_idx
 ON guided_layout_capture_runs(user_id,blog_id,created_at DESC);

ALTER TABLE guided_layout_captures ADD COLUMN IF NOT EXISTS capture_run_id UUID;
ALTER TABLE guided_layout_capture_reservations ADD COLUMN IF NOT EXISTS capture_run_id UUID;

DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='guided_layout_captures_run_owner_fk' AND conrelid='guided_layout_captures'::regclass) THEN
  ALTER TABLE guided_layout_captures ADD CONSTRAINT guided_layout_captures_run_owner_fk
   FOREIGN KEY (capture_run_id,user_id,blog_id) REFERENCES guided_layout_capture_runs(id,user_id,blog_id) ON DELETE CASCADE;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='guided_layout_capture_reservations_run_owner_fk' AND conrelid='guided_layout_capture_reservations'::regclass) THEN
  ALTER TABLE guided_layout_capture_reservations ADD CONSTRAINT guided_layout_capture_reservations_run_owner_fk
   FOREIGN KEY (capture_run_id,user_id,blog_id) REFERENCES guided_layout_capture_runs(id,user_id,blog_id) ON DELETE CASCADE;
 END IF;
END $$;

ALTER TABLE guided_layout_captures DROP CONSTRAINT IF EXISTS guided_layout_captures_no_duplicate_hash;
ALTER TABLE guided_layout_captures DROP CONSTRAINT IF EXISTS guided_layout_captures_mission_order_unique;
ALTER TABLE guided_layout_capture_reservations DROP CONSTRAINT IF EXISTS guided_layout_capture_reservations_no_duplicate_hash;
ALTER TABLE guided_layout_capture_reservations DROP CONSTRAINT IF EXISTS guided_layout_capture_reservations_mission_order_unique;

CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_captures_run_no_duplicate_hash
 ON guided_layout_captures(user_id,blog_id,capture_run_id,sha256) WHERE capture_run_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_captures_run_mission_order_unique
 ON guided_layout_captures(user_id,blog_id,capture_run_id,mission_id,capture_order) WHERE capture_run_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_capture_reservations_run_no_duplicate_hash
 ON guided_layout_capture_reservations(user_id,blog_id,capture_run_id,sha256) WHERE capture_run_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_capture_reservations_run_mission_order_unique
 ON guided_layout_capture_reservations(user_id,blog_id,capture_run_id,mission_id,capture_order) WHERE capture_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS guided_layout_captures_run_mission_idx
 ON guided_layout_captures(user_id,blog_id,capture_run_id,mission_id,capture_order)
 WHERE status='ready' AND capture_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS guided_layout_capture_reservations_run_idx
 ON guided_layout_capture_reservations(user_id,blog_id,capture_run_id,created_at)
 WHERE capture_run_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS guided_layout_capture_run_progress (
 user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 blog_id BIGINT NOT NULL,
 capture_run_id UUID NOT NULL,
 mission_id TEXT NOT NULL CHECK (char_length(mission_id) BETWEEN 1 AND 120),
 architecture_fingerprint CHAR(64) NOT NULL CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}$'),
 evidence JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence)='object'),
 next_index INTEGER NOT NULL DEFAULT 0 CHECK (next_index BETWEEN 0 AND 30),
 completed_at TIMESTAMPTZ,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id,blog_id,capture_run_id,mission_id),
 CONSTRAINT guided_layout_capture_run_progress_blog_owner_fk FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
 CONSTRAINT guided_layout_capture_run_progress_run_owner_fk FOREIGN KEY (capture_run_id,user_id,blog_id)
  REFERENCES guided_layout_capture_runs(id,user_id,blog_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS guided_layout_capture_run_progress_run_idx
 ON guided_layout_capture_run_progress(user_id,blog_id,capture_run_id,updated_at DESC);
),
 source_capture_run_id UUID,
 status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','completed')),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 completed_at TIMESTAMPTZ,
 CONSTRAINT guided_layout_capture_runs_blog_owner_fk FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
 CONSTRAINT guided_layout_capture_runs_state_check CHECK ((status='active' AND completed_at IS NULL) OR (status='completed' AND completed_at IS NOT NULL)),
 CONSTRAINT guided_layout_capture_runs_id_owner_blog_unique UNIQUE (id,user_id,blog_id)
);
CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_capture_runs_one_active_fingerprint
 ON guided_layout_capture_runs(user_id,blog_id,architecture_fingerprint) WHERE status='active';
CREATE INDEX IF NOT EXISTS guided_layout_capture_runs_blog_history_idx
 ON guided_layout_capture_runs(user_id,blog_id,created_at DESC);

ALTER TABLE guided_layout_captures ADD COLUMN IF NOT EXISTS capture_run_id UUID;
ALTER TABLE guided_layout_capture_reservations ADD COLUMN IF NOT EXISTS capture_run_id UUID;

DO $$
BEGIN
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='guided_layout_captures_run_owner_fk' AND conrelid='guided_layout_captures'::regclass) THEN
  ALTER TABLE guided_layout_captures ADD CONSTRAINT guided_layout_captures_run_owner_fk
   FOREIGN KEY (capture_run_id,user_id,blog_id) REFERENCES guided_layout_capture_runs(id,user_id,blog_id) ON DELETE CASCADE;
 END IF;
 IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname='guided_layout_capture_reservations_run_owner_fk' AND conrelid='guided_layout_capture_reservations'::regclass) THEN
  ALTER TABLE guided_layout_capture_reservations ADD CONSTRAINT guided_layout_capture_reservations_run_owner_fk
   FOREIGN KEY (capture_run_id,user_id,blog_id) REFERENCES guided_layout_capture_runs(id,user_id,blog_id) ON DELETE CASCADE;
 END IF;
END $$;

ALTER TABLE guided_layout_captures DROP CONSTRAINT IF EXISTS guided_layout_captures_no_duplicate_hash;
ALTER TABLE guided_layout_captures DROP CONSTRAINT IF EXISTS guided_layout_captures_mission_order_unique;
ALTER TABLE guided_layout_capture_reservations DROP CONSTRAINT IF EXISTS guided_layout_capture_reservations_no_duplicate_hash;
ALTER TABLE guided_layout_capture_reservations DROP CONSTRAINT IF EXISTS guided_layout_capture_reservations_mission_order_unique;

CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_captures_run_no_duplicate_hash
 ON guided_layout_captures(user_id,blog_id,capture_run_id,sha256) WHERE capture_run_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_captures_run_mission_order_unique
 ON guided_layout_captures(user_id,blog_id,capture_run_id,mission_id,capture_order) WHERE capture_run_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_capture_reservations_run_no_duplicate_hash
 ON guided_layout_capture_reservations(user_id,blog_id,capture_run_id,sha256) WHERE capture_run_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS guided_layout_capture_reservations_run_mission_order_unique
 ON guided_layout_capture_reservations(user_id,blog_id,capture_run_id,mission_id,capture_order) WHERE capture_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS guided_layout_captures_run_mission_idx
 ON guided_layout_captures(user_id,blog_id,capture_run_id,mission_id,capture_order)
 WHERE status='ready' AND capture_run_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS guided_layout_capture_reservations_run_idx
 ON guided_layout_capture_reservations(user_id,blog_id,capture_run_id,created_at)
 WHERE capture_run_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS guided_layout_capture_run_progress (
 user_id BIGINT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
 blog_id BIGINT NOT NULL,
 capture_run_id UUID NOT NULL,
 mission_id TEXT NOT NULL CHECK (char_length(mission_id) BETWEEN 1 AND 120),
 architecture_fingerprint CHAR(64) NOT NULL CHECK (architecture_fingerprint ~ '^[a-f0-9]{64}$'),
 evidence JSONB NOT NULL DEFAULT '{}'::jsonb CHECK (jsonb_typeof(evidence)='object'),
 next_index INTEGER NOT NULL DEFAULT 0 CHECK (next_index BETWEEN 0 AND 30),
 completed_at TIMESTAMPTZ,
 updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY (user_id,blog_id,capture_run_id,mission_id),
 CONSTRAINT guided_layout_capture_run_progress_blog_owner_fk FOREIGN KEY (blog_id,user_id) REFERENCES blogs(id,user_id) ON DELETE CASCADE,
 CONSTRAINT guided_layout_capture_run_progress_run_owner_fk FOREIGN KEY (capture_run_id,user_id,blog_id)
  REFERENCES guided_layout_capture_runs(id,user_id,blog_id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS guided_layout_capture_run_progress_run_idx
 ON guided_layout_capture_run_progress(user_id,blog_id,capture_run_id,updated_at DESC);


-- Existing rows may remain legacy NULL-run, but all new writes must identify a run.
-- This also makes a migration-before-deploy rollout fail closed on the older API.
CREATE OR REPLACE FUNCTION enforce_guided_layout_capture_run_required()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
 run_fingerprint CHAR(64);
BEGIN
 IF NEW.capture_run_id IS NULL THEN
  RAISE EXCEPTION 'guided_layout_capture_run_required'
   USING ERRCODE='23514', CONSTRAINT='guided_layout_capture_run_required';
 END IF;
 SELECT architecture_fingerprint INTO run_fingerprint
 FROM guided_layout_capture_runs
 WHERE id=NEW.capture_run_id AND user_id=NEW.user_id AND blog_id=NEW.blog_id;
 IF NOT FOUND THEN
  RAISE EXCEPTION 'guided_layout_capture_run_owner_mismatch'
   USING ERRCODE='23503', CONSTRAINT='guided_layout_capture_run_owner_mismatch';
 END IF;
 IF NEW.architecture_fingerprint IS DISTINCT FROM run_fingerprint THEN
  RAISE EXCEPTION 'guided_layout_capture_run_fingerprint_mismatch'
   USING ERRCODE='23514', CONSTRAINT='guided_layout_capture_run_fingerprint_mismatch';
 END IF;
 RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS guided_layout_captures_require_run ON guided_layout_captures;
CREATE TRIGGER guided_layout_captures_require_run
 BEFORE INSERT OR UPDATE OF capture_run_id,architecture_fingerprint ON guided_layout_captures
 FOR EACH ROW EXECUTE FUNCTION enforce_guided_layout_capture_run_required();

DROP TRIGGER IF EXISTS guided_layout_capture_reservations_require_run ON guided_layout_capture_reservations;
CREATE TRIGGER guided_layout_capture_reservations_require_run
 BEFORE INSERT OR UPDATE OF capture_run_id,architecture_fingerprint ON guided_layout_capture_reservations
 FOR EACH ROW EXECUTE FUNCTION enforce_guided_layout_capture_run_required();

DROP TRIGGER IF EXISTS guided_layout_capture_run_progress_require_run ON guided_layout_capture_run_progress;
CREATE TRIGGER guided_layout_capture_run_progress_require_run
 BEFORE INSERT OR UPDATE OF capture_run_id,architecture_fingerprint ON guided_layout_capture_run_progress
 FOR EACH ROW EXECUTE FUNCTION enforce_guided_layout_capture_run_required();
