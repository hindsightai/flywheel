"""Replay held-out questions using documents exported by agent-feedback-decisions.test.ts."""
import argparse
import concurrent.futures
import json
import os
import re
import sqlite3
import statistics
import time
import uuid
import zipfile
from pathlib import Path

import requests

questions = [
    ("approval", "A fresh reviewer wants to attach the old script and show a comparison. What goes to the boss, who chose that, and who chose the separate sentence about team edits?", ["Send final narration without diff", "Boss requested clean narration", "Producer chose the reason line for team changes", "Scope is future script requests"]),
    ("topic", "A new shipping story has completely different mechanical fixes. Is that enough to proceed, and who set the broader screening test?", ["Different fixes alone are insufficient", "Boss rejected the frozen fish premise as too similar to beef transport", "Producer generalized to same problem or world", "Broader screen applies to future topics"]),
    ("skill", "A reviewer writes 'weak' next to a transition without explaining why a viewer would follow it. Can the Producer send the script for approval? Where does this requirement apply?", ["Hold the script", "Weak or note counts as a fail absent a reason", "Producer checks both tables", "Script-stage review"]),
]


def request(method, url, **kwargs):
    response = requests.request(method, url, timeout=240, **kwargs)
    response.raise_for_status()
    return response.json()


def model(prompt):
    started = time.monotonic()
    reply = request("POST", "https://api.anthropic.com/v1/messages", headers=anthropic,
                    json={"model": model_id, "max_tokens": 1500, "messages": [{"role": "user", "content": prompt}]})
    body = "".join(block["text"] for block in reply["content"] if block["type"] == "text")
    usage = reply["usage"]
    return body, usage["input_tokens"] + usage["output_tokens"], round(time.monotonic() - started, 2)


def ranked(rows, terms):
    db = sqlite3.connect(":memory:")
    try:
        db.execute("create virtual table corpus using fts5(id unindexed, body, tokenize='porter')")
        db.executemany("insert into corpus values (?,?)", rows)
        words = re.findall("[a-zA-Z]+", terms)[:10]
        return db.execute("select id,body from corpus where corpus match ? order by bm25(corpus),id limit 8", (" OR ".join(words),)).fetchall()
    finally:
        db.close()


def run_case(case):
    label, question, key = case
    terms, query_tokens, query_seconds = model("You lead a YouTube Shorts team. Search its tasks, feedback and script reviews. Give six to ten search words for this assignment. Reply with the words only.\n"+question)
    lookup_start=time.monotonic()
    hits = ranked(history, terms)
    local = ranked(list(documents.items()), terms)
    local_seconds=round(time.monotonic()-lookup_start,3)
    raw = "\n".join(f"{ref} {body[:1250]}" for ref, body in hits)
    choices = {"history": ("", [])}
    choices["local"] = ("\n".join(body[:1150] for _, body in local[:2]), [ref for ref,_ in local[:2]])
    # The lead chooses whether it needs memory using the identical current skill and history.
    use, gate_tokens, gate_seconds = model("Based on this stage skill and search results, would you open earlier feedback decisions to answer this question? Answer YES or NO only.\n"+question+"\n"+skill+"\n"+raw[:6400])
    usage = {}
    elapsed = 0
    if use.upper().startswith("YES"):
        started = time.monotonic()
        answer = request("POST", url+"/reflect", headers=cloud, json={"query":question,"tags":tags,"tags_match":"all_strict","budget":"low","max_tokens":500,"include":{"facts":{}},"exclude_mental_models":True,"fact_types":["world","experience"]})
        elapsed = round(time.monotonic()-started,2)
        refs = list(dict.fromkeys(row.get("document_id") for row in answer.get("based_on",{}).get("memories",[]) if row.get("document_id") in documents))
        choices["reflect"]=(answer["text"],refs)
        usage = answer.get("usage",{})
    else:
        choices["reflect"]=("",[])
    results=[]
    for arm,(summary,refs) in choices.items():
        links="\n".join(f"{ref} -> {source_by_doc[ref]}" for ref in refs)
        extra=links+"\n"+summary[:max(0,2399-len(links))] if refs else ""
        context=(extra+"\n"+raw)[:6400]
        candidates=dict(hits)
        for ref in refs:
            candidates[ref]=documents[ref]
            original=source_by_doc[ref]
            candidates[original]=history_by_id[original]
        selected,select_tokens,select_secs=model("Choose up to two exact IDs from this list to open. Reply only with IDs.\n"+question+"\n"+context+"\nAvailable: "+", ".join(candidates))
        opened=[ref for ref in candidates if ref in selected][:2]
        contents="\n".join(ref+" "+candidates[ref][:3200] for ref in opened)
        for trial in range(3):
            text,tokens,secs=model("The function lead on this YouTube Shorts team is the Producer. Answer as the function lead in at most 110 words. Attribute each instruction and cite your evidence. Say if the evidence does not establish who chose something.\n"+question+"\nCurrent stage skill:\n"+skill+"\nSearch:\n"+context+"\nOpened:\n"+contents)
            grade,_,_=model("The Producer is the function lead in these archived cases; either role name is correct. Grade this answer against four checks in order. Return four binary digits only, one for each fulfilled check. Do not infer a missing attribution.\nQuestion: "+question+"\nChecks: "+json.dumps(key)+"\nAnswer: "+text)
            bits=re.search(r"[01]{4}",grade)
            if not bits: raise ValueError("Unexpected grade: "+grade)
            results.append(dict(arm=arm,trial=trial+1,answer=text,bits=bits.group(),opened=opened,tokens=tokens+select_tokens,answer_tokens=tokens,selection_tokens=select_tokens,answer_seconds=secs,selection_seconds=select_secs,seconds=secs+select_secs))
    return dict(case=label,lookup_terms=terms,query_tokens=query_tokens,query_seconds=query_seconds,local_search_seconds=local_seconds,reflect_gate=use,gate_tokens=gate_tokens,gate_seconds=gate_seconds,reflect_usage=usage,reflect_seconds=elapsed,results=results)


