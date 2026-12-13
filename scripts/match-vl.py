#!/usr/bin/env python3
"""Match OpenBoulderMap problems to Vertical Life (8a.nu) boulder data.

Step 0 of the VL integration: builds an explicit OSM problem ID -> VL boulder
mapping from OpenBoulderMap's static index (`tiles/climbing-index.json`) and
`vl-scraper`'s JSONL datasets (`boulders.jsonl` and `ascents.jsonl`).

Outputs:
  tiles/vl-data.json            Compact runtime dataset loaded by the frontend
  data/vl-mapping-report.json   Auditable mapping report (matches + unmatched)

Usage:
  python3 scripts/match-vl.py \
    --obm tiles/climbing-index.json \
    --vl-dir ../vl-scraper/data \
    --out tiles/vl-data.json \
    --report data/vl-mapping-report.json
"""
from __future__ import annotations

import argparse
from collections import defaultdict
from difflib import SequenceMatcher
import json
from pathlib import Path
import re
import sys
import unicodedata
from typing import Any


# Canonical Font grades ordered by difficulty (index used only for match proximity).
FONT_ORDER = [
    "1", "2", "3", "3+", "4", "4+", "5", "5+",
    "5a", "5a+", "5b", "5b+", "5c", "5c+",
    "6a", "6a+", "6b", "6b+", "6c", "6c+",
    "7a", "7a+", "7b", "7b+", "7c", "7c+",
    "8a", "8a+", "8b", "8b+", "8c", "8c+", "9a",
]
FONT_RANK = {g: i for i, g in enumerate(FONT_ORDER)}

# Approximate ordinal position on the same scale for Hueco (V) grades,
# strictly used as a matching heuristic when comparing OSM Hueco vs VL Font.
HUECO_APPROX_RANK = {
    "vb": 3, "v0-": 4, "v0": 5, "v0+": 6,
    "v1": 8, "v1+": 9, "v2": 11, "v2+": 12,
    "v3": 14, "v3+": 15, "v4": 16, "v4+": 17,
    "v5": 18, "v5+": 19, "v6": 20, "v6+": 20.5,
    "v7": 21, "v7+": 21.5, "v8": 22, "v8+": 22.5,
    "v9": 23, "v9+": 23.5, "v10": 24, "v11": 26,
    "v12": 27, "v13": 28, "v14": 29, "v15": 30,
    "v16": 31, "v17": 32,
}

# Explicit area-name aliases (normalized OBM area name -> list of normalized VL crag names).
AREA_ALIASES: dict[str, list[str]] = {
    "gottardo": ["gottardo", "gottardo gotthardpass"],
    "goschenen": ["gottardo", "gottardo gotthardpass", "sustenpass"],
    "valle dell orco": ["ceresole reale"],
    "camp 4 climbing": ["camp 4"],
    "the powerlinez climbing area": ["powerlinez"],
    "tokerud buldrefelt": ["tokerud"],
}

# Tight geographic fallbacks (south, west, north, east) for well-known crags
# whose OSM problems may not yet belong to a named OSM climbing=area relation.
GEO_CRAG_BOXES: list[tuple[tuple[float, float, float, float], list[str]]] = [
    ((46.40, 8.80, 46.46, 8.90), ["chironico"]),
    ((46.53, 8.50, 46.68, 8.62), ["gottardo", "gottardo gotthardpass"]),
    ((46.53, 9.40, 46.60, 9.47), ["magic wood"]),
    ((46.27, 8.98, 46.32, 9.05), ["cresciano"]),
    ((46.28, 8.75, 46.33, 8.82), ["brione"]),
    ((47.05, 9.15, 47.12, 9.25), ["murgtal"]),
    ((46.70, 8.38, 46.78, 8.52), ["sustenpass"]),
    ((48.44, 2.63, 48.49, 2.70), ["rocher canon"]),
    ((48.36, 2.48, 48.41, 2.55), ["roche aux sabots", "font unknown crag"]),
    ((53.28, -1.72, 53.39, -1.55), ["stanage", "burbage valley", "curbar"]),
    ((49.55, 11.40, 49.70, 11.65), ["unknown crag"]),  # Frankenjura (filtered by country=germany below)
    ((37.72, -119.62, 37.76, -119.56), ["camp 4"]),
]

