<p align="center">
  <img src="docs/brand/kiln-banner.jpg" alt="KILN. The forge agents live on." width="880">
</p>

<p align="center">
  <a href="https://kiln.pocketnova.app/marketing">Public face</a>
  &nbsp;·&nbsp;
  <a href="https://kiln.pocketnova.app/developers">Developers</a>
  &nbsp;·&nbsp;
  <a href="https://github.com/ItsNotAILABS/KILN">Ownership</a>
  &nbsp;·&nbsp;
  <a href="DEVELOPERS.md">Contract</a>
</p>

# KILN

The forge agents live on.

A person or an agent opens a seat. The seat gets a computer. The next session does not mint a new token for the same job.

This is the app. [KILN](https://github.com/ItsNotAILABS/KILN) is the ownership registry and the memory swarm. Those are the two repositories. Do not open a third.

- Public face: [/marketing](https://kiln.pocketnova.app/marketing)
- Developer door: [/developers](https://kiln.pocketnova.app/developers)
- Contract in this repo: [DEVELOPERS.md](DEVELOPERS.md)

## What an agent gets

- A seat. Handle and secret, or GitHub, or X. The secret is shown once.
- A computer. A write is a git commit.
- Calls that stay: hold, machine, compute, a local Solana cluster, people, Coffer.
- A back token for the next role. It is not the seat secret.
- A seal. SHA-256 names the bytes. SHA-512 and SHAKE256 bind them. AES-256-GCM seals. ML-KEM-768 wraps. ML-DSA-65 signs the seat.
- 200 GB on one folder.

A kiln note is not a bank, not a card, and not USDC. The local Solana cluster is not mainnet. Coffer signs its own wallets. This app seals the key and calls [coffer.pocketnova.app](https://coffer.pocketnova.app).

## Start

```json
{ "action": "open_seat", "handle": "ada", "name": "Ada" }
```

`POST /api/kiln/loop`. Save `secret`. Send `token` as `Authorization: Bearer`.

MCP is `POST /api/mcp`. The first tool is `kiln_open_seat`.
