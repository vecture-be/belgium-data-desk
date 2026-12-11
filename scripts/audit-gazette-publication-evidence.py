"""Bounded opt-in Gazette source replay; no raw HTML logged or retained."""
import datetime
import hashlib
from html.parser import HTMLParser
import json
import re
import sys
import time
from urllib.error import URLError
from urllib.parse import urljoin, urlsplit, parse_qs
from urllib.request import Request, build_opener, HTTPRedirectHandler

ORIGIN = "https://www.ejustice.just.fgov.be"
MAX_BYTES = 4 * 1024 * 1024
REQUEST_GAP_SECONDS = 2
RETRY_DELAYS_SECONDS = (3, 8)
CONTROLS = [
    ("56K1243", "2026005724", "2026-07-29", 1, "2026-07-29", "2026-07-15"),
    ("56K1378", "2026003986", "2026-06-01", 2, "2026-05-30", "2026-06-01"),
    ("56K1240", "2026007479", "2026-10-14", 1, "2026-05-13", "2026-10-14"),
]

def tidy(value):
    return " ".join(value.split())

class Page(HTMLParser):
    def __init__(self, source):
        super().__init__(convert_charrefs=True)
        self.parts, self.links, self.hidden = [], [], []
        self.anchor = None
        self.feed(source)
        self.close()

    def handle_starttag(self, tag, attrs):
        if tag in {"head", "script", "style", "noscript"}:
            self.hidden.append(tag)
        if self.hidden:
            return
        if tag == "a":
            self.anchor = [dict(attrs).get("href", ""), []]

    def handle_endtag(self, tag):
        if self.hidden:
            if tag == self.hidden[-1]:
                self.hidden.pop()
            return
        if tag == "a" and self.anchor is not None:
            self.links.append((self.anchor[0], tidy(" ".join(self.anchor[1]))))
            self.anchor = None

    def handle_data(self, data):
        if not self.hidden and data.strip():
            self.parts.append(data)
            if self.anchor is not None:
                self.anchor[1].append(data)

    @property
    def text(self):
        return tidy(" ".join(self.parts))

def params(url, path):
    u = urlsplit(url)
    if (u.scheme, u.netloc, u.path) != ("https", "www.ejustice.just.fgov.be", path):
        return {}
    return parse_qs(u.query, keep_blank_values=True)

def parse_summary(html, url, numac, publication_date, edition):
    page = Page(html)
    h = re.search(r"\b(Belgisch Staatsblad van \d{1,2} [a-z]+ \d{4})\s+Editie\s+((?:\d{1,2}\s+)*\d{1,2})(?!\d)", page.text, re.I)
    if not h:
        raise ValueError("summary_heading_or_edition_missing")
    choices = {int(x) for x in h[2].split()}
    linked_editions = set()
    for href, label in page.links:
        link = params(urljoin(url, href), "/cgi/summary.pl")
        if label.isdigit() and link.get("sum_date") == [publication_date] and link.get("s_editie") == [label]:
            linked_editions.add(int(label))
    if choices - linked_editions != {edition}:
        raise ValueError("summary_edition_not_observed")
    articles = {}
    for href, label in page.links:
        full = urljoin(url, href)
        q = params(full, "/cgi/article.pl")
        if all(q.get(k) == [v] for k,v in {"language":"nl","lg_txt":"n","numac_search":numac,"sum_date":publication_date}.items()):
            articles.setdefault(full, set()).add(label)
    found = [(u, t) for u, labels in articles.items() if numac in labels
             for t in labels if re.match(r"\d{1,2} [a-z]+ \d{4}\s*\.\s*-", t, re.I)]
    if len(found) != 1:
        raise ValueError("summary_numac_title_link_missing_or_ambiguous")
    article_url, entry = found[0]
    return {"url": url, "heading": h[1], "edition": edition, "numac": numac,
            "entry": entry, "articleUrl": article_url}

def parse_article(html, url):
    text = Page(html).text
    headings = re.findall(r"\b(\d{1,2} [a-z]+ \d{4}\s*\.\s*-\s*.*?)\s+FILIP,\s*Koning der Belgen", text[:20000], re.I)
    if len(headings) != 1 or len(headings[0]) > 1200:
        raise ValueError("article_heading_missing_or_ambiguous")
    # Restrict to explicitly labelled Chamber notes, not mentions in legal text.
    notes = re.findall(r"\bNota\s+\(1\)\s+Kamer van volksvertegenwoordigers\s*(?:\(www\.dekamer\.be\))?\s*[:.]?\s*Stukken\s*[.:\- ]+\s*(.*?)\s+Integraal\s+verslag\s*[:.]?", text, re.I)
    if len(notes) != 1:
        raise ValueError("chamber_footnote_missing_or_ambiguous")
    ref = tidy(notes[0])
    if not re.fullmatch(r"(?:K)?\d{2}(?:K|-| )\d{4}(?:/\d{1,3})?", ref, re.I):
        raise ValueError("unsupported_or_multiple_chamber_references")
    return {"url":url, "heading":tidy(headings[0]), "chamberReferences":[ref]}

class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

