ALTER TABLE chat_message ADD COLUMN IF NOT EXISTS created_at TIMESTAMPTZ;
UPDATE chat_message SET created_at = COALESCE(timestamp, NOW()) WHERE created_at IS NULL;