"""Inbox sorter: Gmail-style tabs for every Workspace mailbox.

Every minute, for each mailbox, it reads the headers of new Inbox mail (logged in with the mail master account) and moves
newsletters and offers to "Promotions", social network mail to "Social", and receipts, codes, alerts and other automatic
mail to "Updates". Conversations with people stay in the Inbox (the "Primary" tab). Works for every mail app, phone
included, because it happens on the mail server.

Each person's choices are kept in /imports/sorter/<sha1(email)>.json, written by the portal:
  {"off": false, "senders": {"news@shop.com": "primary"}, "domains": {"shop.com": "promotions"}}
Moving a message between Primary and a tab in Workspace Mail records the sender there, so it learns.
Only mail that arrives after the sorter first sees a mailbox is sorted; older mail is never moved.
"""
import hashlib, imaplib, json, os, re, shutil, ssl, time, urllib.request, base64
from email.header import decode_header, make_header
from email.parser import HeaderParser
from email.utils import parseaddr

MAIL_HOST = os.environ.get("IMPORT_MAIL_HOST", "stalwart")
MASTER_USER = os.environ.get("STALWART_MASTER_USER", "mailmaster")
MASTER_PASS = os.environ.get("STALWART_MASTER_PASSWORD", "")
ADMIN_URL = os.environ.get("STALWART_INTERNAL", "http://stalwart:8080").rstrip("/")
ADMIN_AUTH = "Basic " + base64.b64encode(f'{os.environ.get("STALWART_ADMIN_USER", "admin")}:{os.environ.get("STALWART_ADMIN_PASSWORD", "")}'.encode()).decode()
DIR = os.environ.get("SORTER_DIR", "/imports/sorter")
EVERY = int(os.environ.get("SORTER_EVERY", "60"))
FOLDERS = {"transactions": "Transactions", "promotions": "Promotions", "social": "Social", "updates": "Updates"}
AI_CACHE = {}          # sender -> tab the AI chose (saved in ai.json)
AI_BUDGET = [0]        # AI questions left in this run

SOCIAL = re.compile(r"(^|\.)(facebookmail\.com|facebook\.com|instagram\.com|linkedin\.com|x\.com|twitter\.com|tiktok\.com|pinterest\.com|reddit(mail)?\.com|"
                    r"quora\.com|youtube\.com|snapchat\.com|discord\.com|discordapp\.com|threads\.net|medium\.com|tumblr\.com|meetup\.com|nextdoor\.com|"
                    r"strava\.com|telegram\.org|whatsapp\.com|github\.com|behance\.net|dribbble\.com)$", re.I)
UPDATE_SUBJ = re.compile(r"\b(receipt|invoice|order|payment|paid|refund|statement|bill|verify|verification|code|otp|one[- ]time|password|security|sign[- ]?in|log[- ]?in|"
                         r"alert|notification|reminder|confirm(ation|ed)?|booking|reservation|shipped|shipping|delivered|delivery|dispatch|tracking|subscription|renewal|"
                         r"expir(e|es|ing|ed)|account|ticket|appointment|transaction|deposit|withdrawal|report|digest)\b", re.I)
# money and orders: receipts, invoices, payments, refunds, orders, bookings, deliveries go to Transactions (not Updates)
TX_SUBJ = re.compile(r"\b(receipt|invoice|order|payment|paid|refund(ed)?|statement|bill(ing)?|charged?|purchase|transaction|deposit|withdrawal|"
                     r"booking|reservation|shipped|shipping|delivered|delivery|dispatch(ed)?|tracking|subscription|renewal|renewed|"
                     r"payout|transfer|remittance|credited|debited|e-?ticket|itinerary)\b", re.I)
PROMO_SUBJ = re.compile(r"(\d+\s?% off|\bsale\b|\boffer|\bdeal|\bdiscount|\bcoupon|\bpromo|\bnewsletter|\bwebinar|limited time|last chance|\bfree\b|black friday|"
                        r"cyber monday|new arrivals|shop now|don'?t miss|exclusive|save up to|% de descuento|\bsave \$)", re.I)
NOREPLY = re.compile(r"^(no-?reply|do-?not-?reply|notifications?|alerts?|notify|mailer-daemon|bounce|updates?|info|news|newsletter|marketing|hello|team|support|billing|accounts?)\b", re.I)
MARKETING_HDR = ("x-campaign", "x-campaignid", "x-mc-user", "x-mailchimp-campaign", "x-sg-eid", "x-marketoid", "x-hs-campaign", "x-klaviyo", "x-sfmc-stack", "x-mailgun-tag", "x-cmail-sndr")
HDRS = "FROM SENDER REPLY-TO SUBJECT LIST-UNSUBSCRIBE LIST-ID PRECEDENCE AUTO-SUBMITTED X-AUTO-RESPONSE-SUPPRESS IN-REPLY-TO FEEDBACK-ID " + " ".join(h.upper() for h in MARKETING_HDR)


