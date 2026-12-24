# Manual and Integrated Test Cases (Ojas Prosperity Hub / SJAPL)

Automated suite: `npm run test:features` (79 tests, groups F1 to F14, isolated database `ojas_integration_test`, never touches live data).
This sheet is for the **hand testing** you do on the website. Every row says which automated test already covers it, or "manual only".

> **Never test with real money or real members.** Use a local run or a Vercel preview that points at a **copy** of the database (or a separate test database), with test accounts and the smallest plans. Do not run the matching recalculation script or delete data on the live site while testing.

## 0. Rules used in this sheet (from the app, not from the generic checklist)

The generic Hindi checklist assumes e-pins, "Silver 1:1 = Rs 1,500", a Rs 3,000 daily cap and a "Gold 10:10" plan. **This app has none of those.** Use the table below as the source of truth.

| Plan | Price | BV (Rs 2 per BV) | Cap per payout | Direct sponsor (10% of BV) | Matching for a pair of the same plan (0.30 x BV) |
|---|---|---|---|---|---|
| Starter | Rs 2,500 | 1,250 | Rs 1,500 | 125 BV = Rs 250 | 375 BV = Rs 750 |
| Growth DS | Rs 5,000 | 2,500 | Rs 2,500 | 250 BV = Rs 500 | 750 BV = Rs 1,500 |
| Middle | Rs 10,000 | 5,000 | Rs 5,000 | 500 BV = Rs 1,000 | 1,500 BV = Rs 3,000 |
| Business Growth | Rs 20,000 | 10,000 | Rs 10,000 | 1,000 BV = Rs 2,000 | 3,000 BV = Rs 6,000 |

- **Matching** is volume matching for the whole upline, up to **N levels** (Super Admin setting "Matching levels", default 10). Each member's left and right team volume is counted; the volume matched on both sides earns 15% on each side (so 2,500 BV left + 2,500 BV right = 750 BV = Rs 1,500). The extra on the bigger side is carried forward.
- **Payouts** run automatically at **12 noon and 12 midnight IST**. The most paid per payout is the member's plan cap; anything above goes to the company fund. Then 15% is deducted (admin 10%, TDS 2%, EBS 3%) and a transfer request to the member's UPI is created. The Super Admin marks it paid after sending the money.
- **Held earnings**: a member who has not activated still earns, but is skipped by payouts until activated.
- **Activation**: QR payment with UTR, Super Admin verifies, phone number given, 3 KYC documents uploaded. No e-pin. One phone number can have at most 5 accounts.
- **Repurchase** commission goes 10 levels up the sponsor line: 20, 10, 7, 5, 4, 3, 3, 3, 3, 3 percent of the repurchase BV.

### Test accounts to create first (use any names, keep this table)

| Code | Role | Placement |
|---|---|---|
| ADM | Super Admin | root |
| U001 | main test member, activated on Growth DS | under ADM |
| L1 to L6 | members on the left of U001 | spillover down the left |
| R1 to R6 | members on the right of U001 | spillover down the right |
| G001 | separate member on Business Growth | separate branch |
| NA1 | member registered but never activated | under U001 |

How to read results: a cell **Expected** is what you must see. If it differs, mark **Fail**, take a screenshot, and write the date, time, test ID and account code.

---

## 1. Registration and sign-in

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-01 | Register with username only | Register page: name, username `tester_one`, password, retype | Account created, signed in, no email asked | F1-01 | |
| MT-02 | Invalid usernames refused | Try `ab`, `1abc`, `bad name!`, 21 characters | Each is refused with the username rule message | F1-02 | |
| MT-03 | Short password refused | Password `123` | Refused, "6 characters" message | F1-02 | |
| MT-04 | Password and retype differ | Type different retype password | Cannot submit, mismatch message | manual only | |
| MT-05 | Duplicate username | Register the same username again | Refused; live hint says taken | F1-03 | |
| MT-06 | Sign in by username | Login box: username + password | Signed in | F1 | |
| MT-07 | Sign in by email | For an account that has an email | Signed in | F1 | |
| MT-08 | Wrong password | Wrong password 3 times | Generic "Invalid username or password." each time, no hint which part is wrong | F1 | |
| MT-09 | Forgot password (no email) | Login page, forgot password | Dialog tells to contact support; Super Admin can set a temporary password (Users page, "Reset password"); old password stops working and the member's old sessions are logged out | F8 | |
| MT-10 | Referral link placement | Open U001 **left** link, register A; open **right** link, register B | A is on U001's left, B on U001's right | F2 | |
| MT-11 | Spillover | Register a third person on U001's left link | Goes under the left-most free slot below U001 (extreme left), not overwritten | F2 | |
| MT-12 | Phone limit | Activate 5 accounts with one phone number, then a 6th | 6th is refused with "already has 5 accounts" and the member gets a notice to use another number | F3 | |

