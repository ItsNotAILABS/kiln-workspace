"""Kiln memory for an agent. Same computer memory. The agent does not call remember.

    from kiln_memory import KilnMemory
    memory = KilnMemory(origin, token, repo="ada/home")
    output = memory.run(lambda prompt, text: model(prompt), "Keep the ledger pull-based")

Download: /sdk/kiln_memory.py
"""

import json
import urllib.request


class KilnMemory:
    def __init__(self, origin, token, repo="", agent=""):
        self.origin = origin.rstrip("/")
        self.token = token
        self.repo = repo
        self.agent = agent
        if not self.origin:
            raise ValueError("kiln memory needs an origin")
        if not self.token:
            raise ValueError("kiln memory needs the seat token")

    def _post(self, path, body):
        payload = {"token": self.token, **body}
        if self.repo:
            payload["repoId"] = self.repo
            payload["repo"] = self.repo
        if self.agent:
            payload["agentId"] = self.agent
        req = urllib.request.Request(
            self.origin + path,
            data=json.dumps(payload).encode(),
            headers={
                "content-type": "application/json",
                "authorization": "Bearer " + self.token,
            },
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=20) as res:
            doc = json.loads(res.read().decode() or "{}")
        if doc.get("ok") is False:
            raise RuntimeError(doc.get("error") or "memory failed")
        return doc

    def load(self, text):
        doc = self._post("/api/kiln/loop", {"action": "recall", "q": str(text or "")[:400], "limit": 6})
        lines = []
        working = (doc.get("working") or {}).get("text") or ""
        if working:
            lines.append("Working: " + working)
        for hit in doc.get("hits") or []:
            bit = (hit or {}).get("text") or ""
            if not bit or bit == working:
                continue
            lines.append("- %s · %s" % ((hit or {}).get("kind") or "note", bit))
        return "\n".join(lines)

    def keep(self, text, output):
        asked = " ".join(str(text or "").split())[:240]
        said = " ".join(str(output or "").split())[:400]
        if asked:
            self._post("/api/kiln/computer/remember", {"kind": "working", "text": asked})
        if said:
            self._post("/api/kiln/computer/remember", {"kind": "episodic", "text": said})

    def run(self, fn, text):
        known = ""
        try:
            known = self.load(text)
        except Exception:
            known = ""
        prompt = (known + "\n\n" + str(text)) if known else str(text)
        output = fn(prompt, str(text))
        self.keep(text, output)
        return output
