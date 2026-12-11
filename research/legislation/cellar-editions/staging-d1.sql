-- Non-production normalized observation staging only. No public activation.
-- Content records are deduplicated independently of publisher observation time.
CREATE TABLE IF NOT EXISTS legislative_staging_content (
  content_sha256 TEXT PRIMARY KEY CHECK(length(content_sha256)=64 AND content_sha256 NOT GLOB '*[^0-9a-f]*'),
  source_id TEXT NOT NULL CHECK(source_id='eu-cellar-metadata'),
  celex TEXT NOT NULL,
  payload TEXT NOT NULL CHECK(length(payload)<=65536 AND json_valid(payload)),
  CHECK(json_extract(payload,'$.celex')=celex)
);
CREATE TABLE IF NOT EXISTS legislative_staging_editions (
  edition_sha256 TEXT PRIMARY KEY CHECK(length(edition_sha256)=64 AND edition_sha256 NOT GLOB '*[^0-9a-f]*'),
  source_id TEXT NOT NULL CHECK(source_id='eu-cellar-metadata'),
  capture_kind TEXT NOT NULL CHECK(capture_kind='normalized_audit_log'),
  revision TEXT NOT NULL CHECK(length(revision)=40),
  normalizer_blob TEXT NOT NULL CHECK(length(normalizer_blob)=40),
  run_id INTEGER NOT NULL,
  job_id INTEGER NOT NULL,
  record_count INTEGER NOT NULL CHECK(record_count=3),
  observed_start TEXT NOT NULL,
  observed_end TEXT NOT NULL CHECK(observed_end>=observed_start),
  rights_policy TEXT NOT NULL CHECK(rights_policy='https://op.europa.eu/en/web/cellar/legal-notice'),
  license TEXT NOT NULL CHECK(license='CC0-1.0'),
  activation_eligible INTEGER NOT NULL DEFAULT 0 CHECK(activation_eligible=0)
);
CREATE TABLE IF NOT EXISTS legislative_staging_members (
  edition_sha256 TEXT NOT NULL REFERENCES legislative_staging_editions(edition_sha256),
  ordinal INTEGER NOT NULL CHECK(ordinal>=0 AND ordinal<3),
  celex TEXT NOT NULL,
  content_sha256 TEXT NOT NULL REFERENCES legislative_staging_content(content_sha256),
  raw_sha256 TEXT NOT NULL CHECK(length(raw_sha256)=64 AND raw_sha256 NOT GLOB '*[^0-9a-f]*'),
  observed_at TEXT NOT NULL,
  PRIMARY KEY(edition_sha256,ordinal),
  UNIQUE(edition_sha256,celex)
);
CREATE TABLE IF NOT EXISTS legislative_staging_quarantine (
  channel TEXT NOT NULL CHECK(channel='verification-only'),
  edition_sha256 TEXT NOT NULL CHECK(length(edition_sha256)=64),
  reason TEXT NOT NULL CHECK(reason IN ('missing_candidate','digest_mismatch','scope_mismatch')),
  recorded_at TEXT NOT NULL,
  PRIMARY KEY(channel,edition_sha256)
);
CREATE TABLE IF NOT EXISTS legislative_staging_selection (
  channel TEXT PRIMARY KEY CHECK(channel='verification-only'),
  edition_sha256 TEXT NOT NULL REFERENCES legislative_staging_editions(edition_sha256),
  generation INTEGER NOT NULL CHECK(generation>=1),
  operation TEXT NOT NULL CHECK(operation IN ('initial','refresh','rollback')),
  selected_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS legislative_staging_selection_events (
  channel TEXT NOT NULL,
  generation INTEGER NOT NULL,
  edition_sha256 TEXT NOT NULL REFERENCES legislative_staging_editions(edition_sha256),
  operation TEXT NOT NULL,
  selected_at TEXT NOT NULL,
  PRIMARY KEY(channel,generation)
);
CREATE TRIGGER IF NOT EXISTS legislative_staging_content_immutable
BEFORE UPDATE ON legislative_staging_content
BEGIN SELECT RAISE(ABORT,'immutable content'); END;
CREATE TRIGGER IF NOT EXISTS legislative_staging_editions_immutable
BEFORE UPDATE ON legislative_staging_editions
BEGIN SELECT RAISE(ABORT,'immutable edition'); END;
CREATE TRIGGER IF NOT EXISTS legislative_staging_members_immutable
BEFORE UPDATE ON legislative_staging_members
BEGIN SELECT RAISE(ABORT,'immutable member'); END;
CREATE TRIGGER IF NOT EXISTS legislative_staging_selection_initial
BEFORE INSERT ON legislative_staging_selection
WHEN NEW.generation<>1 OR NEW.operation<>'initial'
  OR (SELECT COUNT(*) FROM legislative_staging_members WHERE edition_sha256=NEW.edition_sha256)<>3
  OR EXISTS(SELECT 1 FROM legislative_staging_quarantine WHERE channel=NEW.channel AND edition_sha256=NEW.edition_sha256)
BEGIN SELECT RAISE(ABORT,'invalid initial selection'); END;
CREATE TRIGGER IF NOT EXISTS legislative_staging_selection_guard
BEFORE UPDATE ON legislative_staging_selection
WHEN NEW.channel<>OLD.channel OR NEW.generation<>OLD.generation+1
  OR NEW.edition_sha256=OLD.edition_sha256 OR NEW.selected_at<OLD.selected_at
  OR NEW.operation='initial'
  OR (SELECT COUNT(*) FROM legislative_staging_members WHERE edition_sha256=NEW.edition_sha256)<>3
  OR EXISTS(SELECT 1 FROM legislative_staging_quarantine WHERE channel=NEW.channel AND edition_sha256=NEW.edition_sha256)
  OR (NEW.operation='refresh' AND
      (SELECT observed_start FROM legislative_staging_editions WHERE edition_sha256=NEW.edition_sha256)
      <= (SELECT observed_end FROM legislative_staging_editions WHERE edition_sha256=OLD.edition_sha256))
  OR (NEW.operation='rollback' AND NOT EXISTS(
      SELECT 1 FROM legislative_staging_selection_events WHERE channel=NEW.channel AND edition_sha256=NEW.edition_sha256))
BEGIN SELECT RAISE(ABORT,'invalid staging selection transition'); END;
CREATE TRIGGER IF NOT EXISTS legislative_staging_selection_initial_event
AFTER INSERT ON legislative_staging_selection
BEGIN
  INSERT INTO legislative_staging_selection_events VALUES(NEW.channel,NEW.generation,NEW.edition_sha256,NEW.operation,NEW.selected_at);
END;
CREATE TRIGGER IF NOT EXISTS legislative_staging_selection_update_event
AFTER UPDATE ON legislative_staging_selection
BEGIN
  INSERT INTO legislative_staging_selection_events VALUES(NEW.channel,NEW.generation,NEW.edition_sha256,NEW.operation,NEW.selected_at);
END;