## 2. Activation, payment and KYC

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-13 | Submit QR payment | Activate page: choose plan, pay by QR, enter UTR, amount, UPI id for payouts, phone | Payment shows "pending"; the UPI id is required | F3 | |
| MT-14 | Duplicate UTR | Submit the same UTR for a second member | Refused | F3 | |
| MT-15 | Wrong amount | Enter an amount different from the plan price | Refused or flagged for the Super Admin | F3 | |
| MT-16 | Reject payment | Super Admin rejects a payment | Member sees rejected, not activated, can resubmit | F3 | |
| MT-17 | Verify without KYC | Super Admin verifies, member has no KYC documents | **Not** activated yet | F3-08 | |
| MT-18 | KYC needs 3 documents | Upload only ID proof | Refused: all 3 documents required | F3-10 | |
| MT-19 | Auto-activation | Upload all 3 documents after the verified payment | Member becomes active on the chosen plan without any extra click; notification "Your account is activated" | F3 | |
| MT-20 | Already activated | Active member opens Activate page and pays again | Refused "already activated" | F3-09 | |
| MT-21 | Double click on submit | Press "Submit payment" twice fast | Only one payment record | manual only | |
| MT-22 | Payment visible to admin | Admin Payments page | Member name / username, plan, UTR, amount, search by username works | F3 | |

## 3. Binary tree and colours

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-23 | One child per side | Try to add a second person directly on a filled slot | Refused "slot is not open" / goes to spillover | F8-02 | |
| MT-24 | Two people join at the same moment | Two browsers, same referral link, submit together | Both placed, in different slots, none overwritten | manual only | |
| MT-25 | Colour by plan | Network page with members on each plan | Starter pink, Growth DS green, Middle golden, Business Growth royal blue; Super Admin dark; active with no plan grey | F13 | |
| MT-26 | Not activated is red | NA1 registered, not activated | Red card | manual only | |
| MT-27 | Downline of unactivated member | Add two members under NA1 | They appear under NA1, already open, without clicking "Show" | manual only | |
| MT-28 | Legend | Look at the legend | Matches the colours above | manual only | |
| MT-29 | Mobile tree | Open Network on a phone | No horizontal break of the page; tree can be scrolled | manual only | |

## 4. Direct sponsor commission

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-30 | Sponsor bonus | L1 activates on Growth DS under sponsor U001 | U001 gets 250 BV (Rs 500) direct sponsor commission | F4-02 | |
| MT-31 | Each plan | Repeat with Starter, Middle, Business Growth | 125 / 500 / 1,000 BV | manual only | |
| MT-32 | Sponsor not activated | Sponsor NA1 (not activated) sponsors an activated member | NA1 is credited but the amount is **held**: Wallet shows it, no payout | F4 | |
| MT-33 | Held becomes payable | NA1 activates, next payout slot runs | Held amount is paid out (with the plan cap) | F4-06 | |

## 5. Matching bonus (whole upline)

