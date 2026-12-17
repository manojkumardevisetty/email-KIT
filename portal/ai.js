// Assistant: summaries, reply drafts and questions about a meeting. Uses the same optional OpenAI-compatible
// endpoint as the meeting transcriber (SUMMARY_API_URL / SUMMARY_API_KEY / SUMMARY_MODEL). Without it, simple built-in rules.
const env = process.env;
export const enabled = () => !!(env.SUMMARY_API_URL && env.SUMMARY_API_KEY);

async function chat(system, user, max = 500) {
  const r = await fetch(`${env.SUMMARY_API_URL.replace(/\/$/, '')}/chat/completions`, { method: 'POST', signal: AbortSignal.timeout(45_000),
    headers: { Authorization: `Bearer ${env.SUMMARY_API_KEY}`, 'Content-Type': 'application/json' },
    // newer Claude models reject temperature, so it is only sent to other providers; Claude also needs more room
    // (with 400 a long email came back empty, finish_reason 'length'); only the tokens used are billed
    body: JSON.stringify({ model: env.SUMMARY_MODEL || 'gpt-4o-mini', ...(/anthropic\.com/.test(env.SUMMARY_API_URL) ? { max_tokens: Math.max(max, 1500) } : { temperature: 0.2, max_tokens: max }), messages: [{ role: 'system', content: system }, { role: 'user', content: user }] }) });
  if (!r.ok) throw new Error(`assistant ${r.status}`);
  return (await r.json()).choices?.[0]?.message?.content?.trim() || '';
}

// ---- built-in fallbacks ----
const sentences = (t) => String(t).replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).map((s) => s.trim()).filter((s) => s.length > 20 && s.length < 400);
const SIGN = /^(--\s*$|best( regards)?|kind regards|regards|thanks|thank you|cheers|sent from my|sincerely)/i;
function ruleSummary(text) {
  let body = String(text).split(/\n(?:-- ?\n|On .{5,80} wrote:|From: |-{3,} ?Forwarded)/)[0];
  const lines = body.split('\n'); const cut = lines.findIndex((l, i) => i > 0 && SIGN.test(l.trim()));
  if (cut > 0) body = lines.slice(0, cut).join('\n');
  if (body.trim().split(/\s+/).length < 25) return { points: [], asks: /\?/.test(body) ? [body.trim().replace(/\s+/g, ' ').slice(0, 200)] : [] };
  const ss = sentences(body);
  const score = (s) => (/\?/.test(s) ? 3 : 0) + (/\b(please|could you|can you|need|deadline|by (mon|tue|wed|thu|fri|sat|sun|tomorrow|today|end of)|asap|urgent|confirm|approve)\b/i.test(s) ? 3 : 0)
    + (/\b\d{1,2}(:\d{2})?\s?(am|pm)\b|\b\d{1,2} (jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(s) ? 2 : 0) + (/\b(AED|USD|\$|€|£)\s?\d/.test(s) ? 2 : 0);
  const top = ss.map((s, i) => ({ s, i, k: score(s) + (i === 0 ? 1 : 0) })).sort((a, b) => b.k - a.k).slice(0, 3).sort((a, b) => a.i - b.i);
  const asks = ss.filter((s) => /\?|\b(please|could you|can you)\b/i.test(s)).slice(0, 3);
  return { points: top.map((x) => x.s), asks };
}
const QUICK = ['Thanks, I have received this and will reply shortly.', 'Thanks! That works for me.', 'Could we discuss this on a quick call?'];

export async function summarizeMail(m, rulesOnly = false) {
  if (enabled() && !rulesOnly) {
    try {
      const out = await chat('You help a busy professional read email. Reply in the language of the email. Return JSON only: {"points":[up to 3 short bullet strings],"asks":[what the sender wants from the reader, up to 3],"replies":[3 short reply options, one sentence each]}',
        `From: ${m.from?.name} <${m.from?.email}>\nSubject: ${m.subject}\n\n${String(m.text).slice(0, 12000)}`, 400);
      const p = JSON.parse(out.replace(/^```json|```$/g, '').trim());
      return { ai: true, points: (p.points || []).slice(0, 3), asks: (p.asks || []).slice(0, 3), replies: (p.replies || QUICK).slice(0, 3) };
    } catch (e) { console.warn(e.message); }
  }
  return { ai: false, ...ruleSummary(m.text), replies: QUICK };
}
export async function draft({ instruction, original, from, subject, me }) {
  if (!enabled()) return null;
  return chat('You write clear, friendly, professional emails. Return only the email body text, no subject line, signed with the sender first name.',
    `Sender: ${me}\n${original ? `Replying to ${from} about "${subject}":\n${String(original).slice(0, 8000)}\n\n` : ''}What to write: ${String(instruction).slice(0, 2000)}`, 600);
}
export async function askMeeting({ title, transcript, question }) {
  if (enabled()) return chat('Answer questions about a meeting using only its transcript. Be brief. If the transcript does not say, say so. Answer in the language of the question.',
    `Meeting: ${title}\nTranscript:\n${String(transcript).slice(0, 60000)}\n\nQuestion: ${String(question).slice(0, 500)}`, 400);
  const words = String(question).toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) || [];
  const lines = String(transcript).split(/\n+/).map((l) => ({ l, k: words.filter((w) => l.toLowerCase().includes(w)).length })).filter((x) => x.k).sort((a, b) => b.k - a.k).slice(0, 4);
  return lines.length ? `Parts of the meeting that mention this:\n${lines.map((x) => `• ${x.l.trim()}`).join('\n')}` : 'I could not find that in the transcript.';
}

