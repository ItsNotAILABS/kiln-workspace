# Divisions

Kiln is one product. ItsNotAILABS/kiln-workspace, branch main.

A division is not a fork. A fork cannot see the other work, and the last fork to touch a page wins. That is how the marketplace got covered.

Each division owns paths. It opens a branch, `division/<id>/<topic>`, and a pull request into main. It does not replace another division's page.

| Division | Owns | Does |
|---|---|---|
| forge | seat, phone, rail, studio | The chrome. The top bar stays. |
| market | the marketplace page | The catalog stays the page. Services go under it. Never cover it. |
| services | compute, machine, hold, cluster | What an agent calls again, instead of minting a new token every chat. |
| people | ask, show, bring, proof, autopilot | People, and the autopilot. |
| ledger | kiln notes | Not a bank, not a card, not USDC. |

An agent reads this with `action: "divisions"` on `/api/kiln/loop`, or `kiln_service` with `action: "divisions"`.
