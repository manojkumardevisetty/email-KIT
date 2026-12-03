"""Mail importer worker.

Watches /imports for jobs written by the portal (one JSON per person), runs imapsync from the old mailbox into the
person's Workspace mailbox (logged in with the mail master account), writes progress to <id>.status.json, and deletes
the job file (with the encrypted old password) as soon as the copy ends. Re-running an import only copies what is new.
"""
import base64, hashlib, json, os, re, subprocess, tempfile, time

DIR = os.environ.get("IMPORT_DIR", "/imports")
SECRET = os.environ.get("IMPORT_SECRET") or os.environ.get("PORTAL_SESSION_SECRET", "")
MAIL_HOST = os.environ.get("IMPORT_MAIL_HOST", "stalwart")
MASTER_USER = os.environ.get("STALWART_MASTER_USER", "mailmaster")
MASTER_PASS = os.environ.get("STALWART_MASTER_PASSWORD", "")
MAX_HOURS = float(os.environ.get("IMPORT_MAX_HOURS", "12"))

def key():
    return hashlib.sha256(f"import:{SECRET}".encode()).digest()

def decrypt(b64):
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    raw = base64.b64decode(b64)
    iv, tag, data = raw[:12], raw[12:28], raw[28:]
    return AESGCM(key()).decrypt(iv, data + tag, None).decode()

def write_status(jid, **st):
    path = f"{DIR}/{jid}.status.json"
    try:
        cur = json.load(open(path))
    except Exception:
        cur = {}
    cur.update(st, updated=int(time.time() * 1000))
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(cur, f)
    os.chmod(tmp, 0o600)
    os.replace(tmp, path)

def secret_file(text):
    fd, p = tempfile.mkstemp(prefix="p", dir="/tmp")
    os.write(fd, text.encode()); os.close(fd); os.chmod(p, 0o600)
    return p

def run(job):
    jid = job["id"]
    now = int(time.time() * 1000)
    write_status(jid, state="running", started=now, finished=None, done=0, total=0, folder="", error="",
                 source=job["source"], provider=job.get("provider", ""), owner=job["owner"])
    try:
        p1 = secret_file(decrypt(job["pass"]))
    except Exception:
        write_status(jid, state="failed", finished=int(time.time() * 1000), error="The import could not read its sign-in details. Start it again.")
        return
    p2 = secret_file(MASTER_PASS)
    base = ["imapsync", "--host1", job["host"], "--port1", str(job.get("port", 993)), "--ssl1", "--user1", job["source"], "--passfile1", p1,
            "--host2", MAIL_HOST, "--port2", "993", "--ssl2", "--user2", f'{job["owner"]}%{MASTER_USER}', "--passfile2", p2,
            "--automap", "--syncinternaldates", "--nofoldersizesatend", "--noreleasecheck", "--nolog", "--sslargs2", "SSL_verify_mode=0",
            "--addheader", "--useuid", "--timeout1", "120", "--timeout2", "120"]
    for ex in job.get("exclude", []):
        base += ["--exclude", "^" + re.escape(ex) + "$"]
    try:
        # count first, so people see "1,240 of 8,300"
        sizes = subprocess.run(base + ["--justfoldersizes"], capture_output=True, text=True, timeout=1800)
        m = re.findall(r"Host1 Nb messages:\s+(\d+)", sizes.stdout)
        total = int(m[-1]) if m else 0
        write_status(jid, total=total)
        proc = subprocess.Popen(base, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1)
        done, last, deadline, tail = 0, 0, time.time() + MAX_HOURS * 3600, []
        for line in proc.stdout:
            tail = (tail + [line.strip()])[-15:]
            if " copied to " in line:
                done += 1
                f = re.search(r"msg (.+?)/\d+ ", line)
                if time.time() - last > 3:
                    write_status(jid, done=done, folder=(f.group(1) if f else ""))
                    last = time.time()
            if os.path.exists(f"{DIR}/{jid}.cancel") or time.time() > deadline:
                proc.terminate()
                break
        proc.wait(timeout=60)
        cancelled = os.path.exists(f"{DIR}/{jid}.cancel")
        if cancelled:
            write_status(jid, state="cancelled", done=done, finished=int(time.time() * 1000))
        elif proc.returncode == 0:
            write_status(jid, state="done", done=done, finished=int(time.time() * 1000), folder="")
        else:
            why = next((l for l in reversed(tail) if re.search(r"(?i)error|failure|failed|refused|login", l)), "")
            friendly = "The old mailbox stopped the copy (wrong password, or too many connections). Start it again; what was already copied stays." if re.search(r"(?i)login|auth", why) else "The copy stopped before the end. Start it again; it carries on where it stopped."
            write_status(jid, state="failed", done=done, finished=int(time.time() * 1000), error=friendly)
            print(f"[{jid}] imapsync exit {proc.returncode}: {why[:300]}")
    except Exception as e:
        write_status(jid, state="failed", finished=int(time.time() * 1000), error="The copy stopped unexpectedly. Start it again.")
        print(f"[{jid}] error: {e}")
    finally:
        for p in (p1, p2):
            try: os.remove(p)
            except OSError: pass
        for f in (f"{DIR}/{jid}.json", f"{DIR}/{jid}.cancel"):
            try: os.remove(f)
            except OSError: pass

def main():
    if not MASTER_PASS:
        print("STALWART_MASTER_PASSWORD is not set; the importer cannot write into mailboxes.")
    os.makedirs(DIR, exist_ok=True)
    # a job left "running" by a restart is picked up again (imapsync skips what was already copied)
    while True:
        for name in sorted(os.listdir(DIR)):
            if re.fullmatch(r"[0-9a-f]{24}\.json", name):
                try:
                    job = json.load(open(f"{DIR}/{name}"))
                except Exception:
                    continue
                if os.path.exists(f"{DIR}/{job['id']}.cancel"):
                    write_status(job["id"], state="cancelled", finished=int(time.time() * 1000))
                    for f in (f"{DIR}/{name}", f"{DIR}/{job['id']}.cancel"):
                        try: os.remove(f)
                        except OSError: pass
                    continue
                print(f"[{job['id']}] import {job['provider']} -> workspace mailbox")
                run(job)
        time.sleep(5)

if __name__ == "__main__":
    main()
