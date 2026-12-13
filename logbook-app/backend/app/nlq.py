"""Turns a plain-English question into a structured plan over the user's real logbook columns and values.

Pure functions, no database and no external service: the plan is only built from the column names and the
distinct cell values that were read (with permission checks) from PostgreSQL for the selected logbooks.
insights.py runs the plan with its existing, parameterised SQL builders, so nothing here can touch data.
"""
import re

STOP = set("""a an the of in on at for to and or with by from is are was were be been being do does did have has had show list
give me tell find get what which who whom whose how many much all any every each please can you i we my our their its this
that these those there than then also only just across between among selected logbook logbooks data record records row rows
entries entry about calculate compute display""".split())
GENERIC = {"name", "no", "number", "id", "date", "type", "code", "remark", "note", "sl", "s"}
SYNONYMS = [
    {"cost", "price", "amount", "expense", "charge", "spend", "spent", "rate", "value"},
    {"production", "output", "produced", "produce", "quantity", "qty", "unit", "yield", "made"},
    {"downtime", "stoppage", "breakdown"},
    {"hour", "time", "duration", "hrs"},
    {"temperature", "temp"},
    {"status", "state"},
    {"machine", "equipment", "asset"},
]
NEGATE = {"not", "except", "excluding", "exclude", "without"}
AGG_WORDS = [("avg", r"\b(average|mean|avg)\b"), ("max", r"\b(highest|maximum|max|largest|biggest|peak)\b"),
             ("min", r"\b(lowest|minimum|min|smallest)\b"), ("sum", r"\b(total|sum|overall|combined|altogether)\b")]
CMP = [(r"more than|greater than|higher than|above|over|exceed(?:s|ing)?", "gt"), (r"at least|minimum of", "gte"),
       (r"less than|lower than|below|under|fewer than", "lt"), (r"at most|up to", "lte"), (r"equal to|equals|exactly", "eq")]
MAX_VALUES = 60  # a column with more distinct values than this is free text, not a category


def stem(w: str) -> str:
    if len(w) <= 3 or w.isdigit():
        return w
    if w.endswith("ies"):
        return w[:-3] + "y"
    if w.endswith("sses"):
        return w[:-2]
    if w.endswith("s") and not w.endswith(("ss", "us", "is")):
        return w[:-1]
    return w


def toks(text: str) -> list[tuple[str, int]]:
    """(stemmed word, character offset) for every word or number."""
    return [(stem(m.group()), m.start()) for m in re.finditer(r"[a-z0-9]+(?:\.[0-9]+)?", (text or "").lower())]


def _syn(word: str) -> set[str]:
    out = set()
    for g in SYNONYMS:
        if word in g:
            out |= g
    return out


def match_columns(q: list[tuple[str, int]], cols: list[dict]) -> list[dict]:
    """Columns the question talks about, in the order they are mentioned."""
    words = {w for w, _ in q}
    expanded = set().union(*[_syn(w) for w in words]) if words else set()
    found = []
    for c in cols:
        ct = [t for t, _ in toks(c["name"]) if t not in STOP]
        if not ct:
            continue
        hit = [t for t in ct if t in words]
        near = [t for t in ct if t not in words and t in expanded]
        score = (len(hit) + 0.6 * len(near)) / len(ct)
        real = [t for t in hit + near if t not in GENERIC and not t.replace(".", "").isdigit()]
        if score < 0.5 or not (real or (score == 1 and all(t in GENERIC for t in ct))):
            continue
        pos = min([p for t, p in q if t in hit] or [p for t, p in q if t in near] or [10**6])
        found.append({**c, "score": score, "pos": pos})
    found.sort(key=lambda c: (c["pos"], -c["score"]))
    return found


