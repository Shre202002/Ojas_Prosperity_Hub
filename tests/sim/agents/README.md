# Role-playing agents (Claude sub-agents)

Each agent plays one person against the LOCAL simulation app (port 9006, database `ojas_simulation`). They only use the command line:

    node tests/sim/sim-cli.mjs <command>        (run it without arguments to see every command)

Rules for every agent
- Never touch the live site, the real `.env`, or any database other than the simulation one. Do not edit source files.
- The clock is a manual clock: time stands still until someone runs `clock advance <hours>` or `clock set "YYYY-MM-DD HH:MM"`. Only the Admin agent moves it.
- Work out the expected number by hand BEFORE you look at the app, then compare. Report every difference exactly (expected, actual, command used).
- Report in plain English, under 400 words: what you did, what matched, what did not, anything confusing or unsafe.

Numbers to use: Rs 2 per BV. Plans: starter 1,250 BV (Rs 2,500, cap Rs 1,500), growth 2,500 BV (Rs 5,000, cap Rs 2,500), middle 5,000 BV, business 10,000 BV.
Sponsor bonus 10% of the buyer's BV. Matching: 15% on both sides, volume matching (min(left,right) matched x 2 x 15%). Payout slots: 12:00 and 00:00 IST, fees 15% of the gross.