def text(v):
    try: return str(make_header(decode_header(v or "")))
    except Exception: return v or ""


def classify(h, me, prefs, unsure=None):
    unsure = [] if unsure is None else unsure
    sender = parseaddr(h.get("From", ""))[1].lower()
    dom = sender.split("@")[-1] if "@" in sender else ""
    if not sender: return "primary"
    choice = prefs.get("senders", {}).get(sender) or prefs.get("domains", {}).get(dom)
    if choice == "junk": return "junk"                                   # blocked sender
    if prefs.get("off"): return "primary"                                # tabs off: only blocked senders are moved
    if choice in ("primary", *FOLDERS): return choice
    if dom == me.split("@")[-1] or h.get("In-Reply-To"): return "primary"   # colleagues and replies to your mail
    if SOCIAL.search(dom): return "social"
    subj = text(h.get("Subject", ""))
    local = sender.split("@")[0]
    bulk = bool(h.get("List-Unsubscribe") or h.get("List-Id") or re.search(r"bulk|list|junk", h.get("Precedence", ""), re.I))
    marketing = any(h.get(x) for x in MARKETING_HDR) or bool(PROMO_SUBJ.search(subj))
    auto = re.search(r"auto-", h.get("Auto-Submitted", ""), re.I) or h.get("X-Auto-Response-Suppress")
    if UPDATE_SUBJ.search(subj) and not PROMO_SUBJ.search(subj) and (bulk or auto or NOREPLY.match(local)):
        return "transactions" if TX_SUBJ.search(subj) else "updates"
    if bulk and marketing: return "promotions"
    if bulk: unsure.append(1); return "promotions" if NOREPLY.match(local) and not auto else "updates"   # list mail without clear offer/receipt signs
    if auto or (NOREPLY.match(local) and re.match(r"^(no-?reply|do-?not-?reply|notifications?|alerts?|notify)", local, re.I)):
        return "transactions" if TX_SUBJ.search(subj) and not PROMO_SUBJ.search(subj) else "updates"
    if NOREPLY.match(local) or PROMO_SUBJ.search(subj) or UPDATE_SUBJ.search(subj): unsure.append(1)   # a role address or offer/receipt words, no list headers
    return "primary"


# ---------- AI for the cases the rules are not sure about (role addresses, offer or receipt words without list headers) ----------
AI_URL, AI_KEY, AI_MODEL = os.environ.get("SUMMARY_API_URL", "").rstrip("/"), os.environ.get("SUMMARY_API_KEY", ""), os.environ.get("SUMMARY_MODEL", "gpt-4o-mini")
AI_PER_RUN = int(os.environ.get("SORTER_AI_PER_RUN", "40"))
AI_PROMPT = ("Sort this email into one inbox tab like Gmail. primary = written by a person to the reader or about their work; "
             "promotions = marketing, offers, newsletters; social = social networks and communities; transactions = receipts, invoices, "
             "payments, refunds, orders, bookings, deliveries, statements; updates = other automatic mail: codes, security alerts, "
             "notifications, reminders. Answer with one word: primary, promotions, social, transactions or updates.\n\n")

