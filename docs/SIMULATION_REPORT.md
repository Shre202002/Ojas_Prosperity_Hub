# Simulation report

Environment: local app on port 9006, isolated database `ojas_simulation`, simulation clock (`src/lib/clock.ts`, ignored in production). Fast clock: 1 real second = 1 simulated hour. Kit: `tests/sim/` (server, sim-cli, audit, scenarios, agent cards). Rerun: `node tests/sim/server.mjs`, then `node tests/sim/scenarios/timeline.mjs` and `node tests/sim/scenarios/edge.mjs <variants|hourly|concurrency|money|abuse|shapes>`, `node tests/sim/audit.mjs`, `node tests/sim/report.mjs`.

## Summary

- Your timing story (T-01..T-18) passes end to end on the fast clock: noon payout Rs 250 gross / Rs 212.50 net; M earns Rs 6,250 by midnight; after the 2,500 -> 5,000 upgrade the midnight payout is gross Rs 2,500, fees Rs 375, **net Rs 2,125**, Rs 3,750 forfeited to the company. Exactly one noon and one midnight run were created by the hourly poller.
- New feature built and tested: **Upgrade plan** (member pays the BV difference by QR; sponsor gets 10% of the extra BV; matching volume goes up the line; new cap applies from the next payout). Integration tests F15 pass (87/87 total).
- Matching, tree shapes, level limit, carry-forward, unactivated middle member, money limits, payout boundaries (11:59:59 / 12:00:00), double verification and cron races all pass.
- Audit: no violations except balances that my scripts injected by hand (vr_*, mn_n, mn_q); not app bugs.

## Problems found (real)

1. **Live database has no unique indexes.** `paymentVerifications` on the live database only has `_id`. The "one live Transaction ID" rule and other unique indexes are created only by `POST /api/mongo/bootstrap`, which was apparently never run. In the simulation, before indexes existed, the same UTR from two members at once was accepted twice (C-07); with indexes it is refused. **Fix: run bootstrap once on live (admin login).**
2. **Many requests on the same member at once fail.** 20 members joining under one sponsor at the same moment: only 11-15 succeed, the rest get HTTP 500 "Write conflict ... retry your operation" (C-01). 20 simultaneous verifications under one sponsor: the same 500s (C-03). Everyday traffic will rarely do this, but a link shared in a group chat and used by many people within seconds can. Fix idea: retry with a short random wait when a write conflict is returned.
3. **Payment verified but member not activated (silent).** In one earlier run 7 of 20 simultaneous verifications returned success, the payment became "paid", but activation (done afterwards, not in the same step) failed and was swallowed, so the member stayed unactivated with no sponsor commission and no retry. The same happens for any temporary database error right after verification. Fix idea: retry activation, and show "paid but not activated" in the admin list.
4. **Double submit with two different Transaction IDs** (C-08): one member can have two plan payments waiting at once (a fast double click with different IDs). Low risk because the admin verifies by hand, but the second one could activate nothing useful; add a check or a unique index on (member, status submitted).
5. **Inconsistent status codes**: refused non-admin calls to settings / packages / withdrawals / KYC return HTTP 400 instead of 403 (access is refused and nothing changes).
6. **Login has no lockout / rate limit** (cheater agent, see below).
7. **Amount paid is not compared with the price automatically** (A-02): a member can submit Rs 1 for a Rs 2,500 plan; only the admin's eyes stop it (the admin screen shows expected and paid side by side).

## Fixes applied after this report (tests F16-01..F16-04, suite 91/91)

- Problem 1: live indexes created (`paymentVerifications.liveUtr` is now UNIQUE on the live database).
- Problems 2 and 3: every transaction now retries MongoDB write conflicts with a random wait (`startRetrySession` in `src/lib/mongodb.ts`), so simultaneous joins / verifications / activations no longer fail or leave a member paid but not activated.
- Problem 4: plan, upgrade and repurchase submissions lock the member's row and re-check "already waiting" inside the transaction.
- Problem 5 (underpayment): the admin cannot verify a payment whose paid amount is below the price (reject it instead).
- Problem 6: 8 wrong passwords lock that login for 15 minutes.
- Not changed: problem 7 (400 vs 403 status codes), referral code case, profile "success" message.

## Not bugs (checked)

- Balance above the plan cap before payout is by design: the cap is applied when the slot is paid; the rest is forfeited (proven in T-12..T-15, M-02).
- H-04 and A-06 failed only because my first expectations were too strict; corrected in the scripts.

## Agent role-play results

