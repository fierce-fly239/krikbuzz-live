CREATE TABLE IF NOT EXISTS users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL DEFAULT 'fan' CHECK (role IN ('fan', 'admin')),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS matches (
  id         TEXT PRIMARY KEY,
  title      TEXT NOT NULL,
  team_a     TEXT NOT NULL,
  team_b     TEXT NOT NULL,
  -- Last ball sequence number handed out. Bumped inside the same transaction that inserts the ball.
  last_seq   BIGINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS balls (
  match_id    TEXT NOT NULL REFERENCES matches(id),
  seq         BIGINT NOT NULL,
  loop        INT NOT NULL,       -- which replay of the scripted demo match
  script_idx  INT NOT NULL,       -- position in the scripted match
  innings     SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over_no     SMALLINT NOT NULL,  -- 1-based over
  ball_no     SMALLINT NOT NULL,  -- legal balls bowled in this over, including this one
  batter      TEXT NOT NULL,
  non_striker TEXT NOT NULL,
  bowler      TEXT NOT NULL,
  runs_bat    SMALLINT NOT NULL,
  extras      SMALLINT NOT NULL,
  extra_type  TEXT CHECK (extra_type IN ('wd', 'nb', 'lb', 'b')),
  wicket_kind TEXT CHECK (wicket_kind IN ('bowled', 'caught', 'lbw', 'stumped')),
  player_out  TEXT,
  fielder     TEXT,
  -- Innings totals after this ball, so a single row is enough to show the score.
  total_runs    SMALLINT NOT NULL,
  total_wickets SMALLINT NOT NULL,
  legal_balls   SMALLINT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (match_id, seq),
  UNIQUE (match_id, loop, script_idx)
);

ALTER TABLE balls ADD COLUMN IF NOT EXISTS commentary TEXT;

-- Checked AI text, keyed by a hash of the facts it was written from. The demo script is fixed, so each
-- ball and innings is written once and this table stops growing after the first loops.
CREATE TABLE IF NOT EXISTS ai_cache (
  key        TEXT PRIMARY KEY,
  text       TEXT NOT NULL,
  provider   TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS predictions (
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    INT NOT NULL REFERENCES users(id),
  loop       INT NOT NULL,       -- the demo match repeats, so over 5 of each replay is its own over
  innings    SMALLINT NOT NULL CHECK (innings IN (1, 2)),
  over_no    SMALLINT NOT NULL,
  bucket     TEXT NOT NULL CHECK (bucket IN ('0-5', '6-10', '11+')),
  -- Filled in by the transaction that stores the over's last ball. Stay NULL if the over is never bowled.
  over_runs  SMALLINT,
  points     SMALLINT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  -- One prediction per fan per over, whatever the number of parallel requests.
  PRIMARY KEY (match_id, user_id, loop, innings, over_no)
);
CREATE INDEX IF NOT EXISTS predictions_over ON predictions (match_id, loop, innings, over_no);

CREATE TABLE IF NOT EXISTS chat_messages (
  id         BIGSERIAL PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  user_id    INT NOT NULL REFERENCES users(id),
  text       TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS chat_by_match ON chat_messages (match_id, id DESC);

-- Browsers that asked for wicket alerts. The endpoint is the browser's own push address, not tied to a user.
CREATE TABLE IF NOT EXISTS wicket_alerts (
  endpoint   TEXT PRIMARY KEY,
  match_id   TEXT NOT NULL REFERENCES matches(id),
  p256dh     TEXT NOT NULL,
  auth       TEXT NOT NULL,
  until_loop INT NOT NULL        -- the demo match never ends, so alerts stop by themselves after this replay
);
