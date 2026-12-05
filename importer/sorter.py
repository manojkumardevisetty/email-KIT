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
import hashlib, imaplib, json, os, re, ssl, time, urllib.request, base64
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
FOLDERS = {"promotions": "Promotions", "social": "Social", "updates": "Updates"}

SOCIAL = re.compile(r"(^|\.)(facebookmail\.com|facebook\.com|instagram\.com|linkedin\.com|x\.com|twitter\.com|tiktok\.com|pinterest\.com|reddit(mail)?\.com|"
                    r"quora\.com|youtube\.com|snapchat\.com|discord\.com|discordapp\.com|threads\.net|medium\.com|tumblr\.com|meetup\.com|nextdoor\.com|"
                    r"strava\.com|telegram\.org|whatsapp\.com|github\.com|behance\.net|dribbble\.com)$", re.I)
UPDATE_SUBJ = re.compile(r"\b(receipt|invoice|order|payment|paid|refund|statement|bill|verify|verification|code|otp|one[- ]time|password|security|sign[- ]?in|log[- ]?in|"
                         r"alert|notification|reminder|confirm(ation|ed)?|booking|reservation|shipped|shipping|delivered|delivery|dispatch|tracking|subscription|renewal|"
                         r"expir(e|es|ing|ed)|account|ticket|appointment|transaction|deposit|withdrawal|report|digest)\b", re.I)
PROMO_SUBJ = re.compile(r"(\d+\s?% off|\bsale\b|\boffer|\bdeal|\bdiscount|\bcoupon|\bpromo|\bnewsletter|\bwebinar|limited time|last chance|\bfree\b|black friday|"
                        r"cyber monday|new arrivals|shop now|don'?t miss|exclusive|save up to|% de descuento|\bsave \$)", re.I)
NOREPLY = re.compile(r"^(no-?reply|do-?not-?reply|notifications?|alerts?|notify|mailer-daemon|bounce|updates?|info|news|newsletter|marketing|hello|team|support|billing|accounts?)\b", re.I)
MARKETING_HDR = ("x-campaign", "x-campaignid", "x-mc-user", "x-mailchimp-campaign", "x-sg-eid", "x-marketoid", "x-hs-campaign", "x-klaviyo", "x-sfmc-stack", "x-mailgun-tag", "x-cmail-sndr")
HDRS = "FROM SENDER REPLY-TO SUBJECT LIST-UNSUBSCRIBE LIST-ID PRECEDENCE AUTO-SUBMITTED X-AUTO-RESPONSE-SUPPRESS IN-REPLY-TO FEEDBACK-ID " + " ".join(h.upper() for h in MARKETING_HDR)


def text(v):
    try: return str(make_header(decode_header(v or "")))
    except Exception: return v or ""


def classify(h, me, prefs):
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
    if UPDATE_SUBJ.search(subj) and not PROMO_SUBJ.search(subj) and (bulk or auto or NOREPLY.match(local)): return "updates"
    if bulk and marketing: return "promotions"
    if bulk: return "promotions" if NOREPLY.match(local) and not auto else "updates"
    if auto or (NOREPLY.match(local) and re.match(r"^(no-?reply|do-?not-?reply|notifications?|alerts?|notify)", local, re.I)): return "updates"
    return "primary"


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


def sort_one(email, state):
    prefs = load(pref_path(email), {})
    blocked = "junk" in {*(prefs.get("senders") or {}).values(), *(prefs.get("domains") or {}).values()}
    if prefs.get("off") and not blocked:
        state.pop(email, None)   # turned back on later: start from the next new email, never sort what came in while off
        return 0
    ctx = ssl.create_default_context(); ctx.check_hostname = False; ctx.verify_mode = ssl.CERT_NONE   # internal network only
    im = imaplib.IMAP4_SSL(MAIL_HOST, 993, ssl_context=ctx, timeout=30)
    try:
        im.login(f"{email}%{MASTER_USER}", MASTER_PASS)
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
            cat = classify(HeaderParser().parsestr(raw.decode("utf-8", "replace")), email, prefs)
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
    finally:
        try: im.logout()
        except Exception: pass


def main():
    os.makedirs(DIR, exist_ok=True)
    if not MASTER_PASS: print("STALWART_MASTER_PASSWORD is not set; the sorter is off."); return time.sleep(10 ** 9)
    state_path = f"{DIR}/state.json"
    while True:
        state = load(state_path, {})
        try: people = mailboxes()
        except Exception as e: print("account list:", e); people = list(state)
        for email in people:
            try:
                n = sort_one(email, state)
                if n: print(f"sorted {n} for {hashlib.sha1(email.encode()).hexdigest()[:8]}")
            except Exception as e: print(f"{hashlib.sha1(email.encode()).hexdigest()[:8]}: {e}")
        save(state_path, state)
        time.sleep(EVERY)


if __name__ == "__main__":
    main()