def ai_tab(sender, subject, snippet):
    if not AI_URL or not AI_KEY: return None
    body = {"model": AI_MODEL, "max_tokens": 5, "messages": [{"role": "user", "content": f"{AI_PROMPT}From: {sender}\nSubject: {subject}\n\n{snippet[:1200]}"}]}
    if "anthropic.com" not in AI_URL: body["temperature"] = 0
    req = urllib.request.Request(f"{AI_URL}/chat/completions", json.dumps(body).encode(), {"Authorization": f"Bearer {AI_KEY}", "content-type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            word = json.load(r)["choices"][0]["message"]["content"].strip().lower()
        return next((k for k in ("primary", "promotions", "social", "transactions", "updates") if k in word), None)
    except Exception as e:
        print("ai sort:", e); return None


def jmap(method, args):
    body = json.dumps({"using": ["urn:ietf:params:jmap:core"], "methodCalls": [[method, args, "0"]]}).encode()
    req = urllib.request.Request(f"{ADMIN_URL}/jmap/", body, {"Authorization": ADMIN_AUTH, "content-type": "application/json"})
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.load(r)["methodResponses"][0][1]


def mailboxes():
    ids = jmap("x:Account/query", {}).get("ids") or []
    out = []
    for i in range(0, len(ids), 200):
        # "@type" must be asked for, or it is missing and groups (shared inboxes) slip in; a group has no login
        for a in jmap("x:Account/get", {"ids": ids[i:i + 200], "properties": ["emailAddress", "name", "@type"]}).get("list", []):
            if a.get("@type") == "User" and a.get("emailAddress"): out.append(a["emailAddress"].lower())
    return out


def pref_path(email): return f"{DIR}/{hashlib.sha1(email.encode()).hexdigest()}.json"
def load(path, default):
    try: return json.load(open(path))
    except Exception: return default
def save(path, data):
    tmp = path + ".tmp"
    with open(tmp, "w") as f: json.dump(data, f)
    os.replace(tmp, path)


# One IMAP connection per mailbox stays open between passes (checked with NOOP), instead of a new TLS connection and
# login for every mailbox on every pass. A connection the server closed (EOF, timeout) is reopened once, quietly.
POOL = {}

def _open(email):
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE   # internal network only
    im = imaplib.IMAP4_SSL(MAIL_HOST, 993, ssl_context=ctx, timeout=30)
    im.login(f"{email}%{MASTER_USER}", MASTER_PASS)
    return im

def conn(email):
    im = POOL.get(email)
    if im is not None:
        try:
            if im.noop()[0] == "OK": return im
        except Exception: pass
        drop(email)
    im = POOL[email] = _open(email)
    return im

def drop(email):
    im = POOL.pop(email, None)
    if im is None: return
    try: im.logout()
    except Exception: pass

def prune(people):
    for e in [e for e in POOL if e not in set(people)]: drop(e)

LOST = (imaplib.IMAP4.abort, ssl.SSLError, ConnectionError, TimeoutError, OSError, EOFError)

def sort_one(email, state):
    try: return _sort_one(email, state)
    except LOST:
        drop(email)                       # the server closed the connection: reopen once and carry on
        return _sort_one(email, state)

def _sort_one(email, state):
    prefs = load(pref_path(email), {})
    blocked = "junk" in {*(prefs.get("senders") or {}).values(), *(prefs.get("domains") or {}).values()}
    if prefs.get("off") and not blocked:
        state.pop(email, None)   # turned back on later: start from the next new email, never sort what came in while off
        return 0
    im = conn(email)
    if True:
        typ, d = im.select("INBOX")
        if typ != "OK": return 0
        uv = (im.response("UIDVALIDITY")[1] or [b"0"])[0].decode()
        st = state.get(email)
        if not st or st.get("uv") != uv:                                    # first time: start from the next new email
            nxt = int((im.response("UIDNEXT")[1] or [b"1"])[0])
            if nxt <= 1:
                typ, d = im.uid("SEARCH", None, "ALL"); uids = d[0].split() if d and d[0] else []
                nxt = int(uids[-1]) + 1 if uids else 1
            state[email] = {"uv": uv, "last": nxt - 1}; return 0
        typ, d = im.uid("SEARCH", None, f"UID {st['last'] + 1}:*")
        uids = [int(u) for u in (d[0].split() if d and d[0] else []) if int(u) > st["last"]]
        if not uids: return 0
        moved = 0; made = set()
        for u in uids:
            typ, d = im.uid("FETCH", str(u), f"(BODY.PEEK[HEADER.FIELDS ({HDRS})])")
            raw = next((p[1] for p in d if isinstance(p, tuple)), b"")
            hdr = HeaderParser().parsestr(raw.decode("utf-8", "replace")); unsure = []
            cat = classify(hdr, email, prefs, unsure)
            if unsure and cat != "junk":   # the rules are not sure: ask the AI once per sender (remembered), a few per run
                sender = parseaddr(hdr.get("From", ""))[1].lower()
                hit = AI_CACHE.get(sender)
                if hit: cat = hit
                elif AI_BUDGET[0] > 0:
                    AI_BUDGET[0] -= 1
                    typ, b = im.uid("FETCH", str(u), "(BODY.PEEK[TEXT]<0.4000>)")
                    snip = re.sub(r"<[^>]+>|\s+", " ", next((p[1] for p in b if isinstance(p, tuple)), b"").decode("utf-8", "replace"))
                    got = ai_tab(sender, text(hdr.get("Subject", "")), snip)
                    if got: cat = got; AI_CACHE[sender] = got
            if cat == "junk":
                if "junk" not in made:
                    typ, ls = im.list()
                    jl = next((l.decode() for l in (ls or []) if l and b"\\Junk" in l), None)
                    made.add("junk"); junk_box = (jl.rsplit(' "', 1)[-1].rstrip('"') if jl and ' "' in jl else "Junk Mail")
                if im.uid("MOVE", str(u), f'"{junk_box}"')[0] != "OK":
                    if im.uid("COPY", str(u), f'"{junk_box}"')[0] == "OK": im.uid("STORE", str(u), "+FLAGS.SILENT", r"(\Deleted)"); im.expunge()
                moved += 1
            elif cat in FOLDERS:
                f = FOLDERS[cat]
                if f not in made: im.create(f); im.subscribe(f); made.add(f)
                if im.uid("MOVE", str(u), f)[0] != "OK":
                    if im.uid("COPY", str(u), f)[0] == "OK": im.uid("STORE", str(u), "+FLAGS.SILENT", r"(\Deleted)"); im.expunge()
                moved += 1
            st["last"] = max(st["last"], u)
        return moved


# ---------- data rules (set by company admins in the admin console; the portal writes /imports/policy.json) ----------
#   retention: {"<domain>": days}  mail older than this is deleted from every folder, once a day (never for a held mailbox)
#   hold: ["<email>", ...]          legal hold: a sealed copy of every email in every folder is kept in /imports/hold/<sha1>/,
#                                   even if the person deletes it later; retention skips the mailbox
POLICY = f"{os.environ.get('IMPORT_DIR', '/imports')}/policy.json"
HOLD_DIR = f"{os.environ.get('IMPORT_DIR', '/imports')}/hold"
LOW_SPACE = int(float(os.environ.get("SORTER_LOW_SPACE_GB", "5")) * 1e9)
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

def imap_as(email):
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE
    im = imaplib.IMAP4_SSL(MAIL_HOST, 993, ssl_context=ctx, timeout=60); im.login(f"{email}%{MASTER_USER}", MASTER_PASS); return im

def folders(im):
    typ, ls = im.list(); out = []
    for l in ls or []:
        if not l: continue
        line = l.decode("utf-8", "replace")
        if re.search(r"\\(noselect|nonexistent)\b", line, re.I): continue   # Stalwart writes \NoSelect
        m = re.match(r'^\([^)]*\) (?:"[^"]*"|NIL) (.+)$', line)
        if m:
            f = m.group(1).strip()
            if len(f) > 1 and f[0] == f[-1] == '"': f = f[1:-1].replace('\\"', '"').replace('\\\\', '\\')   # plain name, without the IMAP quotes
            out.append(f)
    return out

def quoted(f):   # imaplib does not quote mailbox names itself ("Sent Items" has a space)
    return '"' + f.replace("\\", "\\\\").replace('"', '\\"') + '"'

def hold_one(email, hstate):
    """Copy every email not saved yet, in every folder, to the sealed hold store."""
    base = f"{HOLD_DIR}/{hashlib.sha1(email.encode()).hexdigest()}"; os.makedirs(base, exist_ok=True)
    st = hstate.setdefault(email, {}); n = 0
    im = imap_as(email)
    try:
        for f in folders(im):
            if im.select(quoted(f), readonly=True)[0] != "OK": continue
            uv = (im.response("UIDVALIDITY")[1] or [b"0"])[0].decode()
            key = hashlib.sha1(quoted(f).encode()).hexdigest()[:16]; fs = st.get(key) or {}   # same key as before the names were unquoted
            if fs.get("uv") != uv: fs = {"uv": uv, "last": 0, "name": f}
            typ, d = im.uid("SEARCH", None, f"UID {fs['last'] + 1}:*")
            uids = sorted(int(u) for u in (d[0].split() if d and d[0] else []) if int(u) > fs["last"])
            os.makedirs(f"{base}/{key}-{uv}", exist_ok=True)
            for u in uids[:2000]:
                typ, b = im.uid("FETCH", str(u), "(BODY.PEEK[])")
                raw = next((p[1] for p in b if isinstance(p, tuple)), None)
                if raw is not None:
                    with open(f"{base}/{key}-{uv}/{u}.eml", "wb") as fh: fh.write(raw)
                    n += 1
                fs["last"] = u
            st[key] = fs
        with open(f"{base}/folders.json", "w") as fh: json.dump({k: v.get("name") for k, v in st.items()}, fh)
    finally:
        try: im.logout()
        except Exception: pass
    return n

def retention_one(email, days):
    cutoff = time.gmtime(time.time() - days * 86400)
    since = f"{cutoff.tm_mday}-{MONTHS[cutoff.tm_mon - 1]}-{cutoff.tm_year}"
    im = imap_as(email); n = 0
    try:
        for f in folders(im):
            if im.select(quoted(f))[0] != "OK": continue
            typ, d = im.uid("SEARCH", None, f"BEFORE {since}")
            uids = d[0].split() if d and d[0] else []
            for i in range(0, len(uids), 500):
                chunk = b",".join(uids[i:i + 500]).decode()
                im.uid("STORE", chunk, "+FLAGS.SILENT", r"(\Deleted)"); n += len(uids[i:i + 500])
            if uids: im.expunge()
    finally:
        try: im.logout()
        except Exception: pass
    return n

def data_rules(people, rstate):
    pol = load(POLICY, {}); held = set(x.lower() for x in pol.get("hold") or []); ret = pol.get("retention") or {}
    hstate = rstate.setdefault("hold", {}); today = time.strftime("%Y-%m-%d")
    for email in people:
        tag = hashlib.sha1(email.encode()).hexdigest()[:8]
        try:
            if email in held:
                n = hold_one(email, hstate)
                if n: print(f"hold: saved {n} for {tag}")
                continue
            days = int(ret.get(email.split("@")[-1]) or 0)
            if days >= 30 and rstate.get("ret", {}).get(email) != today:
                n = retention_one(email, days); rstate.setdefault("ret", {})[email] = today
                if n: print(f"retention: removed {n} older than {days} days for {tag}")
        except Exception as e: print(f"rules {tag}: {e}")


def main():
    os.makedirs(DIR, exist_ok=True)
    if not MASTER_PASS: print("STALWART_MASTER_PASSWORD is not set; the sorter is off."); return time.sleep(10 ** 9)
    state_path = f"{DIR}/state.json"
    ai_path = f"{DIR}/ai.json"
    warned = 0
    while True:
        try:   # legal-hold copies and import jobs live on /imports: say so when the disk gets low (at most once an hour)
            free = shutil.disk_usage(os.environ.get("IMPORT_DIR", "/imports")).free
            if free < LOW_SPACE and time.time() - warned > 3600:
                print(f"WARNING: low disk space for /imports: {free / 1e9:.1f} GB free (under {LOW_SPACE / 1e9:.0f} GB); legal-hold copies and imports may fail"); warned = time.time()
        except Exception as e: print("disk check:", e)
        state = load(state_path, {})
        AI_CACHE.clear(); AI_CACHE.update(load(ai_path, {})); AI_BUDGET[0] = AI_PER_RUN
        try: people = mailboxes()
        except Exception as e: print("account list:", e); people = list(state)
        prune(people)
        for email in people:
            try:
                n = sort_one(email, state)
                if n: print(f"sorted {n} for {hashlib.sha1(email.encode()).hexdigest()[:8]}")
            except Exception as e: drop(email); print(f"{hashlib.sha1(email.encode()).hexdigest()[:8]}: {type(e).__name__}: {e}")
        save(state_path, state)
        rstate = load(f"{DIR}/rules.json", {}); data_rules(people, rstate); save(f"{DIR}/rules.json", rstate)
        if len(AI_CACHE) > 20000: [AI_CACHE.pop(k) for k in list(AI_CACHE)[:5000]]
        save(ai_path, AI_CACHE)
        for email in people: ran(email)
        wait_or_quick(people, state, state_path)


# The portal asks for a quick pass when new mail arrives (a file in now/), so mail is sorted within seconds and the
# portal can alert once, for the tab the email really ends up in. ran/<sha1> holds when this person was last sorted.
NOW_DIR, RAN_DIR = f"{DIR}/now", f"{DIR}/ran"
def ran(email):
    try:
        os.makedirs(RAN_DIR, exist_ok=True)
        with open(f"{RAN_DIR}/{hashlib.sha1(email.encode()).hexdigest()}", "w") as fh: fh.write(str(int(time.time() * 1000)))
    except Exception as e: print("ran:", e)

def wait_or_quick(people, state, state_path):
    by_sha = {hashlib.sha1(e.encode()).hexdigest(): e for e in people}
    end = time.time() + EVERY
    while time.time() < end:
        try: asks = os.listdir(NOW_DIR)
        except FileNotFoundError: asks = []
        if asks:
            for sha in asks:
                try: os.remove(f"{NOW_DIR}/{sha}")
                except OSError: pass
                email = by_sha.get(sha)
                if not email: continue
                try:
                    n = sort_one(email, state)
                    if n: print(f"sorted {n} for {sha[:8]} (quick)")
                except Exception as e: drop(email); print(f"{sha[:8]}: {type(e).__name__}: {e}")
                ran(email)
            save(state_path, state)
        time.sleep(1)


if __name__ == "__main__":
    main()
