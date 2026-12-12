"""Justel ELI metadata intake. No raw HTML or consolidated text is retained."""
import argparse
import hashlib
import importlib.util
import json
import os
import re
import stat
import tempfile
from datetime import date, datetime, timezone
from html.parser import HTMLParser
from pathlib import Path
from urllib.parse import urljoin, urlsplit, parse_qsl
from urllib.error import HTTPError, URLError

ORIGIN = "https://www.ejustice.just.fgov.be"
HOST = "www.ejustice.just.fgov.be"
MAX_BYTES = 2 * 1024 * 1024
MAX_ARCHIVES = 8
MAX_SEEDS = 20
ELI = re.compile(r"/eli/([a-z][a-z-]{0,40})/(\d{4})/(\d{2})/(\d{2})/(\d{10})/justel")
SHA = re.compile(r"[0-9a-f]{64}")
LANG_TYPES = {"wet": "nl", "loi": "fr", "besluit": "nl", "arrete": "fr",
              "decreet": "nl", "decret": "fr", "ordonnantie": "nl", "ordonnance": "fr"}
SCHEMA = "justel-eli-metadata-v1"

def digest(data):
    return hashlib.sha256(data).hexdigest()

def canonical(data):
    return json.dumps(data, sort_keys=True, ensure_ascii=False, separators=(",", ":"), allow_nan=False).encode("utf-8")

def eli_identity(url):
    p = urlsplit(url)
    m = ELI.fullmatch(p.path)
    if p.scheme != "https" or p.netloc != HOST or p.query or p.fragment or not m:
        raise ValueError("not an exact official Justel ELI locator")
    kind, y, mo, d, numac = m.groups()
    if kind not in LANG_TYPES:
        raise ValueError("unreviewed ELI type")
    day = date.fromisoformat(f"{y}-{mo}-{d}").isoformat()
    return {"numac": numac, "act_date": day, "requested_language": LANG_TYPES[kind], "eli": url}

def cgi_link(href, base, expected, purpose):
    """Only explicit publisher CGI locators; no generated archive coordinates."""
    u = urljoin(base, href)
    p = urlsplit(u)
    if p.scheme != "https" or p.netloc != HOST or p.path != "/cgi_loi/article.pl" or p.fragment:
        return None
    try:
        pairs = parse_qsl(p.query, keep_blank_values=True, strict_parsing=True, max_num_fields=20)
    except ValueError:
        return None
    q = dict(pairs)
    if len(q) != len(pairs) or q.get("language") != expected["requested_language"]:
        return None
    numac = q.get("numac_search", "")
    if not re.fullmatch(r"\d{10}", numac):
        return None
    if purpose == "archive":
        if numac != expected["numac"] or not re.fullmatch(r"\d{3}", q.get("arch", "")):
            return None
        if q.get("cn_search", "")[:8] != expected["act_date"].replace("-", ""):
            return None
        if "arrexec" in q:
            return None
        return u, q["arch"]
    if purpose == "modifies" and "arch" not in q and "arrexec" not in q:
        return u, numac
    return None

