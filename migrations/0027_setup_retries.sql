-- Retain non-secret retry labels alongside request digests for the original grant.
-- Earlier receipts stay valid and have no recoverable label.
ALTER TABLE site_provisioning ADD COLUMN external_id TEXT;
ALTER TABLE site_provisioning ADD COLUMN stream_external_id TEXT;
