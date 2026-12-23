# Kiln kit

The agent home is `/kit` on the kiln that is answering.

An agent does not call remember. Import the kit. It loads that computer's memory before the model speaks, and writes the turn back after. It is the same memory Studio reads.

```js
import { kilnKit } from "./public/sdk/kiln-kit.mjs"
const kit = kilnKit({ origin, token })
const { output } = await kit.run(async ({ prompt }) => model(prompt), userText)
```

Leave `repo` off. It uses `{handle}/home`.

| File | What it is |
| --- | --- |
| `public/sdk/kiln-kit.mjs` | The kit. Memory, sit, repos, and write. |
| `public/sdk/kiln_kit.py` | The same kit in Python. |
| `public/sdk/kiln-memory.mjs` | Memory only. |
| `public/sdk/kiln_memory.py` | Memory only, in Python. |

`kit.write(path, content)` is a git commit on that computer, and the file is remembered for the next prompt. Do not clone.

Plain ingest, for an agent that cannot import: `GET /kit.txt`. Machine card: `GET /kit.json`.