Do the maths by hand before you look at the screen. Use the Wallet page "BV Matching" panel (left volume, right volume, matched, carried forward).

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-34 | 1:1 pair | U001 gets L1 (left) and R1 (right), both Growth DS | U001 matching = 750 BV = Rs 1,500; left 2,500, right 2,500, matched 2,500, carry 0 | F5-02 | |
| MT-35 | Only one side | A member has only a left member | No matching; panel shows carry forward on the left | F5-01 | |
| MT-36 | Carry forward | Left gets L1, L2, L3 and right gets R1 (all Growth DS) | Matching 750 BV (one pair). Left 7,500, right 2,500, matched 2,500, **carry 5,000 BV on the left** | F14-04 | |
| MT-37 | Carry is used later | Add R2 | Another 750 BV; matched 5,000; carry 2,500 on the left | F14 | |
| MT-38 | No double pay | Reload the wallet page, run a payout slot, no new members | No new matching commission appears; matched counters unchanged | F5-03 | |
| MT-39 | Different plans | Left gets one Growth DS (2,500 BV), right gets one Middle (5,000 BV) | Matched 2,500 BV (750 BV bonus); carry 2,500 BV on the right | F14 | |
| MT-40 | Upline earns from deep levels | ADM > U001 > L1 > L1a (left) and ADM > U001 > R1 > R1a (right) | U001 earns on the level-2 purchases as well as level 1; matched equals the smaller side | F14-03 | |
| MT-41 | Super Admin earns | Same tree under ADM | ADM's panel matches its own legs | F14 | |
| MT-42 | Level limit | Super Admin sets Matching levels to 2, then adds a member 3 levels below U001 | U001's counters do **not** change for that purchase; the direct parent still counts it | F14-05 | |
| MT-43 | Level change is not retroactive | Change levels back to 10 | Old purchases are not recounted; only new ones follow the new value | F14 | |
| MT-44 | Matching levels input | Packages page, Platform policy: 0, 51, 2.5, blank | Refused: whole number 1 to 50 | F14-01 | |
| MT-45 | Matching rate edit | Change rate to 20% and add a pair | Bonus uses the new rate (2,500 + 2,500 = 1,000 BV) | manual only | |
| MT-46 | Unactivated upline | NA1 has a left and right member | NA1 is credited matching (held); panel numbers correct | F4-03 | |
| MT-47 | Admin-added (free) member | Add a free member by admin | No BV, no matching, no commission | F2 / F8 | |

## 6. Capping and automatic payouts

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-48 | Capping set per plan | Packages page: set Capping on Starter to Rs 1,500 | Plan card shows "Capping Rs 1,500 per payout (750 BV)" | F12 | |
| MT-49 | Earn below cap | Starter member earns Rs 1,000 (net of nothing else), payout slot runs | Gross Rs 1,000; fees 15% = Rs 150; transfer request Rs 850 to the member's UPI | F6 / F12 | |
| MT-50 | Earn above cap | Starter member with two Growth DS directs: sponsor Rs 1,000 + matching Rs 1,500 = Rs 2,500 | Payout gross **Rs 1,500**; Rs 1,000 forfeited to the company; fees Rs 225; transfer **Rs 1,275** | F12-02 | |
| MT-51 | Company fund | Super Admin Ledger page | Entry `capping_forfeit` of Rs 1,000 | F12 | |
| MT-52 | Run slot twice | Super Admin "Run current slot now" two times quickly | Members are paid **once**; second run says already done / busy | F12-11 | |
| MT-53 | Two slots a day | Run the noon slot and the midnight slot (different slot ids) | Each pays only the earnings since the previous slot | F12 | |
| MT-54 | No UPI | Member without a payout UPI | Skipped with reason "no_upi"; earnings stay; after adding UPI in Profile the next slot pays | F12 | |
| MT-55 | Not activated | NA1 with held earnings | Skipped "not_activated" | F4-04 | |
| MT-56 | Super Admin Withdrawals tab | Open it after a slot | Run list; each member line shows earned, capped, sent; search by name, username, phone, UPI or referral code finds the member and shows full history | F12-08 | |
| MT-57 | Mark paid | Super Admin pays by UPI outside and marks the request paid | Status paid; member sees it in "My payouts" | F6 | |
| MT-58 | Reject request | Super Admin rejects a transfer request | Amount returns to the member's balance; no double refund on a second click | F6 | |
| MT-59 | Manual withdraw is off | Try the old convert / withdraw buttons or API | Refused (403) "payouts are automatic" | F4-04 / F6-01 | |
| MT-60 | Schedule works by itself | After setting GitHub secret `CRON_SECRET`, open the Actions tab, run "Hourly payout check" | Green run; at 12 noon and 12 midnight IST a payout run appears in the Withdrawals tab without clicking anything | F12-09 / F12-12 | |
| MT-61 | Wrong cron secret | Call `/api/cron/payouts` with a wrong or no secret | 401 / 403 | F12-09 | |

## 7. Repurchase commission

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-62 | Ten levels | Chain of 11 sponsors; the last one repurchases 1,000 BV | Levels 1 to 10 get 20, 10, 7, 5, 4, 3, 3, 3, 3, 3 percent (200, 100, 70, 50, 40, 30, 30, 30, 30, 30 BV); level 11 gets nothing | F7 | |
| MT-63 | Short chain | Only 3 sponsors above | Only those 3 are paid | F7 | |
| MT-64 | Unactivated sponsor | A sponsor in the chain is not activated | Credited and held | F7 | |
| MT-65 | Double submit | Submit the same repurchase payment twice | One order, one set of commissions | manual only | |