SIT_PATTERNS = [
    r"\bsit\s*start\b",
    r"\bsitting\b",
    r"\bsit\b",
    r"\bsds\b",
    r"\bsd\b",
    r"\bss\b",
    r"\bassis\b",
    r"\bass\b",
    r"\bsitzstart\b",
]
STAND_PATTERNS = [
    r"\bstand\s*start\b",
    r"\bstanding\b",
    r"\bstand\b",
    r"\bdebout\b",
]
SIT_RE = re.compile(r"(?:^|\s|\()(?:" + "|".join(SIT_PATTERNS) + r")(?:\)|$|\s)")
STAND_RE = re.compile(r"(?:^|\s|\()(?:" + "|".join(STAND_PATTERNS) + r")(?:\)|$|\s)")


def norm(text: str | None) -> str:
    if not text:
        return ""
    text = text.replace("\u2019", "'").replace("\u2018", "'").replace("\u201c", '"').replace("\u201d", '"')
    text = unicodedata.normalize("NFKD", text).encode("ascii", "ignore").decode("ascii").lower()
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return text.strip()


def split_base_and_start(raw_name: str) -> tuple[str, str]:
    """Return (base_normalized_name, inferred_start) where start in {'sit','stand',''}."""
    n = norm(raw_name)
    if not n:
        return "", ""
    inferred = ""
    if SIT_RE.search(n):
        inferred = "sit"
        base = re.sub(r"\b(?:sit\s*start|sitting|sit|sds|sd|ss|assis|ass|sitzstart)\b", " ", n)
    elif STAND_RE.search(n):
        inferred = "stand"
        base = re.sub(r"\b(?:stand\s*start|standing|stand|debout)\b", " ", n)
    else:
        base = n
    base = re.sub(r"\s+", " ", base).strip()
    return (base or n), inferred


def grade_rank(font: str, hueco: str = "") -> float | None:
    for raw in (font, hueco):
        if not raw:
            continue
        # Handle slash grades like "6B/6B+" or "V3/V4" by averaging endpoints
        parts = [p.strip().lower() for p in re.split(r"[/\-]", raw) if p.strip()]
        # Preserve V0- as a single token
        if raw.strip().lower() in HUECO_APPROX_RANK:
            return HUECO_APPROX_RANK[raw.strip().lower()]
        if raw.strip().lower() in FONT_RANK:
            return float(FONT_RANK[raw.strip().lower()])
        ranks = []
        for p in parts:
            if p in FONT_RANK:
                ranks.append(float(FONT_RANK[p]))
            elif p in HUECO_APPROX_RANK:
                ranks.append(HUECO_APPROX_RANK[p])
        if ranks:
            return sum(ranks) / len(ranks)
    return None


