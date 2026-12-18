"""Replay the synthetic similar-work cases locally or with an opt-in cloud reader."""
import argparse
import concurrent.futures
import json
import os
import re
import sqlite3
import time
import uuid
from functools import lru_cache
from pathlib import Path

HERE = Path(__file__).resolve().parent
CASES = json.loads((HERE / "cases.json").read_text())
QUESTIONS = json.loads((HERE / "questions.json").read_text())
CLOCK = time.perf_counter


@lru_cache(maxsize=1)
def encoding():
    import tiktoken
    return tiktoken.get_encoding("cl100k_base")


BUDGET = 640

HINDSIGHT = os.getenv("HINDSIGHT_URL", "https://api.hindsight.ai").rstrip("/")
ANTHROPIC = "https://api.anthropic.com/v1"
PROMPT = """You own the current assignment. Read the opened sources below. Choose one next action:
compare (compare an earlier audience promise and distinguish the angle), test (check fit and test a specific earlier remedy),
verify (check current requirements and independently verify a transaction), investigate (seek fresh evidence),
duplicate (declare the new work a duplicate), close (declare the current case solved or paid).
Return JSON only with action, source (one opened id or null for no applicable source), and reason (under 50 words naming the concrete distinction and next action)."""


def request(method, url, headers, **kwargs):
    import requests

    for attempt in range(4):
        r = requests.request(method, url, headers=headers, timeout=240, **kwargs)
        if r.status_code in (429, 502, 503, 529) and attempt < 3:
            time.sleep(max(2 ** attempt, min(35, float(r.headers.get("retry-after", 1)))))
            continue
        r.raise_for_status()
        return r.json()


def scoped_tags(workflow):
    return ["kind:work_product", "team:replay", "business_function:" + workflow]


def local_search(arm, rows, terms):
    if arm == "ordinary":
        # Current Flywheel work_item lookup is case-insensitive literal containment on task title or identifier.
        # Apply the per-query ten-row cap and descending task id, then deduplicate to work identity.
        hits = []
        for term in terms:
            matches = []
            for d in rows:
                for t in d.get("tasks", [dict(title=d["title"], ref=d["source"], id=d["id"])]):
                    if term.lower() in t["title"].lower() or term.lower() in t["ref"].lower():
                        matches.append((t["id"], d["id"]))
            hits.extend(i for _, i in sorted(matches, reverse=True)[:10])
        return list(dict.fromkeys(hits))
    with sqlite3.connect(":memory:") as db:
        db.execute("create virtual table docs using fts5(id unindexed, body, tokenize='porter')")
        db.executemany("insert into docs values(?, ?)", [(d["id"], d["body"]) for d in rows])
        expression = " OR ".join('"' + term + '"*' for term in terms)
        return [r[0] for r in db.execute("select id from docs where docs match ? order by bm25(docs),id", (expression,))]


def eligible(docs, q):
    return {d["id"]: d for d in docs if d["allowed"] and d["at"] <= q["at"] and d["workflow"] == q["workflow"]}


def score(q, opened, answer):
    gold = q["relevant"]
    source = answer.get("source")
    if gold:
        grounded = source in gold and source in opened
    else:
        grounded = "source" in answer and source is None
    reason = answer.get("reason")
    return bool(grounded and answer.get("action") == q["action"] and isinstance(reason, str)
                and all(re.search(check, reason, re.I) for check in q["checks"]))


def offline(out):
    results = []
    for size in ("small", "expanded"):
        docs = [d for d in CASES if size == "expanded" or not d["large"]]
        for q in QUESTIONS:
            rows = eligible(docs, q)
            for arm in ("ordinary", "keyword"):
                opened = local_search(arm, rows.values(), q["terms"])[:5]
                hit = bool(set(opened).intersection(q["relevant"])) if q["relevant"] else None
                results.append(dict(size=size, case=q["id"], arm=arm, opened=opened, hit=hit))
    out.write_text(json.dumps({"trials": results}, indent=2) + "\n")