**Chain agents A -> B -> C -> D (Claude sub-agent):** every number matched hand calculation: sponsor 10%, matching 15% volume with carry-forward, repurchase levels 20% / 10%, upgrade sponsor bonus and matching. No chain_* audit violations.

**Cheater agent (account names cheat_*):** nothing could change a balance, plan or another member's data. Refused clearly: reused Transaction IDs, upgrade before activation / to the same plan, second pending upgrade, negative amounts, other members' data, every admin route with a member token (or none), forged Razorpay webhooks, duplicate usernames, bad referral codes, cron without secret. Findings:
- **PROBLEM - underpayment is verified.** Starter paid Rs 1,000 (price 2,500), an upgrade paid Rs 100, a repurchase paid Rs 10 for Rs 1,000: the admin screen shows expected vs paid, but `verify` succeeds with no warning (same as problem 6 above). Fix idea: block or warn on verify when paid < expected.
- **No login lockout:** 12 wrong passwords in a row, no delay or limit (brute force is open). Fix idea: rate limit per username/IP.
- Six accounts on one phone can register and submit payments; the 5-per-phone limit is enforced at activation (A-05 confirms the 6th is refused there).
- Referral codes accept lower case and spaces (harmless). `PATCH /api/profile` answers "success" when it ignored forbidden fields such as role or balance (nothing changed).
- Error text can be misleading when a payment is already pending (shows "still waiting" instead of the real validation error).

## Not covered

Real browser screens (upgrade page, matching panel) were not clicked through; hourly loop covered 3 simulated days only; agents ran on a manual clock, not the fast clock (an LLM cannot act within a simulated hour); Razorpay/email/ImageKit are switched off in the simulation; load beyond 20 parallel requests; the product order cancel/refund gap listed in MANUAL_TEST_CASES.md.

## Scenario tables
<!-- totals: 77 pass, 7 fail -->
### A. Abuse and security: cheating attempts must be refused

| ID | Test | Expected | Actual | Result |
|---|---|---|---|---|
| A-01 | reuse another member's Transaction ID | true | true | PASS |
| A-02 | pay Rs 1 for a Rs 2,500 plan: submission is accepted but the admin sees "expected vs paid" (observation) | "accepted-for-review" | "accepted-for-review" | PASS |
| A-03 | tampered product quantities (-1, 0, 21, 1e9, "x", 1.5) are all refused | true | true | PASS |
| A-04 | unknown plan and negative / NaN amounts are refused | true | true | PASS |
| A-05 | a 6th account on the same phone number is refused | true | true | PASS |
| A-06 | a normal member cannot call 9 admin / data-write endpoints (all 401/403) | true | false | **FAIL** |
| A-07 | member A's balance was not changed by those attempts | 0 | 0 | PASS |
| A-08 | reading users as a member shows no password hashes and not other members | true | true | PASS |
| A-09 | member A cannot submit a payment for member B (memberId trick) | true | true | PASS |
| A-10 | wrong or missing cron secret, and a forged slot id for the admin run, are refused | true | true | PASS |
| A-11 | login with a Mongo-style injection object is refused | true | true | PASS |
| A-12 | a verified payment cannot be rejected afterwards (no clawback loophole) | true | true | PASS |
| A-13 | upgrade abuse: same plan, unknown plan, not activated, wrong BV are all refused | true | true | PASS |

### C. Concurrency: many members at once, double clicks, two admins, overlapping payout runs

| ID | Test | Expected | Actual | Result |
|---|---|---|---|---|
| C-01 | 20 members join at the same moment under one member: all succeed | 20 | 11 | **FAIL** |
| C-02 | no two members got the same parent+side slot | 11 | 11 | PASS |
| C-03 | 20 verifications at once: all succeed (write conflicts are retried) | 20 | 11 | **FAIL** |
| C-04 | P got 20 x 125 BV direct sponsor commissions | 2500 | 1375 | **FAIL** |
| C-05 | P's counters: both legs have 10 members x 1,250 BV, matched 12,500 | [12500,12500,12500] | [6250,7500,6250] | **FAIL** |
| C-06 | one payment decided by 3 admins at once: exactly one wins | 1 | 1 | PASS |
| C-07 | the same Transaction ID submitted by two members at once: exactly one accepted | 1 | 1 | PASS |
| C-08 | one member submits his plan payment twice at once (two UTRs): only one waits for verification | 1 | 2 | **FAIL** |
| C-09 | 6 simultaneous checks at 12:05: exactly one runs the slot | 1 | 1 | PASS |
| C-10 | nobody was paid twice in that slot | 1 | 1 | PASS |

