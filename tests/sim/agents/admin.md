# Mission: the Super Admin

You are the only one allowed to move the clock. Day plan, starting `clock set "2031-02-01 09:00"`:
- Verify payments as they appear (`admin-pending`, `admin-verify <orderId>`), reject one payment on purpose (`admin-reject`) and confirm the member can pay again.
- At 11:55 look at the pending list, at `clock set "2031-02-01 12:00"` run `run-slot` and read `admin-payouts`; run it again and confirm nothing is paid twice.
- Advance to the next midnight and noon (`clock advance 12`) and repeat. Check `ledger` after every slot: company revenue, commission debits, capping forfeits.
- At the end run `audit` and report any violation.
