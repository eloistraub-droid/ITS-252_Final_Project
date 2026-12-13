CREATE TABLE boards (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  revision integer NOT NULL DEFAULT 0
);

CREATE TABLE board_members (
  board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  user_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  role text NOT NULL CHECK (role IN ('owner', 'member')),
  PRIMARY KEY (board_id, user_id)
);

CREATE INDEX board_members_user_idx ON board_members(user_id);
CREATE UNIQUE INDEX board_single_owner_idx ON board_members(board_id) WHERE role = 'owner';

CREATE TABLE board_columns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  name text NOT NULL,
  color text NOT NULL CHECK (color IN ('gray', 'orange', 'green', 'blue')),
  position integer NOT NULL CHECK (position >= 0),
  UNIQUE (board_id, id),
  UNIQUE (board_id, position)
);

CREATE TABLE tasks (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  column_id uuid NOT NULL,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  category text NOT NULL CHECK (category IN ('Homework', 'Project', 'Exam Preparation', 'Other')),
  assignee_id text,
  due_date date,
  position integer NOT NULL CHECK (position >= 0),
  FOREIGN KEY (board_id, column_id) REFERENCES board_columns(board_id, id) ON DELETE CASCADE,
  FOREIGN KEY (board_id, assignee_id) REFERENCES board_members(board_id, user_id),
  UNIQUE (column_id, position) DEFERRABLE INITIALLY DEFERRED
);

CREATE TABLE join_codes (
  board_id uuid PRIMARY KEY REFERENCES boards(id) ON DELETE CASCADE,
  digest text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL
);

CREATE TABLE invitations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  board_id uuid NOT NULL REFERENCES boards(id) ON DELETE CASCADE,
  recipient_id text NOT NULL REFERENCES "user"(id) ON DELETE CASCADE,
  expires_at timestamptz NOT NULL,
  UNIQUE (board_id, recipient_id)
);

CREATE INDEX invitations_recipient_idx ON invitations(recipient_id);
