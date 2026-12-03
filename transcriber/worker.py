"""GlobalHostia Meet transcriber.

Watches /recordings for <meeting>.mp4 + <meeting>.mp4.json (written by the Meet app when recording stops).
When the video file has stopped growing it: transcribes with faster-whisper (CPU, int8), optionally asks an
OpenAI-compatible API for a summary with action items, and emails transcript + summary to the attendees who
gave an email address. Results are kept next to the recording as .txt / .vtt / .summary.md / .done.
"""
import json, os, smtplib, time, glob, ssl
from email.message import EmailMessage
import requests
from faster_whisper import WhisperModel

DIR = "/recordings"
MODEL = os.environ.get("WHISPER_MODEL", "small")
THREADS = int(os.environ.get("WHISPER_THREADS", "2"))
BRAND = os.environ.get("BRAND_NAME", "GlobalHostia Workspace")
model = None


def log(*a):
    print(time.strftime("%H:%M:%S"), *a, flush=True)


def stable(path, wait=20):
    """True when the file size has not changed for `wait` seconds (egress finished writing)."""
    s1 = os.path.getsize(path)
    time.sleep(wait)
    return os.path.exists(path) and os.path.getsize(path) == s1 and s1 > 0


def ts(t):
    h, r = divmod(t, 3600); m, s = divmod(r, 60)
    return f"{int(h):02d}:{int(m):02d}:{s:06.3f}"


def transcribe(path):
    global model
    if model is None:
        log("loading model", MODEL)
        model = WhisperModel(MODEL, device="cpu", compute_type="int8", cpu_threads=THREADS, download_root="/models")
    lines, vtt = [], ["WEBVTT", ""]
    try:
        segs, info = model.transcribe(path, vad_filter=True, beam_size=1)
    except ValueError as e:
        # no speech at all (everyone muted, or only noise): the voice filter leaves nothing and faster-whisper's
        # language detection fails with "max() arg is an empty sequence". Still send the email, without a transcript.
        if "empty sequence" not in str(e):
            raise
        log("no speech found in", os.path.basename(path))
        return "", "", "\n".join(vtt)
    for s in segs:
        txt = s.text.strip()
        if not txt:
            continue
        lines.append(f"[{ts(s.start)[:8]}] {txt}")
        vtt += [f"{ts(s.start)} --> {ts(s.end)}", txt, ""]
    return info.language, "\n".join(lines), "\n".join(vtt)


def summarize(text, title):
    url, key = os.environ.get("SUMMARY_API_URL", "").rstrip("/"), os.environ.get("SUMMARY_API_KEY", "")
    if not url or not key or not text:
        return ""
    prompt = ("Summarise this meeting transcript for the attendees. Use these headings: Summary (3-5 sentences), "
              "Decisions, Action items (owner - task - due date if mentioned), Open questions. Keep the language of "
              f"the meeting. Meeting: {title}\n\nTranscript:\n{text[:60000]}")
    try:
        r = requests.post(f"{url}/chat/completions", timeout=120, headers={"Authorization": f"Bearer {key}"},
                          json={"model": os.environ.get("SUMMARY_MODEL", "gpt-4o-mini"),
                                "messages": [{"role": "user", "content": prompt}], "temperature": 0.2})
        r.raise_for_status()
        return r.json()["choices"][0]["message"]["content"].strip()
    except Exception as e:  # summary is optional; the transcript still goes out
        log("summary failed:", e)
        return ""


def send(meta, transcript, vtt, summary):
    to = [e for e in meta.get("emails", []) if "@" in e][:50]
    host, user, pw = os.environ.get("SMTP_HOST"), os.environ.get("SMTP_USER"), os.environ.get("SMTP_PASSWORD")
    if not to or not host or not user or not pw:
        log("no recipients or SMTP not configured; kept on disk only")
        return
    msg = EmailMessage()
    title = meta.get("title") or meta.get("room")
    msg["Subject"] = f"Meeting notes: {title}"
    msg["From"] = f"{BRAND} Meet <{os.environ.get('MAIL_FROM', user)}>"
    msg["To"] = ", ".join(to)
    days = int(os.environ.get("RECORDING_KEEP_DAYS", "30") or 30)
    body = ((summary + "\n\n---\n\n" if summary else "")
            + ("Full transcript is attached.\n\n" if transcript else "No speech was found in this recording, so there is no transcript.\n\n")
            + f"Watch or download the recording in {BRAND.replace(' Workspace', '')} Workspace > Recordings. "
            + f"Important: the recording is deleted automatically {days} days after the meeting and cannot be restored. Download it before then if you need to keep it.\n\n"
            + f"{BRAND}")
    msg.set_content(body)
    if transcript:
        msg.add_attachment(transcript.encode(), maintype="text", subtype="plain", filename=f"{meta.get('room')}-transcript.txt")
        msg.add_attachment(vtt.encode(), maintype="text", subtype="vtt", filename=f"{meta.get('room')}-captions.vtt")
    with smtplib.SMTP(host, int(os.environ.get("SMTP_PORT", "587")), timeout=60) as s:
        s.starttls(context=ssl.create_default_context())
        s.login(user, pw)
        s.send_message(msg)
    log("emailed", len(to), "attendee(s)")


def handle(sidecar):
    video = sidecar[:-5]
    if not os.path.exists(video) or not stable(video):
        return
    meta = json.load(open(sidecar))
    log("transcribing", os.path.basename(video))
    lang, text, vtt = transcribe(video)
    base = video[:-4]
    open(base + ".txt", "w").write(text)
    open(base + ".vtt", "w").write(vtt)
    summary = summarize(text, meta.get("title") or meta.get("room"))
    if summary:
        open(base + ".summary.md", "w").write(summary)
    try:
        send(meta, text, vtt, summary)
    finally:
        open(sidecar[:-5] + ".done", "w").write(lang or "")


if __name__ == "__main__":
    log(f"{BRAND} transcriber ready (model {MODEL}, {THREADS} threads)")
    while True:
        for sc in sorted(glob.glob(os.path.join(DIR, "*.mp4.json"))):
            if os.path.exists(sc[:-5] + ".done"):
                continue
            try:
                handle(sc)
            except Exception as e:
                log("failed", os.path.basename(sc), e)
                open(sc[:-5] + ".done", "w").write("error")
        time.sleep(15)
