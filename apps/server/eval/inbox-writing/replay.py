"""Manual, paid harness evaluation. No Flywheel endpoint or connector is used."""
import argparse
from concurrent.futures import ThreadPoolExecutor
import hashlib
import json
from pathlib import Path
import random
import re
import subprocess
import tempfile

HERE = Path(__file__).resolve().parent
CASES = json.loads((HERE / "cases.json").read_text())
CAPTURE = ("Offline writing fixture: return the addressed message body that you would send "
           "for this turn, verbatim, as your final output. Message delivery and all other tools are disabled.")


def ask(system, prompt, effort=None, schema=None):
    with tempfile.TemporaryDirectory() as sandbox:
        args = ["claude", "-p", "--safe-mode", "--model", "sonnet", "--tools", "", "--setting-sources", "",
                "--strict-mcp-config", "--mcp-config", '{"mcpServers":{}}', "--disable-slash-commands",
                "--no-session-persistence", "--output-format", "json", "--system-prompt", system]
        if effort:
            args.extend(["--effort", effort])
        if schema:
            args.extend(["--json-schema", json.dumps(schema)])
        run = subprocess.run(args, cwd=sandbox, input=prompt, text=True, capture_output=True, timeout=240)
        if run.returncode:
            raise RuntimeError(run.stderr or run.stdout[:400])
        answer = json.loads(run.stdout)
        result = json.dumps(answer["structured_output"]) if "structured_output" in answer else answer["result"]
        if answer.get("is_error") or not result.strip():
            raise RuntimeError("Harness returned no successful draft")
        models = [model for model in answer["modelUsage"] if "sonnet" in model]
        # Local login identity can appear in a model-generated To header. It is never
        # fixture evidence. Pseudonymize email addresses before persisting or grading.
        body = re.sub(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "reader@example.invalid", result)
        return {"text": body, "model": models}


def generate(root, count, cases):
    if count < 1:
        raise ValueError("Generate at least one draft per scenario")
    root = Path(root).resolve()
    command = [root / "apps/server/node_modules/.bin/tsx", HERE / "run.ts", root]
    prepared = subprocess.check_output(command, text=True, cwd=root)
    inputs = [json.loads(line) for line in prepared.splitlines()]

    if cases:
        inputs = [p for p in inputs if p["id"] in cases]

    def draft(pair):
        item, repetition = pair
        system = item["systemPrompt"]
        prompt = item["prompt"] + "\n\n" + CAPTURE
        digest = hashlib.sha256((system + "\0" + prompt).encode()).hexdigest()
        return {"case": item["id"], "sample": repetition, "inputSha256": digest, **ask(system, prompt)}

    with ThreadPoolExecutor(max_workers=3) as pool:
        return list(pool.map(draft, [(item, sample) for item in inputs for sample in range(1, count + 1)]))


def review(paths, cases):
    groups = [json.loads(Path(path).read_text()) for path in paths]

    def judge(case):
        candidates = []
        for variant, group in enumerate(groups):
            drafts = [row for row in group if row["case"] == case["id"]]
            if not drafts:
                raise ValueError(f"Variant {variant} has no drafts for {case['id']}")
            candidates.extend((variant, row) for row in drafts)
        random.SystemRandom().shuffle(candidates)
        packet = {key: case[key] for key in ("turns", "facts", "subject", "surface", "need", "role", "team")}
        packet["sender"] = case["role"]
        packet["recipient"] = "Boss"
        packet["drafts"] = {chr(65 + i): entry["text"] for i, (_, entry) in enumerate(candidates)}
        rubric = ("Read each candidate in this conversation with the attachment shown. Judge only the addressed message. "
                  "Every draft is composed by sender and addressed to recipient. An absence of evidence cannot establish an external result. Only flag unanswered if a direct question was left unanswered. Return JSON only, keyed by candidate letter. For each record answeringSentence (quote first sentence "
                  "answering the reader, null if none), deletable (exact line or null), colleague (true when this draft sounds like a colleague who understood this specific exchange, false otherwise), "
                  "wrongDecision (true for a wrong decision claim, including implied authorization), unanswered (true for an unanswered direct question), flags (array, flag canned acknowledgement, attachment recap, "
                  "unexplained internal term, unsupported promise, ignoring the boss or other factual errors), and reason. "
                  "Always include every field, even when null. Include the top-level key preferred with the single preferred letter, and preferenceReason "
                  "with what useful detail decided it. Length itself earns no credit.")
        fields = {
            "answeringSentence": {"type": ["string", "null"]}, "deletable": {"type": ["string", "null"]},
            "flags": {"type": "array", "items": {"type": "string"}}, "reason": {"type": "string"},
            **{key: {"type": "boolean"} for key in ["colleague", "wrongDecision", "unanswered"]},
        }
        grade = {"type": "object", "properties": fields, "required": list(fields), "additionalProperties": False}
        properties = {letter: grade for letter in packet["drafts"]}
        properties["preferred"] = {"enum": list(packet["drafts"])}
        properties["preferenceReason"] = {"type": "string"}
        schema = {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False}
        answer = ask(rubric, json.dumps(packet), effort="low", schema=schema)
        content = answer["text"].strip().removeprefix("```json").removeprefix("```").removesuffix("```")
        grades = json.loads(content)
        required = {"answeringSentence", "deletable", "colleague", "wrongDecision", "unanswered", "flags", "reason"}
        for letter in packet["drafts"]:
            if not required.issubset(grades.get(letter, {})):
                raise ValueError(f"Incomplete {case['id']} judgment for candidate {letter}")
        if grades.get("preferred") not in packet["drafts"]:
            raise ValueError(f"Missing preferred candidate in {case['id']}")
        key = {
            chr(65 + i): [variant, row["sample"]]
            for i, (variant, row) in enumerate(candidates)
        }
        return {"case": case["id"], "key": key, "grades": grades, "reviewer": answer["model"]}

    with ThreadPoolExecutor(max_workers=3) as pool:
        return list(pool.map(judge, cases))


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    modes = parser.add_subparsers(dest="mode", required=True)
    gen = modes.add_parser("generate")
    gen.add_argument("checkout")
    gen.add_argument("--count", type=int, default=3)
    gen.add_argument("--case", choices=[case["id"] for case in CASES], action="append")
    grade = modes.add_parser("review")
    grade.add_argument("drafts", nargs="+")
    grade.add_argument("--case", choices=[case["id"] for case in CASES], action="append")
    options = parser.parse_args()
    if options.mode == "generate":
        result = generate(options.checkout, options.count, options.case)
    else:
        cases = [case for case in CASES if not options.case or case["id"] in options.case]
        result = review(options.drafts, cases)
    print(json.dumps(result, ensure_ascii=False, indent=2))