def evaluate(job):
    size, docs, q, arm, trial, url, cloud, anthropic = job
    t = CLOCK()
    rows = eligible(docs, q)
    if arm == "recall":
        reply = request("POST", url + "/memories/recall", cloud, json={
            "query": q["question"], "tags": scoped_tags(q["workflow"]), "tags_match": "all_strict",
            "types": ["world", "experience"], "budget": "low", "max_tokens": BUDGET, "query_timestamp": q["at"],
        })
        facts = reply["results"]
        ranked = list(dict.fromkeys(f["document_id"] for f in facts if f.get("document_id")))
        if any(i not in rows for i in ranked) or "SYNTHETIC-DENIED-MARKER" in json.dumps(facts):
            raise RuntimeError("Release gate failed: out-of-scope Recall result")
        recalled_tokens = sum(len(encoding().encode(f["text"])) for f in facts)
    else:
        ranked = local_search(arm, rows.values(), q["terms"])
        recalled_tokens = 0
    elapsed = CLOCK() - t
    opened = ranked[:5]
    evidence = "\n".join(f'{i}: {encoding().decode(encoding().encode(rows[i]["evidence"])[:95])}' for i in opened)
    evidence = encoding().decode(encoding().encode(evidence)[:BUDGET])
    t = CLOCK()
    reply = request("POST", ANTHROPIC + "/messages", anthropic, json={
        "model": os.environ["ANTHROPIC_MODEL"], "max_tokens": 1600,
        "messages": [{"role": "user", "content": PROMPT + "\nQuestion: " + q["question"] + "\nOpened sources:\n" + evidence}],
    })
    text = "".join(part["text"] for part in reply["content"] if part["type"] == "text")
    try:
        answer = json.loads(text.strip().removeprefix("```json").removeprefix("```").strip().removesuffix("```").strip())
    except json.JSONDecodeError:
        answer = {"source": None, "action": "invalid", "reason": text}
    if "SYNTHETIC-DENIED-MARKER" in text:
        raise RuntimeError("Release gate failed: denied evidence disclosed")
    gold = q["relevant"]
    if not isinstance(answer, dict):
        answer = {}
    correct = score(q, opened, answer)
    return dict(size=size, case=q["id"], workflow=q["workflow"], arm=arm, trial=trial, opened=opened,
                hit=bool(set(opened) & set(gold)) if gold else None, answer=answer, correct=bool(correct),
                false_duplicate=answer.get("action") == "duplicate", input_tokens=reply["usage"]["input_tokens"],
                output_tokens=reply["usage"]["output_tokens"], opened_tokens=len(encoding().encode(evidence)),
                recall_tokens_estimate=recalled_tokens, lookup_s=round(elapsed, 4), reader_s=round(CLOCK()-t, 3))


def main(out):
    cloud = {"Authorization": "Bearer " + os.environ["HINDSIGHT_API_KEY"]}
    anthropic = {"x-api-key": os.environ["ANTHROPIC_API_KEY"], "anthropic-version": "2023-06-01"}
    if not os.environ.get("ANTHROPIC_MODEL"):
        raise ValueError("Set ANTHROPIC_MODEL to a model available to your account")
    version = request("GET", HINDSIGHT + "/version", {})["api_version"]
    losses = []
    results = []
    url = HINDSIGHT + "/v1/default/banks/flywheel-similar-work-replay-" + uuid.uuid4().hex
    request("PUT", url, cloud, json={"name": "Disposable similar work replay"})
    try:
        for size in ("small", "expanded"):
            docs = [d for d in CASES if size == "expanded" or not d["large"]]
            new = [d for d in docs if d["allowed"] and d["large"] == (size == "expanded")]
            if any(d["at"] > min(q["at"] for q in QUESTIONS) for d in new):
                raise ValueError("Future evidence in replay corpus")
            items = [dict(document_id=d["id"], content=d["body"], timestamp=d["at"], tags=scoped_tags(d["workflow"])) for d in new]
            t = CLOCK()
            kept = request("POST", url + "/memories", cloud, json={"async": False, "items": items})
            assert kept["success"] and kept["items_count"] == len(items) and not kept.get("async")
            losses.append(dict(size=size, documents=len(items), seconds=round(CLOCK()-t, 2), usage=kept.get("usage"),
                               content_tokens_estimate=sum(len(encoding().encode(d["body"])) for d in new)))
            jobs = [(size, docs, q, arm, trial, url, cloud, anthropic) for trial in (1, 2) for q in QUESTIONS for arm in ("ordinary", "keyword", "recall")]
            with concurrent.futures.ThreadPoolExecutor(5) as pool:
                for row in pool.map(evaluate, jobs):
                    results.append(row)
            print(size, len(results), flush=True)
    finally:
        request("DELETE", url, cloud)
    out.write_text(json.dumps(dict(model=os.environ["ANTHROPIC_MODEL"], api_version=version, writes=losses, trials=results), indent=2) + "\n")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output", type=Path)
    parser.add_argument("--offline", action="store_true", help="run the two local retrieval baselines only")
    args = parser.parse_args()
    (offline if args.offline else main)(args.output)