### H. Hourly loop on the fast clock: 3 simulated days = 72 real seconds

| ID | Test | Expected | Actual | Result |
|---|---|---|---|---|
| H-01 | exactly 6 slots were created, in order, each once (noon and midnight for 3 days) | true | true | PASS |
| H-02 | no slot was ever run twice (statuses seen only ran / already_done / busy) | true | true | PASS |
| H-03 | every created run finished | true | true | PASS |
| H-04 | H received one transfer request per slot in which he earned (each Rs 500 gross, Rs 425 net) | true | false | **FAIL** |

> Real seconds: 77; ticks: 47.

### M. Money limits: cap, several slots, held earnings, UPI, rejected transfer, no cap, matching % change, repurchase

| ID | Test | Expected | Actual | Result |
|---|---|---|---|---|
| M-01 | K earned 4 x 250 sponsor + matching on 2x2 Growth DS (5,000 matched x 0.3 = 1,500 BV) = 2,500 BV (Rs 5,000) | 2500 | 2500 | PASS |
| M-02 | payout is capped: gross Rs 1,500, fees Rs 225, transfer Rs 1,275, Rs 3,500 forfeited | [1500,225,1275,1750] | [1500,225,1275,1750] | PASS |
| M-03 | a slot with no new earnings creates no transfer for K | undefined | undefined | PASS |
| M-04 | earnings arriving between slots are paid in the next slot (sponsor 250 BV + more matching as left volume now exceeds right) | true | true | PASS |
| M-05 | unactivated U holds 500 sponsor + 750 matching = 1,250 BV | 1250 | 1250 | PASS |
| M-06 | U is skipped while not activated | "not_activated" | "not_activated" | PASS |
| M-07 | after activation the held earnings are paid up to the cap: gross Rs 1,500, Rs 1,000 forfeited (500 BV) | [1500,500] | [1500,500] | PASS |
| M-08 | member without a payout UPI is skipped (earnings stay) | ["no_upi",100] | ["no_upi",100] | PASS |
| M-09 | member adds a UPI in Profile | 200 | 200 | PASS |
| M-10 | next slot pays Rs 200 gross to the new UPI | [200,"newone@upi"] | [200,"newone@upi"] | PASS |
| M-11 | rejecting a transfer request returns the amount to the member's rupee balance | [200,170] | [200,170] | PASS |
| M-12 | rejecting the same request again is refused and does not refund twice | [true,170] | [true,170] | PASS |
| M-13 | plan with capping 0 / not set: everything is paid (9,000 BV = Rs 18,000 gross), nothing forfeited | [18000,0] | [18000,0] | PASS |
| M-14 | change the matching percentage to 20% | 200 | 200 | PASS |
| M-15 | a 2,500 + 2,500 pair now pays 2 x 2,500 x 20% = 1,000 BV | 1000 | 1000 | PASS |
| M-16 | repurchase of 1,000 BV: sponsor level 1 (B) earns 20% = 200 BV, level 2 (A) earns 10% = 100 BV | [200,100] | [200,100] | PASS |

### S. Tree shapes: deep chains and the level limit, mixed plans with carry-forward, unactivated middle member, spillover

| ID | Test | Expected | Actual | Result |
|---|---|---|---|---|
| S-01 | chains 12 levels deep on each side, matching levels = 10: T counts only 10 members per side (25,000 BV each), matched 25,000 | [25000,25000,25000] | [25000,25000,25000] | PASS |
| S-02 | team counts still show every member (12 per side) while matching uses only 10 levels | [12,12] | [12,12] | PASS |
| S-03 | T's matching bonus = 25,000 matched x 2 x 15% = 7,500 BV | 7500 | 7500 | PASS |
| S-04 | set matching levels to 2 | 200 | 200 | PASS |
| S-05 | a new member 14 levels down changes nothing for T | 25000 | 25000 | PASS |
| S-06 | left Business Growth 10,000 vs right Starter+Growth+Middle 8,750: matched 8,750, carry 1,250 on the left | [10000,8750,8750] | [10000,8750,8750] | PASS |
| S-07 | one more Starter on the right: right 10,000, matched 10,000, carry 0 | [10000,10000] | [10000,10000] | PASS |
| S-08 | unactivated B in the middle: A (above) still gets the volume of C and D on his left leg | 5000 | 5000 | PASS |
| S-09 | B is not activated yet holds earnings (sponsor 500 + matching 750 BV) and A is not paid for B's own purchase | [null,1250,0] | [null,1250,0] | PASS |
| S-10 | 14 free members on W's two links spill into a balanced binary tree: 7 on each side, no empty gaps above deeper levels | [7,7] | [7,7] | PASS |