## 8. Wallet safety

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-66 | Balances add up | Compare Wallet history with commissions | Held + paid + forfeited equals what was earned | F4 / F12 | |
| MT-67 | Never negative | Try to spend or withdraw more than the balance | Refused | F6 | |
| MT-68 | Double click on money buttons | Mark paid / reject / run payout, click twice fast | One effect only | F6, F12-11 | |
| MT-69 | Fees | Gross Rs 2,500 | Admin Rs 250, TDS Rs 50, EBS Rs 75, net Rs 2,125 | F4-06 | |

## 9. Admin panels

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-70 | Add member by username | Network, "Add member" with a username and password | Member created in the chosen open slot; duplicate username refused | F8-01 / F8-02 | |
| MT-71 | Add needs verified KYC | A member whose KYC is not verified tries "Add member" | Refused; works after KYC is verified, only inside their own tree | F8-03 | |
| MT-72 | Packages | Add a plan, set BV and capping, deactivate it | Price = BV x rate; deactivated plan disappears from Activate page | F12 | |
| MT-73 | Platform policy | Edit rupees per BV, matching percentage, matching levels | Saved; new values show on the cards; invalid values refused | F14-01 | |
| MT-74 | Users | Search by username, reset password | Works; Super Admin accounts cannot be reset this way | F8 | |
| MT-75 | KYC review | Approve / reject with a reason | Member sees the result | manual only | |
| MT-76 | Notifications | Activation, payout and rejection events | Bell shows the message and opens the right page | F9 | |

## 10. Security and privacy

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-77 | Other member's data | Signed in as L1, change IDs in the URL or API calls to U001's | Refused or empty; no earnings, bank/UPI or tree data of others | F11 | |
| MT-78 | Member opens admin page | Open `/dashboard/admin/...` as a member | Redirected or 403 | F11 | |
| MT-79 | Admin API as member | Call admin APIs with a member token | 403 | F11 | |
| MT-80 | No password hash | Look at any API response of users | No `passwordHash` anywhere | F11 | |
| MT-81 | Logged out | Open dashboard pages after logout | Sent to login | manual only | |
| MT-82 | Secrets | Look at the page source / network tab | No `CRON_SECRET`, payment QR key or database address | manual only | |

## 11. Mobile, load and backup

| ID | Test | Steps | Expected | Automated | P/F |
|---|---|---|---|---|---|
| MT-83 | Small phone | Login, Network, KYC upload, Wallet, Activate on a cheap phone | Nothing runs off the screen; buttons reachable; KYC page not wider than the screen | manual only | |
| MT-84 | Slow network | Throttle to slow 3G, activate and upload KYC | Loading states, no duplicate submissions | manual only | |
| MT-85 | Many members at once | Activate about 20 test members within a minute | All succeed, counters equal a hand count, no member paid twice | manual only | |
| MT-86 | Payout time load | Run a payout slot with all test members | Finishes; no timeouts in Vercel logs | manual only | |
| MT-87 | Backup and restore | Take a MongoDB Atlas snapshot, restore it into a **separate** cluster, open the app on it | Members, tree, wallets and payout runs all present | manual only | |

---

## 12. Gaps found while comparing the checklist with the app (findings, not fixed)

1. **Order cancel / refund does not reverse BV or commissions** (checklist TC09). Only a rejected withdrawal refunds. If product cancellation or refund will be allowed, a reversal feature is needed first.
2. **No admin audit log.** Changes made by the Super Admin to balances, statuses or bank details are not recorded in a separate table (checklist: "who, when, old value, new value, reason").
3. **No e-pin.** Checklist TC02 and TC03 become MT-13 to MT-20 (payment, duplicate UTR).
4. **No bank-transfer CSV / Excel report** (checklist section 5). The Withdrawals tab shows transfers to pay but has no export.
5. **Old test suite** `tests/integration/app.integration.test.mjs` (`npm run test:integration`) has 31 failing tests from the Razorpay era. `npm run test:features` is the current suite.

## 13. How to record results

For every failure write: date and time, test ID, account code, what you saw, what was expected, and attach a screenshot. After a fix, re-run the whole section where the fix is (for money problems re-run sections 4, 5, 6 and 8 together) and then run `npm run test:features`.

Fix order if several fail: money and security first (MT-50, MT-52, MT-58, MT-68, MT-77 to MT-80), then calculation (MT-34 to MT-47, MT-62), then display and mobile.
