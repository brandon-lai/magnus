// One flag, checked at every entry point that would store something. Without a database
// the game, the career and local saves still work; anything that would write to the
// server refuses with this message instead of pretending.
export const hasDatabase = Boolean(process.env.DATABASE_URL)

export const NO_DATABASE =
  "This copy of Magnus has no database yet, so it doesn't store weekly scores, accounts or cloud saves. Your round was still checked; nothing was kept."
