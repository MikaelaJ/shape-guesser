-- The daily leaderboard. Applied by wrangler: locally with
-- `pnpm exec wrangler d1 migrations apply outlinr --local`, on Cloudflare
-- with `--remote`. Never edit a migration once it has been applied
-- remotely; add a new one instead.

-- Daily games being played, or finished and not yet submitted. Deleted
-- two days after they started (see `scheduled` in worker.ts).
CREATE TABLE games (
  -- A random UUID, which is also the game's key (see StartAnswer)
  id TEXT PRIMARY KEY,
  -- The DailyState from server/daily.ts, as JSON
  state TEXT NOT NULL,
  -- Goes up by one on every save, so two requests at once can't both
  -- change the game (see saveGame in daily-routes.ts)
  version INTEGER NOT NULL DEFAULT 0,
  -- Server time in ms
  created_at INTEGER NOT NULL
);

CREATE INDEX games_by_age ON games (created_at);

-- The boards: one row per submitted score
CREATE TABLE scores (
  id INTEGER PRIMARY KEY,
  -- UNIQUE: a game goes on the board once, even if two submits race
  game_id TEXT NOT NULL UNIQUE,
  -- The player's date (YYYY-MM-DD), which is the board it's on
  date TEXT NOT NULL,
  -- 1 for the timed board, 0 for the untimed one
  timed INTEGER NOT NULL,
  name TEXT NOT NULL,
  score INTEGER NOT NULL,
  -- Server time in ms. On a tie, the earlier score is listed first.
  created_at INTEGER NOT NULL,
  -- hashIp of the connection, to count scores per connection. Set to
  -- NULL once the day's board has closed.
  ip_hash TEXT
);

-- The board: one day, one kind, best first
CREATE INDEX scores_by_board ON scores (date, timed, score DESC, created_at);
-- Counting a connection's scores for the day
CREATE INDEX scores_by_connection ON scores (date, ip_hash);