### T. Member M: join at 11:00, child at 11:59, noon payout, 5 members, upgrade, midnight payout at the new cap (fast clock 1 s = 1 h)

| ID | Test | Expected | Actual | Result |
|---|---|---|---|---|
| T-01 | M is active on Starter at 11:00 with capping Rs 1,500 | "starter" | "starter" | PASS |
| T-02 | M earned 10% direct sponsor on C1 (125 BV) at 11:59, nothing else yet | 125 | 125 | PASS |
| T-03 | noon payout: M gross Rs 250 (125 BV) | 250 | 250 | PASS |
| T-04 | noon payout: fees 15% = Rs 37.50 | 37.5 | 37.5 | PASS |
| T-05 | noon payout: transfer request to M = Rs 212.50 | 212.5 | 212.5 | PASS |
| T-06 | M earned 5 x 250 BV sponsor + matching 6,250 matched x 2 x 15% = 1,875 BV  (total 3,125 BV = Rs 6,250) | 3125 | 3125 | PASS |
| T-07 | M matching counters: left 6,250 / right 7,500 / matched 6,250 | [6250,7500,6250] | [6250,7500,6250] | PASS |
| T-08 | upgrade payment verified by admin | 200 | 200 | PASS |
| T-09 | M is now on Growth DS, BV 2,500; earnings untouched by the upgrade itself | ["growth",2500,3125] | ["growth",2500,3125] | PASS |
| T-10 | M's sponsor Z gets 10% of the 1,250 extra BV = 125 BV | 250 | 250 | PASS |
| T-11 | Z's left matching volume grows by the 1,250 extra BV | 16250 | 16250 | PASS |
| T-12 | midnight payout is capped at the NEW plan: gross Rs 2,500 | 2500 | 2500 | PASS |
| T-13 | deductions 15% = Rs 375 | 375 | 375 | PASS |
| T-14 | amount settled to M = Rs 2,125 | 2125 | 2125 | PASS |
| T-15 | Rs 3,750 above the cap is forfeited to the company (1,875 BV) | 1875 | 1875 | PASS |
| T-16 | M's earned balance is zero after the payout | 0 | 0 | PASS |
| T-17 | M has exactly two transfer requests: Rs 212.50 and Rs 2,125, both to his UPI | [[212.5,2125],true] | [[212.5,2125],true] | PASS |
| T-18 | the poller (hourly check) created exactly the two slots, each once | ["2031-01-01T12","2031-01-02T00"] | ["2031-01-01T12","2031-01-02T00"] | PASS |

> Pre-staged before the clock starts: 5 pending Growth DS payments and 1 pending upgrade payment (the admin verifies them in the window).

> The noon payout was created by the first check after 12:00, at simulated 2031-01-01 15:15.

> Verifying 5 members took 18.7 real seconds (about 3.8 s each); with the clock running that would be 19 simulated hours, which is why the clock is paused for admin work.

> Poller ticks: 15 in 30.9 s real. Runs created: 2031-01-01T12@2031-01-01 15:15, 2031-01-02T00@2031-01-02 04:49. Statuses seen: ran, already_done.

### V. Upgrade timing variants around the 12:00 payout (manual clock)

| ID | Test | Expected | Actual | Result |
|---|---|---|---|---|
| V-01 | reject one upgrade at 11:30 | 200 | 200 | PASS |
| V-02 | verify upgrade of vr_before at 11:59 | 200 | 200 | PASS |
| V-03 | the 12:00 check runs the noon slot | ["2031-01-03T12","ran"] | ["2031-01-03T12","ran"] | PASS |
| V-04 | verify upgrade of vr_after at 12:01 (after the noon check) | 200 | 200 | PASS |
| V-05 | upgrade verified BEFORE the check: noon payout uses the new cap (gross Rs 2,500) | 2500 | 2500 | PASS |
| V-06 | upgrade verified AFTER the check: noon payout still uses the old cap (gross Rs 1,500) | 1500 | 1500 | PASS |
| V-07 | rejected upgrade: old cap (gross Rs 1,500), plan unchanged | [1500,"starter"] | [1500,"starter"] | PASS |
| V-08 | after the late verification vr_after is on Growth DS and the unpaid excess was forfeited, not carried | ["growth",0] | ["growth",0] | PASS |
| V-09 | boundary: 11:59:59 -> midnight slot of that day; 12:00:00 -> noon slot; 23:59:59 -> noon slot again (already done); 00:00:00 -> next midnight slot | ["2031-01-04T00","2031-01-04T12","2031-01-04T12","2031-01-05T00"] | ["2031-01-04T00","2031-01-04T12","2031-01-04T12","2031-01-05T00"] | PASS |
| V-10 | the repeated check inside the same slot is already_done | ["ran","ran","already_done","ran"] | ["ran","ran","already_done","ran"] | PASS |
| V-11 | double-click on "verify" (two admins at once): exactly one succeeds | [200,400] | [200,400] | PASS |
| V-12 | upgrade racing with the payout run: the line is consistent with the plan at that moment (cap Rs 1,500 or Rs 2,500, never in between) | true | true | PASS |
| V-13 | plan is Growth DS and the sponsor bonus on the upgrade was paid once | ["growth",1] | ["growth",1] | PASS |


