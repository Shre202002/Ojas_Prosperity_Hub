# Mission: the share-your-link chain (agents A, B, C, D)

You play four people one after the other, in this order, using the simulation clock that the Admin card sets (day 2031-02-01).

1. A = `chain_a`: `join chain_a <Super Admin left link>`. Get the link with `node tests/sim/sim-cli.mjs tree` (or ask the orchestrator; the Super Admin's links are in .sim/admin.json as "left"/"right"). A activates on `growth` (`activate chain_a growth`).
2. A shares his LEFT link (`links chain_a`). B joins under it (`join chain_b <A left>`), activates on `starter`.
3. B shares his RIGHT link. C joins under it, activates on `growth`.
4. A shares his RIGHT link. D joins under it, activates on `middle`.
5. After EACH step run `wallet` and `matching` for every person and compare with your hand calculation. At the end: who earned what? Is every number explainable?
6. Then C buys `repurchase chain_c 5` (500 BV); the Admin verifies. Hand-calculate the repurchase commissions up the line (levels 20%, 10%, 7%, ...) and compare.
7. Finally try one thing a normal user would do wrong: `upgrade chain_b starter growth` and verify the sponsor bonus on the extra BV.