class Header(HTMLParser):
    """Retain visible token positions and anchor labels, not arbitrary text in output."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.tokens = []
        self.links = []
        self.anchor = None
        self.hidden = 0

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "template"):
            self.hidden += 1
        if self.hidden:
            return
        if tag == "a":
            href = dict(attrs).get("href")
            self.anchor = (href, len(self.tokens)) if href else None

    def handle_endtag(self, tag):
        if tag in ("script", "style", "template"):
            self.hidden = max(0, self.hidden - 1)
        if not self.hidden and tag == "a" and self.anchor:
            href, pos = self.anchor
            self.links.append((href, pos, " ".join(self.tokens[pos:])))
            self.anchor = None

    def handle_data(self, data):
        if not self.hidden:
            t = " ".join(data.split())
            if t:
                self.tokens.append(t)

def header_evidence(raw, identity, url, archive=None):
    if not raw or len(raw) > MAX_BYTES:
        raise ValueError("invalid response size")
    # Observed modern Justel pages may declare legacy encoding; never replace undecodable bytes.
    try:
        html = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        declared = re.search(br"charset\s*=\s*[\"']?([\w-]+)", raw[:8192], re.I)
        if not declared or declared.group(1).lower() not in (b"iso-8859-1", b"windows-1252"):
            raise ValueError("unverified source encoding")
        html = raw.decode(declared.group(1).decode("ascii"))
    parser = Header()
    parser.feed(html)
    parser.close()
    # Restrict extraction to the title/header region. Never scan article text
    # for coincidental NUMACs or links and treat them as explicit relationships.
    end = next((i for i,t in enumerate(parser.tokens)
                if t.casefold() in ("inhoudstafel", "table des matières")), None)
    if end is None:
        raise ValueError("missing Justel header boundary")
    tokens = parser.tokens[:end]
    text = " ".join(tokens)
    # Exact title-level NUMAC and dossier date are independent controls.
    title_positions = [i for i,t in enumerate(tokens) if t.casefold() in ("titel","titre")]
    if not any(identity["numac"] in tokens[i+1:i+4] for i in title_positions):
        raise ValueError("missing title NUMAC")
    dossiers = re.findall(r"(?:Dossiernummer|Dossier numéro)\s*:\s*(\d{4}-\d{2}-\d{2}/\d+)", text, re.I)
    if len(set(dossiers)) != 1 or dossiers[0][:10] != identity["act_date"]:
        raise ValueError("dossier date mismatch")
    # The source HTML may render the labeled number differently from its
    # browser-extracted accessibility text. Missing is distinct from conflict:
    # the title-level NUMAC and exact dossier date remain mandatory.
    numbers = re.findall(r"(?:Nummer|Numéro)\s*[:：]?\s*(\d{10})(?!\d)", text, re.I)
    if numbers and set(numbers) != {identity["numac"]}:
        raise ValueError("conflicting labeled NUMAC")
    number_label_state = "matched" if numbers else "not_extracted"
    references = []
    archive_links = []
    count = None
    for href, pos, label in parser.links:
        if pos >= end:
            continue
        label = " ".join(label.split())
        a = cgi_link(href, url, identity, "archive")
        current_count = re.fullmatch(r"(\d+) (?:gearchiveerde versie(?:s)?|version(?:s)? archivée(?:s)?)", label, re.I)
        prior = re.fullmatch(r"(?:Bekijk archief nr\.|Voir archive n[°o]\.?)\s*(\d{3})", label, re.I)
        if a and ((archive is None and current_count) or (archive is not None and prior and prior[1] == a[1])):
            archive_links.append({"url": a[0], "archive_id": a[1]})
            if current_count:
                n = int(current_count[1])
                if count is not None and count != n:
                    raise ValueError("conflicting archive count")
                count = n
        # The observed explicit "modifies" heading precedes numeric links.
        prefix = " ".join(tokens[:pos])
        if archive is None and re.fullmatch(r"\d{10}", label) and re.search(
            r"(?:Deze tekst wijzigt de volgende tekst|Ce texte modifie le texte suivant)\s*:\s*(?:\d{10}\s*)*$", prefix, re.I):
            target = cgi_link(href, url, identity, "modifies")
            if target and target[1] == label and label != identity["numac"]:
                references.append({"relation": "publisher_reports_modifies", "target_numac": label,
                                   "target_locator": target[0], "target_status": "not_independently_retrieved"})
    unique = {x["url"]: x for x in archive_links}
    if len(unique) > 1:
        raise ValueError("ambiguous archive frontier")
    cutoff = re.findall(r"(?:Van kracht tot|En vigueur jusqu['’]au)\s+(\d{2}-\d{2}-\d{4})", text, re.I)
    if len(set(cutoff)) > 1:
        raise ValueError("conflicting archive boundary")
    raw_boundary = cutoff[0] if cutoff else None
    if raw_boundary:
        date.fromisoformat("-".join(raw_boundary.split("-")[::-1]))
    return {"dossier": dossiers[0], "archive_id": archive, "reported_archive_count": count,
            "number_label_state": number_label_state,
            "publisher_boundary_raw": raw_boundary, "archive_frontier": list(unique.values()),
            "relationships": references, "representation": "unofficial_justel_consolidation_metadata",
            "source_text_retained": False, "legal_force": "not_established"}

def publisher_reader(url):
    # Reuse the repository's existing fixed-origin, byte-limited transport.
    spec = importlib.util.spec_from_file_location("legislative_transport", Path(__file__).with_name("audit-legislative-sources.py"))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module.read(url, HOST)

def capture(seed, reader=publisher_reader, max_archives=MAX_ARCHIVES):
    identity = eli_identity(seed)
    if type(max_archives) is not int or not 0 <= max_archives <= MAX_ARCHIVES:
        raise ValueError("invalid archive budget")
    pages, seen = [], set()
    url, archive = seed, None
    status = "archive_coverage_unverified"
    failure = None
    while True:
        if url in seen:
            status = "archive_cycle"
            break
        seen.add(url)
        try:
            raw, transport = reader(url)
        except HTTPError as exc:
            failure = "http_" + str(exc.code)
            status = "source_unavailable_or_unverified"
            break
        except (URLError, OSError, TimeoutError):
            failure = "transport_unavailable"
            status = "source_unavailable_or_unverified"
            break
        except Exception:
            failure = "transport_unverified"
            status = "source_unavailable_or_unverified"
            break
        try:
            if transport.get("sha256") != digest(raw):
                raise ValueError("transport digest mismatch")
            if transport.get("url") != url:
                # A redirect can be legitimate, but the final locator must be
                # independently reviewed before permitting it in this intake.
                raise ValueError("transport final locator differs")
            row = header_evidence(raw, identity, url, archive)
        except ValueError as exc:
            # Only known constant error codes; never print publisher text or URL.
            allowed = {"transport digest mismatch", "transport final locator differs",
                       "invalid response size", "unverified source encoding",
                       "missing Justel header boundary", "missing title NUMAC",
                       "dossier date mismatch", "conflicting labeled NUMAC",
                       "conflicting archive count", "ambiguous archive frontier",
                       "conflicting archive boundary"}
            failure = str(exc) if str(exc) in allowed else "source_shape_unverified"
            status = "source_unavailable_or_unverified"
            break
        pages.append({**row, "url": url, "raw_sha256": digest(raw), "raw_bytes": len(raw),
                      "observed_at": datetime.now(timezone.utc).isoformat()})
        next_links = row["archive_frontier"]
        if not next_links:
            declared = pages[0]["reported_archive_count"]
            status = ("reported_archive_count_matched" if declared is not None and declared == len(pages)-1
                      else "archive_coverage_unverified")
            break
        if len(pages)-1 >= max_archives:
            status = "archive_budget_exhausted"
            break
        url, archive = next_links[0]["url"], next_links[0]["archive_id"]
        if archive in {p["archive_id"] for p in pages}:
            status = "archive_cycle"
            break
    return {"identity": identity, "pages": pages, "coverage": status, "failure": failure}

def make_batch(seeds, reader=publisher_reader, max_archives=MAX_ARCHIVES):
    if not 1 <= len(seeds) <= MAX_SEEDS or len(set(seeds)) != len(seeds):
        raise ValueError("invalid seed batch")
    # Validate all before any network request.
    for seed in seeds:
        eli_identity(seed)
    observations = []
    halted = False
    for seed in seeds:
        if halted:
            observations.append({"identity": eli_identity(seed), "pages": [],
                                 "coverage":"not_attempted_after_refusal", "failure":None})
            continue
        item = capture(seed, reader, max_archives)
        observations.append(item)
        if item["failure"] in ("http_401","http_403","http_429","http_451"):
            halted = True
    return {"schema": SCHEMA, "source": "FPS Justice / Justel", "activation_eligible": False,
            "observations": observations}

def validate_batch(batch):
    def exact(obj, keys):
        if not isinstance(obj, dict) or set(obj) != set(keys.split()):
            raise ValueError("unexpected retained fields")
    exact(batch, "schema source activation_eligible observations")
    if batch["schema"] != SCHEMA or batch["source"] != "FPS Justice / Justel" or batch["activation_eligible"] is not False:
        raise ValueError("invalid metadata edition")
    obs = batch["observations"]
    if not isinstance(obs, list) or not 1 <= len(obs) <= MAX_SEEDS:
        raise ValueError("invalid batch count")
    seeds = set()
    for item in obs:
        exact(item, "identity pages coverage failure")
        identity = eli_identity(item["identity"]["eli"])
        if item["identity"] != identity or identity["eli"] in seeds:
            raise ValueError("invalid identity")
        seeds.add(identity["eli"])
        coverage = item["coverage"]
        if coverage not in ("archive_coverage_unverified","archive_cycle","source_unavailable_or_unverified",
                            "reported_archive_count_matched","archive_budget_exhausted","not_attempted_after_refusal"):
            raise ValueError("unknown coverage")
        failure = item["failure"]
        if failure is not None and (not isinstance(failure,str) or not re.fullmatch(
                r"http_[1-5]\d{2}|transport_unavailable|transport_unverified|transport digest mismatch|transport final locator differs|invalid response size|unverified source encoding|missing Justel header boundary|missing title NUMAC|dossier date mismatch|conflicting labeled NUMAC|conflicting archive count|ambiguous archive frontier|conflicting archive boundary|source_shape_unverified",failure)):
            raise ValueError("invalid failure evidence")
        if (coverage == "source_unavailable_or_unverified") != (failure is not None):
            raise ValueError("inconsistent failure evidence")
        pages = item["pages"]
        if not isinstance(pages,list) or len(pages)>MAX_ARCHIVES+1 or (not pages and coverage not in ("source_unavailable_or_unverified","not_attempted_after_refusal")):
            raise ValueError("invalid coverage")
        if coverage == "not_attempted_after_refusal" and pages:
            raise ValueError("unexpected capture")
        prev = None
        seen_archives = set()
        for index, row in enumerate(pages):
            exact(row, "dossier archive_id reported_archive_count number_label_state publisher_boundary_raw archive_frontier relationships representation source_text_retained legal_force url raw_sha256 raw_bytes observed_at")
            if (row["source_text_retained"] is not False or row["legal_force"] != "not_established" or
                row["representation"] != "unofficial_justel_consolidation_metadata"):
                raise ValueError("invalid representation")
            if row["number_label_state"] not in ("matched","not_extracted"):
                raise ValueError("invalid number label evidence")
            if not re.fullmatch(re.escape(identity["act_date"])+r"/\d+",row["dossier"]):
                raise ValueError("invalid dossier")
            if not SHA.fullmatch(row["raw_sha256"]) or type(row["raw_bytes"]) is not int or not 0 < row["raw_bytes"] <= MAX_BYTES:
                raise ValueError("invalid observation evidence")
            observed = datetime.fromisoformat(row["observed_at"])
            if observed.tzinfo is None or observed.utcoffset().total_seconds() != 0:
                raise ValueError("invalid observation timestamp")
            count = row["reported_archive_count"]
            if count is not None and (index != 0 or type(count) is not int or count < 0):
                raise ValueError("invalid archive count")
            boundary = row["publisher_boundary_raw"]
            if boundary is not None:
                if not re.fullmatch(r"\d{2}-\d{2}-\d{4}",boundary):
                    raise ValueError("invalid publisher boundary")
                date.fromisoformat("-".join(boundary.split("-")[::-1]))
            frontier = row["archive_frontier"]
            if not isinstance(frontier,list) or len(frontier)>1:
                raise ValueError("invalid archive frontier")
            for link in frontier:
                exact(link,"url archive_id")
                if cgi_link(link["url"], row["url"], identity,"archive") != (link["url"],link["archive_id"]):
                    raise ValueError("invalid archive frontier")
            if index == 0:
                if row["url"] != identity["eli"] or row["archive_id"] is not None:
                    raise ValueError("invalid seed observation")
            else:
                if not prev or {"url":row["url"], "archive_id":row["archive_id"]} not in prev["archive_frontier"]:
                    raise ValueError("unobserved archive membership")
                if cgi_link(row["url"], identity["eli"], identity, "archive") != (row["url"], row["archive_id"]) or row["archive_id"] in seen_archives:
                    raise ValueError("invalid archive locator")
                seen_archives.add(row["archive_id"])
            if not isinstance(row["relationships"],list) or (index and row["relationships"]):
                raise ValueError("invalid relation evidence")
            for rel in row["relationships"]:
                exact(rel,"relation target_numac target_locator target_status")
                if (rel["relation"]!="publisher_reports_modifies" or rel["target_status"]!="not_independently_retrieved" or
                    rel["target_numac"]==identity["numac"] or cgi_link(rel["target_locator"],row["url"],identity,"modifies") != (rel["target_locator"],rel["target_numac"])):
                    raise ValueError("invalid target reference")
            prev = row
        if coverage == "reported_archive_count_matched" and (pages[0]["reported_archive_count"]!=len(pages)-1 or pages[-1]["archive_frontier"]):
            raise ValueError("invalid completeness claim")
    return batch

def private_directory(directory):
    p = Path(directory).resolve(strict=True)
    s = p.stat()
    if not stat.S_ISDIR(s.st_mode) or s.st_mode & 0o077 or s.st_uid != os.getuid():
        raise ValueError("owner-only private directory required")
    if p.is_relative_to(Path(__file__).resolve().parents[1]) or os.environ.get("GITHUB_ACTIONS"):
        raise ValueError("persistent retention forbidden in checkout or CI")
    return p

def retain_batch(directory, batch):
    directory = private_directory(directory)
    raw = canonical(validate_batch(batch))
    if not any(o["pages"] for o in batch["observations"]):
        raise ValueError("no verified observations to retain")
    edition = digest(raw)
    target = directory / (edition + ".json")
    fd, temp = tempfile.mkstemp(prefix=".justel-", dir=directory)
    try:
        with os.fdopen(fd, "wb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.link(temp, target)
        except FileExistsError:
            replay_batch(directory, edition)
        dfd = os.open(directory, os.O_DIRECTORY)
        try:
            os.fsync(dfd)
        finally:
            os.close(dfd)
    finally:
        os.unlink(temp)
    return edition

def replay_batch(directory, edition):
    if not SHA.fullmatch(edition):
        raise ValueError("invalid edition identity")
    directory = private_directory(directory)
    fd = os.open(directory / (edition+".json"), os.O_RDONLY | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as stream:
        s = os.fstat(stream.fileno())
        if not stat.S_ISREG(s.st_mode) or s.st_uid != os.getuid() or s.st_mode & 0o077 or s.st_size > 8*MAX_BYTES:
            raise ValueError("invalid private edition file")
        raw = stream.read(8*MAX_BYTES+1)
    if digest(raw) != edition:
        raise ValueError("edition digest mismatch")
    return validate_batch(json.loads(raw))

def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("seeds", nargs="+")
    parser.add_argument("--max-archives", type=int, default=MAX_ARCHIVES)
    parser.add_argument("--retain-dir")
    parser.add_argument("--scope-reviewed", action="store_true", help="operator attests exact metadata scope and conditions checked; not activation")
    args = parser.parse_args()
    if args.retain_dir and not args.scope_reviewed:
        parser.error("retention requires scope/conditions review")
    batch = make_batch(args.seeds, max_archives=args.max_archives)
    report = {"observations": [{"numac":o["identity"]["numac"], "pages":len(o["pages"]), "coverage":o["coverage"],
                                "references":sum(len(p["relationships"]) for p in o["pages"]), "failure":o["failure"], "number_label_states":[p["number_label_state"] for p in o["pages"]], "archive_ids":[p["archive_id"] for p in o["pages"]], "reported_archive_count":o["pages"][0]["reported_archive_count"] if o["pages"] else None} for o in batch["observations"]]}
    if args.retain_dir:
        report["edition"] = retain_batch(args.retain_dir, batch)
        assert replay_batch(args.retain_dir, report["edition"]) == batch
    print(json.dumps(report))
    if any(not o["pages"] for o in batch["observations"]):
        raise SystemExit(1)

if __name__ == "__main__":
    main()