def match_values(q, cols):
    """Cell values mentioned in the question, e.g. 'pending' -> Status = Pending (or <> after 'not')."""
    qs = [w for w, _ in q]
    spans = []
    for c in cols:
        if c["type"] != "text" or not c.get("values"):
            continue
        for raw, n in c["values"].items():
            vt = [w for w, _ in toks(raw)]
            if not vt or len(raw.strip()) < 2 or raw.strip().replace(".", "").isdigit() or all(w in STOP for w in vt):
                continue
            for i in range(len(qs) - len(vt) + 1):
                if qs[i:i + len(vt)] == vt:
                    spans.append({"start": i, "end": i + len(vt), "column": c["name"], "value": raw, "n": n,
                                  "negate": bool(NEGATE & set(qs[max(0, i - 2):i]))})
    spans.sort(key=lambda s: (-(s["end"] - s["start"]), -s["n"]))  # longest phrase first, then the most common column
    taken, out = set(), []
    for s in spans:
        r = set(range(s["start"], s["end"]))
        if r & taken:
            continue
        taken |= r
        out.append(s)
    return out


def interpret(question: str, cols: list[dict], tables: list[str]) -> dict:
    ql = question.lower()
    q = toks(question)
    mentioned = match_columns(q, cols)
    nums = [c for c in mentioned if c["type"] == "number"]
    texts = [c for c in mentioned if c["type"] == "text"]
    dates = [c for c in mentioned if c["type"] == "date"]
    values = match_values(q, cols)
    plan = {"intent": "records", "agg": None, "num_cols": [c["name"] for c in nums[:3]], "subject": texts[0]["name"] if texts else None,
            "group": {"by": "none", "column": None}, "conditions": [], "table": None, "problem": None, "topn": 15, "sort": None, "limit": None, "text": None}

    for s in values:  # a value found in the question becomes a filter
        plan["conditions"].append({"column": s["column"], "op": "ne" if s["negate"] else "eq", "value": s["value"]})
    for rx, op in CMP:  # "above 500" applies to the numeric column mentioned before it, else the first one
        for m in re.finditer(rf"\b(?:{rx})\s*(-?\d+(?:\.\d+)?)", ql):
            before = [c for c in nums if c["pos"] <= m.start()]
            target = (before[-1] if before else nums[0]) if nums else None
            if target:
                plan["conditions"].append({"column": target["name"], "op": op, "value": m.group(m.lastindex)})
    qwords = [w for w, _ in q]
    for t in tables:  # "... in the maintenance sheet"
        tt = [w for w, _ in toks(t)]
        if tt and len(t) > 2 and any(qwords[i:i + len(tt)] == tt for i in range(len(qwords) - len(tt) + 1)) and not texts and not values:
            plan["table"] = t
    top = re.search(r"\btop\s+(\d+)", ql)
    if top:
        plan["topn"] = max(1, min(50, int(top.group(1))))

    # free text ("containing 'pump'") and a row limit ("top 5", "latest 10")
    mt = re.search(r"""(?:contain(?:s|ing)?|mention(?:s|ing)?|with the (?:word|text)|matching|search(?: for)?)\s+["']?([^"'?.,]+?)["']?\s*(?:$|[?.,]|\b(?:and|sorted|ordered|in|by)\b)""", question, re.I) \
        or re.search(r"""["']([^"']{2,60})["']""", question)
    if mt and mt.group(1).strip() and mt.group(1).strip().lower() not in STOP:
        plan["text"] = mt.group(1).strip()
    lim = re.search(r"\b(?:top|first|latest|last|newest|oldest)\s+(\d+)\b", ql)
    if lim:
        plan["limit"] = max(1, min(1000, int(lim.group(1))))

    # sorting ("sort by cost", "highest cost first", "latest first")
    sm = re.search(r"\b(?:sort(?:ed)?|order(?:ed)?|rank(?:ed)?|arrange(?:d)?)\s+(?:\w+\s+){0,2}?by\b", ql)
    desc = bool(re.search(r"\b(descending|desc|highest|largest|biggest|latest|newest|most recent|high to low|top)\b", ql))
    asc = bool(re.search(r"\b(ascending|asc|lowest|smallest|oldest|earliest|low to high)\b", ql))
    if sm:
        after = [c for c in mentioned if c["pos"] > sm.end()]
        if after:
            plan["sort"] = {"column": after[0]["name"], "desc": desc and not (asc and not desc)}
    elif (desc or asc) and re.search(r"\bfirst\b|\blatest\b|\bnewest\b|\boldest\b|\bearliest\b", ql) and (nums or dates) and not re.search(r"\b(total|sum|average|mean|how many|count)\b", ql):
        c = (nums or dates)[0]
        plan["sort"] = {"column": c["name"], "desc": desc and not asc}
    elif lim and (nums or dates) and re.search(r"\b(top|latest|newest)\b", ql) and not re.search(r"\b(total|sum|average|mean|how many|count)\b", ql):
        plan["sort"] = {"column": (nums or dates)[0]["name"], "desc": True}
    elif lim and re.search(r"\b(oldest|earliest)\b", ql) and (nums or dates):
        plan["sort"] = {"column": (nums or dates)[0]["name"], "desc": False}

    # grouping ("by machine"); the "by" of "sorted by cost" is a sort, not a group
    g = plan["group"]
    gq = ql[:sm.start()] + " " + ql[sm.end():] if sm else ql
    if re.search(r"\b(monthly|per month|each month|by month|month[- ]wise|every month)\b", gq):
        g["by"] = "month"
    elif re.search(r"\b(daily|per day|each day|by day|day[- ]wise|every day)\b", gq):
        g["by"] = "day"
    else:
        for c in texts:
            if re.search(rf"\b(by|per|each|every|wise)\s+(?:[a-z]+\s+){{0,2}}{re.escape(c['name'].lower().split()[0][:4])}", gq) \
                    or re.search(rf"{re.escape(c['name'].lower().split()[0][:4])}[a-z]*[- ]wise", gq):
                g["by"], g["column"] = "column", c["name"]
                break
        else:
            if re.search(r"\b(per logbook|each logbook|by logbook|logbook[- ]wise|compare|comparison|versus|vs)\b", ql) or \
                    re.search(r"\bacross\s+(the\s+)?(selected\s+)?logbooks\b", gq):
                g["by"] = "logbook"

    agg = next((a for a, rx in AGG_WORDS if re.search(rx, ql)), None)
    if plan["sort"] and agg in ("max", "min"):  # "highest cost first" is a sort, not an aggregate
        agg = None
    if re.search(r"\b(summar(?:y|ize|ise)|overview)\b", ql):
        plan["intent"] = "summary"
    elif re.search(r"\b(most (?:frequent(?:ly)?|often|common(?:ly)?|used)|frequent(?:ly)?|commonly used|used most|top \d+)\b", ql):
        plan["intent"] = "frequency"
        if not texts:
            plan["problem"] = "Say which column to rank, for example 'most frequently used spare parts'."
    elif nums and not plan["sort"] and (agg or g["by"] != "none" or re.search(r"\b(compare|comparison|trend|calculate)\b", ql)):
        plan["intent"], plan["agg"] = "group" if g["by"] != "none" else "aggregate", agg or "sum"
        if g["by"] == "none" and agg in ("max", "min") and plan["subject"]:  # "which machine has the highest cost"
            plan["intent"], g["by"], g["column"] = "group", "column", plan["subject"]
    elif agg and not nums:
        plan["problem"] = "I could not tell which numbers you mean. Name a numeric column, for example 'total cost'."
        plan["intent"] = "aggregate"
    elif re.search(r"\b(how many|count|number of)\b", ql):
        plan["intent"] = "group" if g["by"] != "none" else "count"
        plan["agg"] = "count"
    elif g["by"] != "none":
        plan["intent"], plan["agg"] = "group", "count"

    listing = re.search(r"\b(show|list|display|all|every|everything|records?|rows?|entries|data)\b", ql)
    if plan["intent"] == "records" and not (plan["conditions"] or plan["subject"] or plan["table"] or plan["text"] or plan["sort"] or dates or listing):
        plan["problem"] = "I could not match your question to any column or value in the selected logbooks."
    return plan