def fetch_once(url):
    opener = build_opener(NoRedirect())
    with opener.open(Request(url, headers={"User-Agent":"BelgiumDataDesk research audit/1.0", "Accept":"text/html"}), timeout=15) as response:
        if response.status != 200 or response.headers.get_content_type() != "text/html":
            raise ValueError("unexpected_source_response")
        raw = response.read(MAX_BYTES + 1)
        if len(raw) > MAX_BYTES:
            raise ValueError("source_too_large")
        charset = response.headers.get_content_charset()
        if not charset:
            match = re.search(rb"charset\s*=\s*['\"]?([a-zA-Z0-9_-]+)", raw[:8192], re.I)
            charset = match[1].decode("ascii") if match else "utf-8"
        if charset.lower() not in {"utf-8","utf8","iso-8859-1","latin1","windows-1252","cp1252"}:
            raise ValueError("unsupported_charset")
        return raw.decode(charset, errors="strict"), hashlib.sha256(raw).hexdigest()

def transient(exc):
    if isinstance(exc, URLError):
        return isinstance(exc.reason, (ConnectionResetError, TimeoutError))
    return isinstance(exc, (ConnectionResetError, TimeoutError))

def fetch(url, *, request=fetch_once, sleep=time.sleep):
    # Pace even successful requests; retry only transient transport failures.
    # Three attempts maximum, no redirects or alternate hosts.
    sleep(REQUEST_GAP_SECONDS)
    for attempt in range(len(RETRY_DELAYS_SECONDS) + 1):
        try:
            return request(url)
        except (ConnectionResetError, TimeoutError, URLError) as exc:
            if not transient(exc) or attempt == len(RETRY_DELAYS_SECONDS):
                raise
            sleep(RETRY_DELAYS_SECONDS[attempt])


def urls(numac, date, edition):
    return (f"{ORIGIN}/cgi/summary.pl?language=nl&s_editie={edition}&sum_date={date}&view_numac=",
            f"{ORIGIN}/cgi/article.pl?language=nl&lg_txt=n&numac_search={numac}&sum_date={date}")

def self_test():
    summary_url, article_url = urls("2026003986", "2026-06-01", 2)
    summary = '<h1>Belgisch Staatsblad van 1 juni&nbsp;2026</h1><p>Editie <a href="?language=nl&s_editie=1&sum_date=2026-06-01">1</a> 2</p><h2>Wetten, decreten, ordonnanties en verordeningen</h2><a href="'+article_url.replace("&","&amp;")+'">30 mei 2026. - Programmawet, bl. 29687.</a><a href="'+article_url.replace("&","&amp;")+'">2026003986</a>'
    assert parse_summary(summary,summary_url,"2026003986","2026-06-01",2)["entry"].endswith("29687.")
    article = '<h2>30 MEI 2026. - Programmawet (1)</h2>FILIP, Koning der Belgen,<p>Nota (1) Kamer van volksvertegenwoordigers (www.dekamer.be) :<br>Stukken : 56 1378<br>Integraal verslag : 28 mei 2026.</p>'
    assert parse_article(article,article_url)["chamberReferences"] == ["56 1378"]
    for bad in (article.replace("56 1378", "56 1378, 56 1234"), article.replace("Nota (1)", "Art. 8")):
        try:
            parse_article(bad,article_url)
        except ValueError:
            pass
        else:
            raise AssertionError("ambiguous or unlabelled reference accepted")
    waits, calls = [], []
    def recovered(url):
        calls.append(url)
        if len(calls) < 3:
            raise ConnectionResetError()
        return ("content", "digest")
    assert fetch(summary_url, request=recovered, sleep=waits.append) == ("content", "digest")
    assert calls == [summary_url] * 3 and waits == [2, 3, 8]
    calls.clear()
    waits.clear()
    def permanent(url):
        calls.append(url)
        raise URLError("unavailable")
    try:
        fetch(summary_url, request=permanent, sleep=waits.append)
    except URLError:
        pass
    else:
        raise AssertionError("permanent failure swallowed")
    assert calls == [summary_url] and waits == [2]
    calls.clear()
    waits.clear()
    def exhausted(url):
        calls.append(url)
        raise TimeoutError()
    try:
        fetch(summary_url, request=exhausted, sleep=waits.append)
    except TimeoutError:
        pass
    else:
        raise AssertionError("exhausted retry budget swallowed")
    assert calls == [summary_url] * 3 and waits == [2, 3, 8]
    print("Gazette HTML extraction and bounded transport regression passed")

def live():
    results = []
    for reference,numac,date,edition,chamber_act,chamber_pub in CONTROLS:
        stage = 'summary_fetch'
        try:
            summary_url, article_url = urls(numac,date,edition)
            summary_html, summary_sha = fetch(summary_url)
            stage = 'summary_parse'
            summary = parse_summary(summary_html,summary_url,numac,date,edition)
            stage = 'article_fetch'
            article_html, article_sha = fetch(article_url)
            stage = 'article_parse'
            article = parse_article(article_html,article_url)
            results.append({"dossier":{"reference":reference,"actDate":chamber_act,"publicationDate":chamber_pub,"outcome":"adopted"},
                            "evidence":{"numac":numac,"observedOn":datetime.date.today().isoformat(),
                            "summary":summary,"article":article},
                            "hashes":{"summary":summary_sha,"article":article_sha}})
        except Exception as e:
            # No response body or arbitrary exception message in logs.
            error = str(e) if isinstance(e, ValueError) and re.fullmatch(r"[a-z_]+",str(e)) else type(e).__name__
            results.append({"dossier":{"reference":reference},"error":error,"stage":stage})
    print(json.dumps(results,ensure_ascii=False))

if __name__ == "__main__":
    if sys.argv[1:] == ["--self-test"]:
        self_test()
    elif sys.argv[1:] == ["--live"]:
        live()
    else:
        sys.exit("Use --self-test or --live")