// Search: a short answer from the person's own top results (titles, snippets and the first emails' text)
export async function answerSearch({ question, context }) {
  if (!enabled() || !context.trim()) return null;
  return chat('Answer the question using only the workspace items given (emails, chats, files, people). Two or three sentences. Mention which item the answer comes from. If they do not answer it, say you could not find it. Answer in the language of the question.',
    `Question: ${String(question).slice(0, 300)}\n\nItems:\n${context.slice(0, 20000)}`, 300);
}

// Daily briefing: a short, friendly read of the day from unread email, chats and today's meetings
export async function dailyBriefing({ name, mail, chats, events, evening, steps = [], now = '', lang = '' }) {
  const chatL = (sys, ...r) => chatL(lang === 'ar' ? `${sys} Write all text in Arabic (Modern Standard Arabic).` : sys, ...r);
  if (!enabled()) return null;
  const out = await chatL((evening ? 'You are a calm executive assistant. Write the person\'s end-of-day wrap-up: what is still open from today (unread email, chats waiting) and how tomorrow starts (the meetings listed are TOMORROW). Keep it short and reassuring.' : 'You are a calm executive assistant. Write the person\'s daily briefing from their workspace data.') + ' Return JSON only: {"summary":"2-3 sentences, warm and direct, what matters most today","actions":[up to 4 short to-do strings, most important first]}. Use only the data given; never invent names, times or numbers.',
    `${now ? `Now: ${now}. Anything before this time has already happened; never call a past meeting upcoming.\n` : ''}Person: ${name}\nUnread emails:\n${mail.map((m) => `- ${m.from}: "${m.subject}" — ${m.preview}`).join('\n') || '(none)'}\nNext steps agreed in recent meetings (mention the ones the person owns as to-dos):\n${steps.map((n) => `- ${n.meeting}: ${[n.owner, n.task, n.due && `by ${n.due}`].filter(Boolean).join(' — ')}`).join('\n') || '(none)'}\nChats with unread messages:\n${chats.map((c) => `- ${c.name} (${c.unread} unread)${c.last ? `: ${c.last.who}: ${c.last.text}` : ''}`).join('\n') || '(none)'}\n${evening ? 'Tomorrow\'s meetings' : 'Today\'s meetings'}:\n${events.map((e) => `- ${e.title} at ${e.time}${e.meet ? ' (online)' : ''}`).join('\n') || '(none)'}`, 500);
  const p = JSON.parse(out.replace(/^```json|```$/g, '').trim());
  return { summary: String(p.summary || ''), actions: (p.actions || []).map(String).slice(0, 4) };
}
export async function askDay({ question, context, history, name, now = '', lang = '' }) {
  const chatL = (sys, ...r) => chatL(lang === 'ar' ? `${sys} Write all text in Arabic (Modern Standard Arabic).` : sys, ...r);
  return chatL(`You are ${name ? name.split(' ')[0] + "'s" : 'a'} workspace assistant, like a helpful chat assistant. Answer using only the workspace items given (unread emails, chats, meetings). Be concise and conversational. Write plain text with no markdown (no **, #, or backticks); for a list, start each line with "• ". Use the current date and time given to tell what has already happened. Name the sender or meeting you refer to. If the items do not answer it, say so. Answer in the language of the question.`,
    `${now ? `Now: ${now}. Meetings marked finished have already happened.\n\n` : ''}Workspace items:\n${context || '(nothing unread and no meetings)'}\n\n${history ? `Conversation so far:\n${history}\n\n` : ''}Question: ${question}`, 600);
}

export async function prepMeeting({ title, description, mail, chats }) {
  return chat('You help someone get ready for a meeting in two minutes. From the items given, write 2-3 short bullet points: what is open with these people and what to have ready. Use only the data given; never invent facts. Plain text bullets starting with "• ".',
    `Meeting: ${title}\n${description ? `Agenda/description: ${String(description).slice(0, 1500)}\n` : ''}Recent emails from the attendees:\n${mail.map((m) => `- ${m.from}: "${m.subject}" — ${m.preview || ''}`).join('\n') || '(none)'}\nChats with them:\n${chats.map((c) => `- ${c.name}${c.last ? `: ${c.last.who}: ${c.last.text}` : ''}`).join('\n') || '(none)'}`, 300);
}
