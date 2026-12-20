CREATE TABLE IF NOT EXISTS chat_users (
  id text PRIMARY KEY,
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 32),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS chat_messages (
  id uuid PRIMARY KEY,
  conversation_key text NOT NULL,
  sender_id text NOT NULL REFERENCES chat_users(id),
  author text NOT NULL,
  body text NOT NULL CHECK (char_length(body) BETWEEN 1 AND 2000),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS chat_messages_conversation_created_idx
  ON chat_messages (conversation_key, created_at, id);

CREATE TABLE IF NOT EXISTS chat_contacts (
  user_id text NOT NULL REFERENCES chat_users(id) ON DELETE CASCADE,
  contact_id text NOT NULL REFERENCES chat_users(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, contact_id),
  CHECK (user_id <> contact_id)
);
