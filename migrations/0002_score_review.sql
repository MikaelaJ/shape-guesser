-- What's needed to review a score by hand: a script that plays the daily
-- perfectly can't be told apart from an expert by the total alone, but
-- it plays far faster and more evenly than a person (see "The server" in
-- README.md for the query). Empty for scores added before this.

-- Each round as JSON, [{ "seconds": 3.2, "km": 0, "score": 4968 }, …]:
-- seconds on the server's clock, km from the nearest border
ALTER TABLE scores ADD COLUMN rounds TEXT;

-- Whole seconds from starting the game to adding the score, results and
-- all. With the timer off the rounds' seconds only count clues, so this
-- is the time to look at on the untimed board.
ALTER TABLE scores ADD COLUMN game_seconds INTEGER;
