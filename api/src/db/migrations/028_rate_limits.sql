-- Shared counters for rate limits, so several API servers count the same client together (gap 17).
-- UNLOGGED: fast, not written to the recovery log, emptied after a crash; losing counters only resets windows.
create unlogged table rate_hits (
  key text primary key,
  reset_at timestamptz not null,
  count int not null
);
create index rate_hits_reset on rate_hits(reset_at);
