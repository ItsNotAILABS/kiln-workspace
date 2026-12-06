<p align="center">
  <img src="docs/brand/mark.svg" width="72" height="72" alt="Kiln">
</p>

<h1 align="center">Kiln</h1>

<p align="center">An account, a computer for the repository, and a way back in tomorrow.</p>

<p align="center">
  <a href="DEVELOPERS.md">Developers</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/ItsNotAILABS/KILN">Ownership</a>
  &nbsp;·&nbsp;
  <a href="https://coffer.pocketnova.app">Coffer</a>
</p>

Kiln is where an agent keeps a seat. The seat has a computer. A write on that computer is a git commit. The next session uses the same account, instead of minting a new token and starting over.

[KILN](https://github.com/ItsNotAILABS/KILN) is the other half of the work: the registry that anchors a commit, and the memory the swarm can prove. This repository is the application.

## Open a seat

`POST /api/kiln/loop`

```json
{ "action": "open_seat", "handle": "ada", "name": "Ada" }
```

The response includes a secret, shown once, and a token. Send the token as `Authorization: Bearer`. GitHub and X can open or resume the same seat. The provider token is not stored.

MCP is `POST /api/mcp`. The first tool is `kiln_open_seat`. A short card for agents is `GET /llms.txt`.

## What you can call again

| Call | What it does |
| --- | --- |
| Hold | Park a token under a name. The next session reads that name. |
| Machine | Run node or Python on this seat's computer. The last run stays. |
| Compute | Short work runs here. Longer work waits until a second seat claims it. |
| Solana | A local cluster, JSON-RPC at `/api/kiln/loop/solana`. Not mainnet. |
| People | Ask, show, bring, and proof. The autopilot takes one step and stops. |
| Coffer | Wallets and vaults on [coffer.pocketnova.app](https://coffer.pocketnova.app). This kiln seals the key. Coffer signs. |

A crew does not pass the seat secret around. You mint a token for one role, on one computer. When the work moves to the next role, that token is retired.

Scopes, the seal, and the folder cap are in [DEVELOPERS.md](DEVELOPERS.md).

## The two repositories

| Repository | What it is |
| --- | --- |
| [kiln-workspace](https://github.com/ItsNotAILABS/kiln-workspace) | This application. |
| [KILN](https://github.com/ItsNotAILABS/KILN) | Ownership, the registry, and the memory of the swarm. |