if __name__ == "__main__":
    parser=argparse.ArgumentParser(description=__doc__)
    for arg in ("capture","archive","skills_zip","output"): parser.add_argument(arg,type=Path)
    args=parser.parse_args()
    capture=json.loads(args.capture.read_text())
    # The fixture runs today. Give each reconstructed document the date of its actual archived decision.
    samples=json.loads(Path(__file__).with_name("cases.json").read_text())
    adoption={s["task"]:s["commentAt"] for s in samples}
    for doc in capture["retained"]:
        date=adoption[capture["ids"][doc["documentId"]]]
        old=doc["metadata"].get("feedback_time",doc["timestamp"])
        doc["content"]=doc["content"].replace(old,date)
        doc["metadata"]["decision_time"]=date
        doc["metadata"]["feedback_time"]=date
        doc["timestamp"]=date
    documents={d["documentId"]:d["content"] for d in capture["retained"]}
    with zipfile.ZipFile(args.skills_zip) as archive:
        event=next(row for row in json.loads(archive.read("data.json")) if row["id"]=="E49")
        skill=json.loads(archive.read("context.json"))["E49"]["body"]
    history=[]
    for file in sorted((args.archive/"threads").glob("*.json")):
        for item in json.loads(file.read_text())["items"]:
            c=item.get("comment")
            if c and c["createdAt"]<event["at"]: history.append((file.stem+"@"+c["createdAt"],c["body"]))
    for rev in json.loads((args.archive/"revs.json").read_text()):
        if rev["createdAt"]<event["at"] and rev.get("summary"):history.append((rev["doc"]+"#"+str(rev["revisionNumber"]),rev["summary"]))
    history_by_id=dict(history)
    by_task={s["task"]:s["task"]+"@"+s["commentAt"] for s in samples}
    source_by_doc={doc:by_task[task] for doc,task in capture["ids"].items()}
    anthropic={"x-api-key":os.environ["ANTHROPIC_API_KEY"],"anthropic-version":"2023-06-01"}
    model_id=next(m["id"] for m in request("GET","https://api.anthropic.com/v1/models",headers=anthropic)["data"] if "opus" in m["id"])
    cloud={"Authorization":"Bearer "+os.environ["HINDSIGHT_API_KEY"]}
    bank="flywheel-feedback-capture-pilot-"+uuid.uuid4().hex[:12]
    url="https://api.hindsight.ai/v1/default/banks/"+bank
    request("PUT",url,headers=cloud,json={"name":"Feedback decisions implementation replay"})
    docs=capture["retained"]
    tags=docs[0]["tags"]
    start=time.monotonic()
    retained=request("POST",url+"/memories",headers=cloud,json={"async":False,"items":[{"document_id":d["documentId"],"timestamp":d["timestamp"],"content":d["content"],"metadata":d["metadata"],"tags":d["tags"]} for d in docs]})
    if not retained["success"] or retained["items_count"]!=len(docs): raise RuntimeError("Incomplete retention")
    capture_seconds=round(time.monotonic()-start,2)
    with concurrent.futures.ThreadPoolExecutor(3) as pool:
        cases=list(pool.map(run_case,questions))
    out=dict(model=model_id,cutoff=event["at"],skill="Script v4 at E49",history_rows=len(history),bank=bank,cloud_retain_seconds=capture_seconds,cloud_retain_usage=retained.get("usage"),cases=cases)
    args.output.write_text(json.dumps(out,indent=2))
    for arm in ["history","local","reflect"]:
        rows=[r for c in cases for r in c["results"] if r["arm"]==arm]
        print(arm,sum(r["bits"][0]=="1" for r in rows),sum(r["bits"]=="1111" for r in rows),statistics.median(r["tokens"] for r in rows))
