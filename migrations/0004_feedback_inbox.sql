ALTER TABLE feedback ADD COLUMN type TEXT NOT NULL DEFAULT 'question';
ALTER TABLE feedback ADD COLUMN title TEXT NOT NULL DEFAULT 'Earlier feedback';
ALTER TABLE feedback ADD COLUMN status TEXT NOT NULL DEFAULT 'new';
CREATE INDEX feedback_actor_time ON feedback (role, ts);
ALTER TABLE feedback ADD COLUMN details TEXT NOT NULL DEFAULT '{}';
ALTER TABLE feedback ADD COLUMN submission_key TEXT;
CREATE UNIQUE INDEX feedback_submission ON feedback (role, submission_key);
