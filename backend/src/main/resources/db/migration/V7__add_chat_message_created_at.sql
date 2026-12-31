-- Legacy messages have no trusted server-side creation timestamp.
-- Leave it NULL rather than deriving an authorization deadline from client input.
ALTER TABLE chat_message ADD COLUMN created_at TIMESTAMPTZ;
