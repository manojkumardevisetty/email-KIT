"""GlobalHostia Meet transcriber.

Watches /recordings for <meeting>.mp4 + <meeting>.mp4.json (written by the Meet app when recording stops).
When the video file has stopped growing it: transcribes with faster-whisper (CPU, int8), optionally asks an
OpenAI-compatible API for a summary with action items, and emails transcript + summary to the attendees who
gave an email address. Results are kept next to the recording as .txt / .vtt / .summary.md / .notes.json / .notes.docx / .done.

Meeting notes come in three parts, like Google Meet's notes document:
  1. Quick notes   - the key points in a few lines, plus next steps (who, what, when)
  2. Summary notes - each topic discussed with its details, decisions and open questions
  3. Transcript    - everything that was said, with times
They are written into a Word document (<meeting>.notes.docx) that is attached to the email and opens in the Recordings
page, and the quick notes are the body of the email.
"""
import json, os, re, smtplib, time, glob, ssl, datetime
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


NOTES_PROMPT = """You write meeting notes for the attendees, like Google Meet's notes. Use the language of the meeting.
Reply with JSON only, in this shape:
{"quick": ["the 3-7 most important points, one short sentence each"],
 "next_steps": [{"owner": "name or empty", "task": "what to do", "due": "when, or empty"}],
 "sections": [{"heading": "topic discussed", "points": ["detail", "detail"]}],
 "decisions": ["decision made"],
 "open_questions": ["question still open"]}
Use only what was said. Leave a list empty if nothing fits. Meeting: """


def notes_for(text, title):
    """Structured notes from the transcript (needs SUMMARY_API_URL/KEY); {} when not available."""
    url, key = os.environ.get("SUMMARY_API_URL", "").rstrip("/"), os.environ.get("SUMMARY_API_KEY", "")
    if not url or not key or not text:
        return {}
    try:
        r = requests.post(f"{url}/chat/completions", timeout=180, headers={"Authorization": f"Bearer {key}"},
                          json={"model": os.environ.get("SUMMARY_MODEL", "gpt-4o-mini"), "max_tokens": 4000,
                                # Claude's OpenAI-compatible endpoint rejects json_object, and newer Claude models reject temperature;
                                # the prompt asks for JSON and we parse it below
                                **({} if "anthropic.com" in url else {"temperature": 0.2, "response_format": {"type": "json_object"}}),
                                "messages": [{"role": "user", "content": f"{NOTES_PROMPT}{title}\n\nTranscript:\n{text[:60000]}"}]})
        r.raise_for_status()
        raw = r.json()["choices"][0]["message"]["content"].strip()
        raw = re.sub(r"^```(?:json)?|```$", "", raw).strip()
        if not raw.startswith("{") and "{" in raw: raw = raw[raw.index("{"):raw.rindex("}") + 1]
        n = json.loads(raw)
        clean = lambda xs: [str(x).strip() for x in (xs or []) if str(x).strip()][:30]
        return {"quick": clean(n.get("quick")),
                "next_steps": [{k: str(x.get(k, "")).strip() for k in ("owner", "task", "due")} for x in (n.get("next_steps") or []) if isinstance(x, dict) and str(x.get("task", "")).strip()][:30],
                "sections": [{"heading": str(x.get("heading", "")).strip() or "Discussion", "points": clean(x.get("points"))} for x in (n.get("sections") or []) if isinstance(x, dict)][:20],
                "decisions": clean(n.get("decisions")), "open_questions": clean(n.get("open_questions"))}
    except Exception as e:  # notes are optional; the transcript still goes out
        log("notes failed:", e)
        return {}


def step_line(x):
    return " - ".join(p for p in [x.get("owner"), x.get("task"), (f"by {x['due']}" if x.get("due") else "")] if p)


def notes_markdown(n):
    """The same notes as Markdown (.summary.md, used by the Recordings page and the email)."""
    out = []
    if n.get("quick"):
        out += ["# Quick notes"] + [f"- {x}" for x in n["quick"]] + [""]
    if n.get("next_steps"):
        out += ["# Next steps"] + [f"- {step_line(x)}" for x in n["next_steps"]] + [""]
    if n.get("sections") or n.get("decisions") or n.get("open_questions"):
        out += ["# Summary notes"]
        for sec in n.get("sections", []):
            out += [f"## {sec['heading']}"] + [f"- {p}" for p in sec["points"]] + [""]
        if n.get("decisions"):
            out += ["## Decisions"] + [f"- {x}" for x in n["decisions"]] + [""]
        if n.get("open_questions"):
            out += ["## Open questions"] + [f"- {x}" for x in n["open_questions"]] + [""]
    return "\n".join(out).strip()