def levenshtein(a: str, b: str) -> int:
    if a == b:
        return 0
    if not a:
        return len(b)
    if not b:
        return len(a)
    if len(a) < len(b):
        a, b = b, a
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        curr = [i]
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr.append(min(curr[-1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def name_variants(raw_name: str) -> list[str]:
    """Generate candidate names for OSM entries with semicolon/slash alternates."""
    if not raw_name:
        return []
    parts = [raw_name]
    if ";" in raw_name:
        parts.extend(p.strip() for p in raw_name.split(";") if p.strip())
    return parts


def score_candidate(
    obm_variants: list[tuple[str, str, str]],
    obm_start: str,
    obm_grade: float | None,
    obm_subareas: set[str],
    vl: dict[str, Any],
) -> tuple[float, str] | None:
    """Return (score, match_type) or None if the candidate should not match."""
    vl_full = vl["_norm"]
    vl_base = vl["_base"]
    vl_start = vl["_start"]
    if not vl_full:
        return None

    best_name_score = -1.0
    match_type = ""

    for full, base, name_start in obm_variants:
        if not full:
            continue
        if full == vl_full:
            best_name_score = max(best_name_score, 100.0)
            match_type = "exact"
        elif base and base == vl_base and len(base) >= 2:
            # Base matches after stripping sit/stand modifiers: only allow if start
            # modifiers do not conflict (e.g. stand vs sit, or explicit sit vs bare).
            if best_name_score < 92.0:
                best_name_score = 92.0
                match_type = "base"
        elif len(base) >= 5 and len(vl_base) >= 5:
            # Never fuzzy-match problems with different numbers (e.g. "Jaune 48" vs "Jaune 4").
            if re.findall(r"\d+", base) != re.findall(r"\d+", vl_base):
                continue
            # Quick length filter before expensive fuzzy check
            if abs(len(base) - len(vl_base)) > max(3, int(0.25 * max(len(base), len(vl_base)))):
                continue
            ratio = SequenceMatcher(None, base, vl_base).ratio()
            dist = levenshtein(base, vl_base)
            min_len = min(len(base), len(vl_base))
            if ratio >= 0.88 or (dist == 1 and min_len >= 5) or (dist <= 2 and min_len >= 10 and ratio >= 0.82):
                cand = 70.0 + 20.0 * ratio
                if cand > best_name_score:
                    best_name_score = cand
                    match_type = "fuzzy"

    if best_name_score < 0:
        return None

    # Grade proximity check
    vl_grade = vl["_grade"]
    grade_bonus = 0.0
    if obm_grade is not None and vl_grade is not None:
        diff = abs(obm_grade - vl_grade)
        if diff <= 0.5:
            grade_bonus = 14.0
        elif diff <= 1.5:
            grade_bonus = 8.0
        elif diff <= 2.5:
            grade_bonus = 2.0
        elif diff <= 4.0:
            grade_bonus = -8.0
        else:
            # Grades disagree wildly — reject fuzzy matches, heavily penalize exact
            if match_type == "fuzzy":
                return None
            grade_bonus = -25.0
    elif match_type == "fuzzy":
        # Without grades on both sides, require higher string similarity or sector match
        vl_sec = vl["_sector"]
        if best_name_score < 87.0 and (not vl_sec or vl_sec not in obm_subareas):
            return None

    # Start-type consistency (sit vs stand)
    eff_start = obm_start
    name_has_start = ""
    for _, _, ns in obm_variants:
        if ns:
            name_has_start = ns
            if not eff_start:
                eff_start = ns
            break
    if match_type == "base":
        # When names only matched after stripping sit/stand modifiers, reject any
        # mismatch between sit and stand (or explicit sit in name vs unmarked VL
        # without grade confirmation, e.g. Font circuits where stand & sit are distinct).
        if (eff_start == "stand" and vl_start == "sit") or (eff_start == "sit" and vl_start == "stand"):
            return None
        if name_has_start == "sit" and vl_start == "" and (obm_grade is None or vl_grade is None or abs(obm_grade - vl_grade) > 0.5):
            return None
    start_bonus = 0.0
    if eff_start and vl_start:
        start_bonus = 8.0 if eff_start == vl_start else -12.0
    elif eff_start == "stand" and vl_start == "sit":
        start_bonus = -12.0

    # Sector / sub-area agreement
    sector_bonus = 0.0
    vl_sec = vl["_sector"]
    if vl_sec and obm_subareas:
        if vl_sec in obm_subareas:
            sector_bonus = 12.0
        elif any(vl_sec in sa or sa in vl_sec for sa in obm_subareas if len(sa) >= 4 and len(vl_sec) >= 4):
            sector_bonus = 6.0

    # Prefer canonical entries (more ascents) gently as tie-breaker
    ascents = vl.get("ascent_count") or 0
    popularity_tiebreak = min(4.0, (ascents ** 0.25) * 0.5) if ascents > 0 else 0.0

    total = best_name_score + grade_bonus + start_bonus + sector_bonus + popularity_tiebreak

    # Final acceptance threshold
    if match_type == "fuzzy" and total < 90.0:
        return None
    if match_type in ("exact", "base") and total < 78.0:
        return None
    return total, match_type


def main() -> None:
    parser = argparse.ArgumentParser(description="Match OpenBoulderMap problems to Vertical Life data.")
    parser.add_argument("--obm", type=Path, default=Path("tiles/climbing-index.json"))
    parser.add_argument("--vl-dir", type=Path, default=Path("../vl-scraper/data"))
    parser.add_argument("--out", type=Path, default=Path("tiles/vl-data.json"))
    parser.add_argument("--report", type=Path, default=Path("data/vl-mapping-report.json"))
    parser.add_argument("--max-comments", type=int, default=5)
    args = parser.parse_args()

    obm = json.loads(args.obm.read_text(encoding="utf-8"))
    areas = {r[0]: r for r in obm["areas"]}
    sectors = {r[0]: r for r in obm["sectors"]}
    problems = obm["problems"]

    def area_chain(aid: int) -> list[str]:
        out: list[str] = []
        seen: set[int] = set()
        while aid >= 0 and aid not in seen and aid in areas:
            seen.add(aid)
            if areas[aid][1]:
                out.append(areas[aid][1])
            aid = areas[aid][3]
        return list(reversed(out))

    # Load VL boulders grouped by normalized crag_name (and index by crag_slug too)
    boulders_path = args.vl_dir / "boulders.jsonl"
    vl_by_crag: dict[str, list[dict[str, Any]]] = defaultdict(list)
    vl_count = 0
    with boulders_path.open("r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            r = json.loads(line)
            vl_count += 1
            cname = norm(r.get("crag_name"))
            bname = r.get("boulder_name") or ""
            base, inferred_start = split_base_and_start(bname)
            r["_norm"] = norm(bname)
            r["_base"] = base
            r["_start"] = inferred_start
            r["_sector"] = norm(r.get("sector"))
            r["_grade"] = grade_rank(r.get("grade_community") or "")
            vl_by_crag[cname].append(r)
            cslug = norm((r.get("crag_slug") or "").replace("-", " "))
            if cslug and cslug != cname and cslug != "unknown crag":
                vl_by_crag[cslug].append(r)

    print(f"Loaded {vl_count} VL boulders across {len(vl_by_crag)} crag keys.", file=sys.stderr)

    # Pre-index each crag by normalized full name and base name for fast lookup
    crag_exact: dict[str, dict[str, list[dict[str, Any]]]] = {}
    crag_base: dict[str, dict[str, list[dict[str, Any]]]] = {}
    for ck, items in vl_by_crag.items():
        ex: dict[str, list[dict[str, Any]]] = defaultdict(list)
        ba: dict[str, list[dict[str, Any]]] = defaultdict(list)
        for it in items:
            if it["_norm"]:
                ex[it["_norm"]].append(it)
            if it["_base"]:
                ba[it["_base"]].append(it)
        crag_exact[ck] = ex
        crag_base[ck] = ba

    def resolve_crag_keys(chain: list[str], lon: float, lat: float) -> tuple[list[str], bool]:
        """Return (vl_crag_keys, is_area_linked)."""
        keys: list[str] = []
        for name in chain:
            n = norm(name)
            if not n:
                continue
            if n in AREA_ALIASES:
                for alias in AREA_ALIASES[n]:
                    if alias in vl_by_crag and alias not in keys:
                        keys.append(alias)
            if n in vl_by_crag and n not in keys:
                keys.append(n)
        if keys:
            return keys, True
        # Geographic fallback for known crags
        for (south, west, north, east), crags in GEO_CRAG_BOXES:
            if south <= lat <= north and west <= lon <= east:
                for ck in crags:
                    if ck in vl_by_crag and ck not in keys:
                        keys.append(ck)
        return keys, False

    matched_raw: dict[int, tuple[dict[str, Any], float, str, list[str], dict[str, Any]]] = {}
    unmatched_in_crag: list[dict[str, Any]] = []
    area_stats: dict[str, list[int]] = defaultdict(lambda: [0, 0])  # [matched, total]

    for p in problems:
        pname, pid, sid, lon, lat, font, hueco, _img, _path, _desc, _fa, _len, _url, start = p[:14]
        if not pname or not pname.strip():
            continue
        chain: list[str] = []
        sector_name = ""
        if sid >= 0 and sid in sectors:
            chain = area_chain(sectors[sid][2])
            sector_name = sectors[sid][1] or ""

        crag_keys, is_area_linked = resolve_crag_keys(chain, lon, lat)
        if not crag_keys:
            continue

        # For geographic-only fallback (no OSM area), require Font or Hueco grade
        # and a non-trivial name so we don't match roped routes or generic codes ("B1").
        if not is_area_linked and (not (font or hueco) or len(norm(pname)) < 4):
            continue

        obm_variants = [(norm(v), *split_base_and_start(v)) for v in name_variants(pname)]
        obm_grade = grade_rank(font, hueco)
        obm_start = (start or "").strip().lower()
        obm_subareas = {norm(x) for x in chain[1:] + ([sector_name] if sector_name else []) if norm(x)}

        # Collect candidate VL boulders: fast exact/base candidates first, then full crag scan for fuzzy if area-linked
        candidates: list[dict[str, Any]] = []
        seen_bids: set[int] = set()
        for ck in crag_keys:
            for full, base, _ in obm_variants:
                for bucket in (crag_exact[ck].get(full, ()), crag_base[ck].get(base, ())):
                    for it in bucket:
                        if it["boulder_id"] not in seen_bids:
                            seen_bids.add(it["boulder_id"])
                            candidates.append(it)

        # Only run full fuzzy scan when exact/base found nothing and the problem belongs to a matched area
        if not candidates and is_area_linked:
            for ck in crag_keys:
                for it in vl_by_crag[ck]:
                    if it["boulder_id"] not in seen_bids:
                        seen_bids.add(it["boulder_id"])
                        candidates.append(it)

        best: tuple[float, str, dict[str, Any]] | None = None
        for cand in candidates:
            # For geographic Frankenjura fallback ("unknown crag"), ensure country is germany
            if not is_area_linked and cand.get("crag_slug") == "frankenjura" and cand.get("country") != "germany":
                continue
            scored = score_candidate(obm_variants, obm_start, obm_grade, obm_subareas, cand)
            if scored is None:
                continue
            sc, mtype = scored
            if not is_area_linked and mtype == "fuzzy":
                continue
            if best is None or sc > best[0]:
                best = (sc, mtype, cand)

        area_label = chain[0] if chain else f"geo:{crag_keys[0]}"
        area_stats[area_label][1] += 1
        if best is not None:
            sc, mtype, cand = best
            area_stats[area_label][0] += 1
            matched_raw[pid] = (
                cand,
                round(sc, 2),
                mtype,
                chain,
                {"name": pname, "font": font, "hueco": hueco, "start": start, "sector": sector_name, "lon": lon, "lat": lat},
            )
        elif is_area_linked:
            unmatched_in_crag.append({
                "osm_id": pid,
                "name": pname,
                "area": " › ".join(chain),
                "sector": sector_name,
                "font": font,
                "hueco": hueco,
                "start": start,
            })

    # Stream ascents.jsonl once for matched VL boulder_ids to aggregate hard/soft votes & recent comments
    matched_vl_ids = {cand["boulder_id"] for cand, *_ in matched_raw.values()}
    ascent_agg: dict[int, dict[str, Any]] = {
        bid: {"logged": 0, "hard": 0, "soft": 0, "comments": []}
        for bid in matched_vl_ids
    }
    ascents_path = args.vl_dir / "ascents.jsonl"
    if ascents_path.exists() and matched_vl_ids:
        print(f"Streaming {ascents_path} for {len(matched_vl_ids)} matched VL boulders...", file=sys.stderr)
        with ascents_path.open("r", encoding="utf-8") as f:
            for line in f:
                # Fast pre-check before JSON parse? Keep json.loads clean; ~1.5M lines takes ~3-4s
                r = json.loads(line)
                bid = r.get("boulder_id")
                if bid not in ascent_agg:
                    continue
                agg = ascent_agg[bid]
                agg["logged"] += 1
                if r.get("is_hard"):
                    agg["hard"] += 1
                if r.get("is_soft"):
                    agg["soft"] += 1
                comment = (r.get("comment") or "").strip()
                if len(comment) >= 8:
                    agg["comments"].append({
                        "d": r.get("ascent_date") or "",
                        "g": r.get("grade_given") or "",
                        "r": r.get("rating"),
                        "h": bool(r.get("is_hard")),
                        "s": bool(r.get("is_soft")),
                        "c": comment[:280],
                    })

    # Build compact frontend output & auditable report
    problems_out: dict[str, dict[str, Any]] = {}
    report_matches: list[dict[str, Any]] = []
    max_ascents = 0

    for pid, (cand, sc, mtype, chain, obm_info) in sorted(matched_raw.items()):
        bid = cand["boulder_id"]
        agg = ascent_agg.get(bid, {"logged": 0, "hard": 0, "soft": 0, "comments": []})
        # Keep top N most recent comments
        recent_comments = sorted(agg["comments"], key=lambda x: x["d"], reverse=True)[: args.max_comments]
        ascents = int(cand.get("ascent_count") or 0)
        if ascents > max_ascents:
            max_ascents = ascents

        entry: dict[str, Any] = {
            "id": bid,
            "name": cand.get("boulder_name") or "",
            "osmName": obm_info["name"],
            "lon": obm_info["lon"],
            "lat": obm_info["lat"],
            "font": obm_info["font"],
            "hueco": obm_info["hueco"],
            "start": obm_info["start"],
            "crag": cand.get("crag_name") or "",
            "sector": cand.get("sector") or "",
            "grade": cand.get("grade_community") or "",
            "ascents": ascents,
            "flashes": int(cand.get("flash_count") or 0),
            "onsights": int(cand.get("onsight_count") or 0),
            "recommended": int(cand.get("recommended_count") or 0),
            "rating": round(float(cand["average_rating"]), 2) if cand.get("average_rating") is not None else None,
            "url": cand.get("boulder_url") or "",
            "match": mtype,
        }
        if agg["logged"] > 0:
            entry["logged"] = agg["logged"]
            entry["hard"] = agg["hard"]
            entry["soft"] = agg["soft"]
        if recent_comments:
            entry["comments"] = recent_comments

        problems_out[str(pid)] = entry
        report_matches.append({
            "osm_id": pid,
            "osm_name": obm_info["name"],
            "osm_area": " › ".join(chain),
            "osm_grade": obm_info["font"] or obm_info["hueco"],
            "osm_start": obm_info["start"],
            "vl_id": bid,
            "vl_name": entry["name"],
            "vl_crag": entry["crag"],
            "vl_sector": entry["sector"],
            "vl_grade": entry["grade"],
            "ascents": ascents,
            "rating": entry["rating"],
            "match": mtype,
            "score": sc,
        })

    out_payload = {
        "version": 1,
        "source": "Vertical Life (8a.nu)",
        "stats": {
            "matchedProblems": len(problems_out),
            "maxAscents": max_ascents,
            "byMatchType": {
                t: sum(1 for v in problems_out.values() if v["match"] == t)
                for t in ("exact", "base", "fuzzy")
            },
        },
        "problems": problems_out,
    }

    args.out.parent.mkdir(parents=True, exist_ok=True)
    args.out.write_text(json.dumps(out_payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    args.report.parent.mkdir(parents=True, exist_ok=True)
    report_payload = {
        "summary": {
            "matched": len(report_matches),
            "unmatchedInMatchedAreas": len(unmatched_in_crag),
            "byArea": {k: {"matched": v[0], "total": v[1]} for k, v in sorted(area_stats.items(), key=lambda x: -x[1][0])},
            "byMatchType": out_payload["stats"]["byMatchType"],
            "maxAscents": max_ascents,
        },
        "fuzzyMatches": [m for m in report_matches if m["match"] == "fuzzy"],
        "matches": report_matches,
        "unmatched": unmatched_in_crag,
    }
    args.report.write_text(json.dumps(report_payload, ensure_ascii=False, indent=2), encoding="utf-8")

    print(
        f"Matched {len(problems_out)} OBM problems to VL (max ascents={max_ascents}, "
        f"types={out_payload['stats']['byMatchType']}) -> {args.out}",
        file=sys.stderr,
    )
    for k, (m, t) in sorted(area_stats.items(), key=lambda x: -x[1][0]):
        print(f"  {k:28s}: {m:4d} / {t:4d} ({100*m/t:5.1f}%)", file=sys.stderr)


if __name__ == "__main__":
    main()