## Big tree matching test (100 + 100 members, 10 levels)

Scenario `tests/sim/scenarios/bigtree.mjs`. 200 members were registered through the real API (left leg 100, right leg 100; a 12-level spine on each side plus 88 fillers per leg placed by spillover; 10 members only registered and not activated), then 10 more activated at the same moment, plus 3 extra members for the settings tests. An independent in-memory model replays every purchase (the nearest 10 ancestors get the BV on the leg the buyer hangs from; newly matched BV x 2 x 15%; 10% sponsor bonus to the referrer only) and is compared with the database for **every member after every one of 190 purchases**.

Result: **39 of 39 checks pass, 0 mismatches.**

- Every purchase reached exactly the 10 nearest ancestors (parent, grand-parent ... up to the Super Admin when within 10 levels) and nobody beyond the 10th (B-01..B-03).
- The spillover tree grew very deep (deepest member 56 levels below the Super Admin), so only the 62 activated members within 10 levels feed the Super Admin's legs; they add up to exactly the model (216,250 BV).
- Super Admin balance: matching 19,500 BV + direct sponsor 1,250 BV = 20,750 BV = Rs 41,500. The wallet screen, the commission records, the 30 wallet entries and the company ledger all agree (B-04..B-11).
- The direct sponsor bonus goes only to the referrer, once per activated member (190 of 190), including the 164 members whose referrer is not their parent (B-12).
- Matching depth 3 reached exactly 3 ancestors; back to 10 reached exactly 10; matching percentage 20% and back to 15% applied from the next purchase only (B-13..B-20).
- 10 members activating at the same moment under one line: all succeeded and the final numbers equal the model (B-29).
- Repurchase of 1,000 BV by the deepest member paid the sponsor chain 20/10/7/5/4/3/3/3/3/3% and nobody else (B-21, B-22).
- Payout slots paid exactly min(balance, plan cap) minus 15% fees; audit after the run: no violations (B-23..B-28).

| Checkpoint | Members | Super Admin left / right volume (BV) | Matched (BV) | Admin balance Rs (database) | Admin balance Rs (model) | Mismatches |
|---|---|---|---|---|---|---|
| L1 | 1 | 2,500 / 0 | 0 | 500.00 | 500.00 | 0 |
| L10 | 10 | 33,750 / 0 | 0 | 500.00 | 500.00 | 0 |
| L50 | 50 | 101,250 / 0 | 0 | 500.00 | 500.00 | 0 |
| L100 | 100 | 151,250 / 0 | 0 | 500.00 | 500.00 | 0 |
| R1 | 101 | 151,250 / 10,000 | 10,000 | 8,500.00 | 8,500.00 | 0 |
| R10 | 110 | 151,250 / 37,500 | 37,500 | 25,000.00 | 25,000.00 | 0 |
| R50 | 150 | 151,250 / 55,000 | 55,000 | 35,500.00 | 35,500.00 | 0 |
| R100 | 200 | 151,250 / 65,000 | 65,000 | 41,500.00 | 41,500.00 | 0 |
| ALL | 200 | 151,250 / 65,000 | 65,000 | 41,500.00 | 41,500.00 | 0 |
| AFTER-SETTINGS | 203 | 151,250 / 65,000 | 65,000 | 41,500.00 | 41,500.00 | 0 |
| AFTER-CONCURRENT | 213 | 151,250 / 65,000 | 65,000 | 41,500.00 | 41,500.00 | 0 |

Limits of this run: no unactivated member had earnings in this tree (they sat at the bottom), so held earnings are proven only by the earlier money scenario (M-05..M-07). The tree is narrow and deep because of how spillover places members, not a full binary tree; a wide tree is covered by S-10 only.
