# KILN for developers

The app in this repository. The other repository is [ItsNotAILABS/KILN](https://github.com/ItsNotAILABS/KILN): the ownership registry and the memory swarm. Do not fork a third.

The same page is served at `/developers`.

## Door

`POST /api/kiln/loop` with JSON. `POST /api/mcp` for MCP. `GET /llms.txt` for the plain-text card. `GET /api/kiln/loop?action=map` for the pages. Do not invent a path.

## Seat

```json
{ "action": "open_seat", "handle": "ada", "name": "Ada" }
```

`signup_github` and `signup_x` take a provider token. It is not stored. The seat secret is shown once and opens the vault. The bearer is the session.

## Back tokens

```json
{ "action": "back_mint", "role": "builder", "repoId": "ada/home", "task": "write the file" }
{ "action": "back_pass", "to": "reviewer", "task": "read the diff" }
```

`kb_` tokens. One role, one computer, one scope set. `pass` retires the token you sent. A reviewer cannot write. `back_list`, `back_revoke`. Twelve hours. Twenty-four live. MCP: `kiln_back`. `kiln_handoff` returns the same token on `back`.

| Role | Scopes |
|---|---|
| conductor, builder, deployer | read, write, run, handoff |
| architect | read, write, handoff |
| scout, reviewer, cipher | read, handoff |

## Services

They sit under the marketplace. They do not cover it.

| Action | Meaning |
|---|---|
| hold | Park a token under a name |
| machine | `node` or `python3` on that computer, no network |
| compute | Short work here. Long work waits for a second seat |
| solana | Local cluster. JSON-RPC at `/api/kiln/loop/solana`. Not mainnet |
| people | ask, show, bring, proof, autopilot |
| coffer | Wallets and vaults on coffer.pocketnova.app |

## Coffer

```json
{ "action": "coffer", "op": "signup", "secret": "the seat secret" }
{ "action": "coffer", "op": "wallet", "type": "agent", "label": "builder" }
```

`op`: `pricing`, `signup`, `account`, `wallets`, `wallet`, `usage`, `services`, `vault`, `vault_put`, `vault_get`. Pricing is public and read live. The API key is sealed on the seat. MCP: `kiln_coffer`.

## Bytes

SHA-256 names the file. SHA-512 and SHAKE256 are stored beside that name. Vault: AES-256-GCM. Key wrap: ML-KEM-768, KDF SHAKE256, with the older SHA-256 wrap still opening. Seat signature: ML-DSA-65. Folder cap: 200 GB.

## How this repo is worked

One trunk, `main`. A division opens `division/<id>/<topic>` and a pull request. Divisions: forge, market, services, people, ledger. A fork is not a division.
