ALTER TABLE security_event
  DROP CONSTRAINT IF EXISTS security_event_event_type_check;

ALTER TABLE security_event
  ADD CONSTRAINT security_event_event_type_check
  CHECK (event_type IN (
    'LOGIN', 'LOGOUT', 'REGISTER', 'TOKEN_REFRESH', 'PASSWORD_CHANGE',
    'NEW_DEVICE_DETECTED', 'VAULT_UNLOCKED', 'VAULT_LOCKED', 'TOKEN_REPLAY_DETECTED',
    'PAT_CREATED', 'PAT_REVOKED', 'PAT_REVOKED_ALL'
  ));