def notes_docx(path, meta, n, transcript, when):
    """Meeting notes document: 1 Quick notes, 2 Summary notes, 3 Transcript."""
    try:
        from docx import Document
        from docx.shared import Pt, RGBColor
    except Exception as e:
        log("python-docx missing:", e); return False
    title = meta.get("title") or meta.get("room") or "Meeting"
    d = Document()
    st = d.styles["Normal"]; st.font.name = "Calibri"; st.font.size = Pt(11)
    h = d.add_heading(f"Meeting notes: {title}", 0)
    info = d.add_paragraph()
    r = info.add_run(f"{when:%A %d %B %Y, %H:%M}  ·  {BRAND}"); r.font.color.rgb = RGBColor(0x6B, 0x6F, 0x80)
    people = [e for e in meta.get("emails", []) if "@" in e]
    if people:
        p = d.add_paragraph(); p.add_run("Attendees: ").bold = True; p.add_run(", ".join(people))
    p = d.add_paragraph(); p.add_run("Contents: ").bold = True; p.add_run("1. Quick notes   2. Summary notes   3. Transcript")

    d.add_heading("1. Quick notes", 1)
    if n.get("quick"):
        for x in n["quick"]: d.add_paragraph(x, style="List Bullet")
    else:
        d.add_paragraph("Notes are not available for this meeting." if transcript else "No speech was found in this recording.")
    if n.get("next_steps"):
        d.add_heading("Next steps", 2)
        for x in n["next_steps"]:
            q = d.add_paragraph(style="List Bullet")
            if x.get("owner"): q.add_run(f"{x['owner']}: ").bold = True
            q.add_run(x["task"] + (f" (by {x['due']})" if x.get("due") else ""))

    d.add_heading("2. Summary notes", 1)
    if n.get("sections"):
        for sec in n["sections"]:
            d.add_heading(sec["heading"], 2)
            for pt in sec["points"]: d.add_paragraph(pt, style="List Bullet")
    else:
        d.add_paragraph("Not available for this meeting.")
    if n.get("decisions"):
        d.add_heading("Decisions", 2)
        for x in n["decisions"]: d.add_paragraph(x, style="List Bullet")
    if n.get("open_questions"):
        d.add_heading("Open questions", 2)
        for x in n["open_questions"]: d.add_paragraph(x, style="List Bullet")

    d.add_heading("3. Transcript", 1)
    if transcript:
        for line in transcript.splitlines():
            m = re.match(r"^\[(\d\d:\d\d:\d\d)\]\s*(.*)$", line)
            q = d.add_paragraph()
            if m:
                t = q.add_run(m.group(1) + "  "); t.font.color.rgb = RGBColor(0x6B, 0x6F, 0x80); t.font.size = Pt(9)
                q.add_run(m.group(2))
            else:
                q.add_run(line)
    else:
        d.add_paragraph("No speech was found in this recording.")
    days = int(os.environ.get("RECORDING_KEEP_DAYS", "30") or 30)
    f = d.add_paragraph(); fr = f.add_run(f"Notes are written by the meeting assistant from the recording and can contain mistakes. The recording and these notes are deleted from {BRAND} {days} days after the meeting; save this document to keep them.")
    fr.italic = True; fr.font.size = Pt(9); fr.font.color.rgb = RGBColor(0x6B, 0x6F, 0x80)
    d.core_properties.title = f"Meeting notes: {title}"; d.core_properties.author = BRAND
    d.save(path)
    return True


def send(meta, transcript, vtt, notes, docx_path):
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
    quick = "\n".join(f"- {x}" for x in notes.get("quick", []))
    steps = "\n".join(f"- {step_line(x)}" for x in notes.get("next_steps", []))
    body = ((f"Quick notes\n{quick}\n\n" if quick else "")
            + (f"Next steps\n{steps}\n\n" if steps else "")
            + ("The attached document has the full notes in three parts: quick notes, summary notes and the transcript.\n\n" if os.path.exists(docx_path or "")
               else ("Full transcript is attached.\n\n" if transcript else "No speech was found in this recording, so there is no transcript.\n\n"))
            + f"Watch or download the recording in {BRAND.replace(' Workspace', '')} Workspace > Recordings. "
            + f"Important: the recording is deleted automatically {days} days after the meeting and cannot be restored. Download it before then if you need to keep it.\n\n"
            + f"{BRAND}")
    msg.set_content(body)
    if docx_path and os.path.exists(docx_path):
        safe_title = re.sub(r"[^\w .-]+", "", title)[:60] or meta.get("room")   # Python 3.11: no backslash inside an f-string expression
        msg.add_attachment(open(docx_path, "rb").read(), maintype="application", subtype="vnd.openxmlformats-officedocument.wordprocessingml.document",
                           filename=f"Meeting notes - {safe_title}.docx")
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
    # a video recording made without "AI notes": keep it as a recording only (no transcript, summary or email)
    if meta.get("notes") is False:
        open(sidecar[:-5] + ".done", "w").write("video-only")
        return
    log("transcribing", os.path.basename(video))
    lang, text, vtt = transcribe(video)
    base = video[:-4]
    open(base + ".txt", "w").write(text)
    open(base + ".vtt", "w").write(vtt)
    notes = notes_for(text, meta.get("title") or meta.get("room"))
    if notes:
        json.dump(notes, open(base + ".notes.json", "w"))
        md = notes_markdown(notes)
        if md: open(base + ".summary.md", "w").write(md)
    when = datetime.datetime.fromtimestamp(os.path.getmtime(video))
    docx_path = base + ".notes.docx"
    try:
        if not notes_docx(docx_path, meta, notes, text, when): docx_path = None
    except Exception as e:
        log("notes document failed:", e); docx_path = None
    try:
        send(meta, text, vtt, notes, docx_path)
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
