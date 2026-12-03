// Public legal pages for the GlobalHostia Workspace apps (web, iPhone, iPad, Android).
// Store listings link here: /legal/privacy, /legal/terms, /legal/delete-account, /legal/support.
const UPDATED = '2 December 2026';
const CONTACT = 'support@globalhostia.com';

const PAGES = {
  privacy: { title: 'Privacy Policy', body: `
<p class="lead">This policy explains what the GlobalHostia Workspace apps (web, iPhone, iPad and Android) do with your data. GlobalHostia, Dubai, United Arab Emirates, provides the service. If you use Workspace through your employer, your company is the controller of your work data and GlobalHostia processes it on the company's behalf.</p>
<h2>1. Data the service handles</h2>
<ul>
<li><b>Account:</b> your name, work email address and company, as set by your company admin.</li>
<li><b>Your work content:</b> emails, attachments, calendar events, contacts, files, chat messages and, on plans that include them, meeting recordings, transcripts and summaries. This content is stored on GlobalHostia servers so the service can show it to you.</li>
<li><b>Device sign-in:</b> when you sign in on a phone or tablet we keep a device record (device type, sign-in date, last use) and an encrypted sign-in token so you stay signed in. You can remove devices at any time in Settings.</li>
<li><b>Camera and microphone:</b> used only while you are in a meeting you joined, and only after you allow it. Audio and video are not stored unless the meeting host turns on recording, which every participant sees.</li>
<li><b>Photos and files:</b> only the items you choose to attach or upload.</li>
<li><b>Technical logs:</b> server logs (IP address, time, request) kept for up to 30 days for security and troubleshooting.</li>
</ul>
<h2>2. What we do not do</h2>
<ul>
<li>No advertising, no ad tracking and no selling or sharing of your data with data brokers.</li>
<li>No third-party analytics or tracking SDKs in the apps.</li>
<li>Your content is not used to train AI models. Where your plan includes the assistant (summaries, reply suggestions), the text is processed only to produce that result for you.</li>
</ul>
<h2>3. Why we process data</h2>
<p>To provide the service you or your company signed up for (contract), to keep it secure and prevent abuse (legitimate interest) and to meet legal obligations, including the UAE Federal Decree-Law No. 45 of 2021 on the Protection of Personal Data.</p>
<h2>4. Sharing</h2>
<p>Your content is visible to the people you send it to or share it with, and to your company admins as your company allows. We use infrastructure providers (data centres, email delivery) bound by confidentiality and data protection terms. We disclose data to authorities only when the law requires it.</p>
<h2>5. Security and storage</h2>
<p>All connections use TLS. Sign-in tokens are encrypted at rest. Passwords are never stored in the apps. Data is kept while your account is active; after deletion it is removed from live systems within 30 days and from backups within 90 days. Meeting recordings, transcripts and summaries are deleted automatically 30 days after the meeting and cannot be restored. A participant can create a public link to a recording; anyone with that link can watch and download it until the participant turns the link off or the recording is deleted.</p>
<h2>6. Your rights</h2>
<p>You can ask for access, correction, export or deletion of your data, and object to processing. In the app: Settings → Delete account. Or email <a href="mailto:${CONTACT}">${CONTACT}</a>. If your account belongs to your company, we work with your company admin to complete the request.</p>
<h2>7. Children</h2>
<p>Workspace is a business service and is not meant for children under 16.</p>
<h2>8. Changes</h2>
<p>We will post changes here and update the date below. Important changes are announced in the app.</p>` },
  terms: { title: 'Terms of Use', body: `
<p class="lead">These terms apply to the GlobalHostia Workspace apps and service. By signing in you accept them. Your company's agreement with GlobalHostia (plan, billing, service levels) also applies.</p>
<h2>1. The service</h2>
<p>Workspace gives your company email, calendar, meetings, chat, files and, depending on the plan (Mail, Business or Pro), recordings and an assistant. Features shown in the app follow your company's current plan.</p>
<h2>2. Your account</h2>
<p>Your company admin creates and manages your account. Keep your password private and tell your admin at once if your phone is lost; devices can be signed out in Settings.</p>
<h2>3. Acceptable use</h2>
<ul>
<li>No spam, phishing, malware or unlawful content.</li>
<li>Do not record people without the notice the app shows, or against the law where you are.</li>
<li>Do not try to break, overload or get around the security of the service.</li>
</ul>
<h2>4. Your content</h2>
<p>Your content stays yours (or your company's). You give GlobalHostia only the rights needed to store, process and show it to run the service.</p>
<h2>5. Plans and billing</h2>
<p>Plans are bought and billed yearly by your company on globalhostia.com. The apps do not sell anything and take no payments.</p>
<h2>6. Availability</h2>
<p>We work to keep the service running and backed up, but it may at times be unavailable for maintenance or reasons outside our control.</p>
<h2>7. Ending</h2>
<p>Your company admin can remove your account. We may suspend accounts that break these terms. You can ask for deletion in Settings → Delete account.</p>
<h2>8. Liability and law</h2>
<p>To the extent the law allows, GlobalHostia is not liable for indirect or consequential loss. These terms are governed by the laws of the Emirate of Dubai and the federal laws of the UAE.</p>
<h2>9. Contact</h2>
<p><a href="mailto:${CONTACT}">${CONTACT}</a></p>` },
  'delete-account': { title: 'Delete your Workspace account', body: `
<p class="lead">You can ask for your GlobalHostia Workspace account and its data to be deleted at any time.</p>
<h2>In the app</h2>
<ol><li>Open the menu (☰) → Settings.</li><li>Tap <b>Delete account</b> and confirm.</li></ol>
<p>The request goes to your company admins and to GlobalHostia. Because your account belongs to your company, an admin removes it, or GlobalHostia does so after confirming with your company.</p>
<h2>Without the app</h2>
<p>Email <a href="mailto:${CONTACT}">${CONTACT}</a> from your work address with the subject "Delete my Workspace account".</p>
<h2>What is deleted</h2>
<p>Your mailbox, calendar, contacts, files, chat messages, meeting recordings you own and your signed-in devices. Data is removed from live systems within 30 days and from backups within 90 days. Invoices and records we must keep by law are kept for the legal period.</p>` },
  support: { title: 'Workspace app support', body: `
<p class="lead">Help for the GlobalHostia Workspace app on iPhone, iPad and Android.</p>
<h2>Signing in</h2><p>Use your work email. Your company's sign-in page opens; after you sign in you return to the app.</p>
<h2>Something not working?</h2><p>Ask your company admin first (they manage users and plans). For anything else, email <a href="mailto:${CONTACT}">${CONTACT}</a> or open a ticket on <a href="https://globalhostia.com/contact">globalhostia.com/contact</a>.</p>
<p><a href="/legal/privacy">Privacy Policy</a> · <a href="/legal/terms">Terms of Use</a> · <a href="/legal/delete-account">Delete account</a></p>` },
};

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export function page(name) {
  const p = PAGES[name]; if (!p) return null;
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(p.title)} · GlobalHostia Workspace</title><meta name="robots" content="index,follow">
<style>:root{color-scheme:light dark;--ink:#171a26;--dim:#5b5f70;--bg:#f6f5fa;--card:#fff;--a:#5b34d0}
@media(prefers-color-scheme:dark){:root{--ink:#f2f2f2;--dim:#a3a3a3;--bg:#000;--card:#121212;--a:#c4b5fd}}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.6 Inter,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:720px;margin:0 auto;padding:32px max(16px,env(safe-area-inset-left)) 48px;background:var(--card);min-height:100vh;box-sizing:border-box}
h1{font-size:28px;line-height:1.25;margin:8px 0 4px}h2{font-size:18px;margin:28px 0 6px}.lead{font-size:17px;color:var(--dim)}.up{color:var(--dim);font-size:13px}
a{color:var(--a)}li{margin:4px 0}.brand{font-weight:700;color:var(--a);font-size:14px;letter-spacing:.02em}</style></head>
<body><main><div class="brand">GlobalHostia Workspace</div><h1>${esc(p.title)}</h1><p class="up">Last updated ${UPDATED}</p>${p.body}</main></body></html>`;
}
