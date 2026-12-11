// Meeting recording storage: GlobalHostia Object Storage (S3-compatible, private bucket) when REC_S3_BUCKET is set,
// otherwise the local /recordings folder exactly as before. Same file in meet/ and portal/ (keep them identical).
//
// Layout in the bucket: rec/<room>/<file>.mp4 with everything that belongs to it next to it:
//   <file>.mp4.json (who gets it), <base>.txt / .vtt / .summary.md / .notes.json / .notes.docx (transcriber), <file>.mp4.done
// Never log keys, secrets or presigned URLs.
import { readdir, readFile, writeFile, stat, unlink, mkdir } from 'node:fs/promises';
import { S3Client, ListObjectsV2Command, GetObjectCommand, PutObjectCommand, HeadObjectCommand, DeleteObjectsCommand } from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';

const DIR = process.env.RECORDINGS_DIR || '/recordings';
const BUCKET = process.env.REC_S3_BUCKET || '';
export const FILE = /^[\w.-]{3,160}\.mp4$/;
export const s3on = !!BUCKET;
export const URL_TTL = 900;                       // presigned links live 15 minutes at most

let client = null;
const s3 = () => client || (client = new S3Client({
  endpoint: process.env.REC_S3_ENDPOINT || undefined, region: process.env.REC_S3_REGION || 'us-east-1', forcePathStyle: true,
  credentials: { accessKeyId: process.env.REC_S3_ACCESS_KEY || '', secretAccessKey: process.env.REC_S3_SECRET_KEY || '' },
}));
/** the S3 settings egress needs to upload a recording itself (never logged) */
export const egressS3 = () => ({ accessKey: process.env.REC_S3_ACCESS_KEY || '', secret: process.env.REC_S3_SECRET_KEY || '', region: process.env.REC_S3_REGION || 'us-east-1',
  endpoint: process.env.REC_S3_ENDPOINT || '', bucket: BUCKET, forcePathStyle: true });
/** origin of the storage endpoint (for Content-Security-Policy media-src), '' when on disk */
export const origin = () => { try { return s3on && process.env.REC_S3_ENDPOINT ? new URL(process.env.REC_S3_ENDPOINT).origin : ''; } catch { return ''; } };

/** the meeting code a file belongs to: <room>-YYYY-MM-DDTHH-MM-SS[-notes].mp4 */
export const roomOf = (file) => String(file).replace(/\.mp4.*$/, '.mp4').replace(/-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}(-notes)?\.mp4$/, '') || 'meeting';
const baseOf = (file) => String(file).replace(/\.mp4$/, '');
/** object key of any file of a recording ("<file>.mp4", "<file>.mp4.json", "<base>.txt" …) */
export const keyOf = (name) => `rec/${roomOf(name.replace(/\.(txt|vtt|summary\.md|notes\.json|notes\.docx|json|done)$/, '').replace(/(\.mp4)?$/, '.mp4'))}/${name}`;
/** egress upload path for a new recording */
export const egressKey = (file) => `rec/${roomOf(file)}/${file}`;

const body = async (r) => Buffer.from(await r.Body.transformToByteArray());
const missing = (e) => e?.$metadata?.httpStatusCode === 404 || /NoSuchKey|NotFound/i.test(e?.name || '');

/** every recording video: [{ file, size, at }] */
export async function list() {
  if (!s3on) {
    let names = []; try { names = (await readdir(DIR)).filter((n) => FILE.test(n)); } catch { return []; }
    const out = []; for (const n of names) { const s = await stat(`${DIR}/${n}`).catch(() => null); if (s) out.push({ file: n, size: s.size, at: s.mtimeMs }); }
    return out;
  }
  const out = []; let token;
  do {
    const r = await s3().send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: 'rec/', ContinuationToken: token }));
    for (const o of r.Contents || []) { const n = o.Key.split('/').pop(); if (FILE.test(n)) out.push({ file: n, size: Number(o.Size) || 0, at: new Date(o.LastModified).getTime() }); }
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  return out;
}
/** every object of every recording (for the clean-up): [{ name, at }] */
export async function listAll() {
  if (!s3on) {
    let names = []; try { names = (await readdir(DIR)).filter((n) => /^[\w.-]+$/.test(n)); } catch { return []; }
    const out = []; for (const n of names) { const s = await stat(`${DIR}/${n}`).catch(() => null); if (s?.isFile()) out.push({ name: n, at: s.mtimeMs }); }
    return out;
  }
  const out = []; let token;
  do {
    const r = await s3().send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: 'rec/', ContinuationToken: token }));
    for (const o of r.Contents || []) out.push({ name: o.Key.split('/').pop(), key: o.Key, at: new Date(o.LastModified).getTime() });
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  return out;
}
/** size and time of one file, or null */
export async function head(name) {
  if (!s3on) { const s = await stat(`${DIR}/${name}`).catch(() => null); return s ? { size: s.size, at: s.mtimeMs } : null; }
  try { const r = await s3().send(new HeadObjectCommand({ Bucket: BUCKET, Key: keyOf(name) })); return { size: Number(r.ContentLength) || 0, at: new Date(r.LastModified).getTime() }; }
  catch (e) { if (missing(e)) return null; throw e; }
}
/** file contents as a Buffer, or null */
export async function read(name) {
  if (!s3on) return readFile(`${DIR}/${name}`).catch(() => null);
  try { return await body(await s3().send(new GetObjectCommand({ Bucket: BUCKET, Key: keyOf(name) }))); }
  catch (e) { if (missing(e)) return null; throw e; }
}
export const readText = async (name) => ((await read(name)) || '').toString('utf8');
export async function write(name, data, type = 'application/octet-stream') {
  if (!s3on) { await mkdir(DIR, { recursive: true }); return writeFile(`${DIR}/${name}`, data); }
  await s3().send(new PutObjectCommand({ Bucket: BUCKET, Key: keyOf(name), Body: data, ContentType: type }));
}
/** delete a recording and everything that belongs to it (video, details, transcript, captions, summary, notes) */
export async function remove(file) {
  if (!FILE.test(file)) return 0;
  const base = baseOf(file);
  const mine = (n) => n === file || n.startsWith(`${file}.`) || n.startsWith(`${base}.`);
  if (!s3on) {
    let names = []; try { names = await readdir(DIR); } catch { return 0; }
    let n = 0; for (const f of names.filter(mine)) { await unlink(`${DIR}/${f}`).catch(() => {}); n++; } return n;
  }
  const prefix = `rec/${roomOf(file)}/`; const keys = []; let token;
  do {
    const r = await s3().send(new ListObjectsV2Command({ Bucket: BUCKET, Prefix: prefix, ContinuationToken: token }));
    for (const o of r.Contents || []) if (mine(o.Key.slice(prefix.length))) keys.push({ Key: o.Key });
    token = r.IsTruncated ? r.NextContinuationToken : undefined;
  } while (token);
  for (let i = 0; i < keys.length; i += 1000) await s3().send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys.slice(i, i + 1000), Quiet: true } }));
  return keys.length;
}
/** delete single objects by name (leftovers) */
export async function removeNames(items) {
  if (!items.length) return;
  if (!s3on) { for (const x of items) await unlink(`${DIR}/${x.name}`).catch(() => {}); return; }
  const keys = items.map((x) => ({ Key: x.key || keyOf(x.name) }));
  for (let i = 0; i < keys.length; i += 1000) await s3().send(new DeleteObjectsCommand({ Bucket: BUCKET, Delete: { Objects: keys.slice(i, i + 1000), Quiet: true } }));
}
/** a 15-minute link to the file in the private bucket (s3 only) */
export async function link(name, { download = '', type = '' } = {}) {
  if (!s3on) return null;
  return getSignedUrl(s3(), new GetObjectCommand({ Bucket: BUCKET, Key: keyOf(name),
    ...(download ? { ResponseContentDisposition: `attachment; filename="${download.replace(/[^\w .-]/g, '_')}"` } : {}), ...(type ? { ResponseContentType: type } : {}) }), { expiresIn: URL_TTL });
}
/** local path (disk mode only) */
export const pathOf = (name) => `${DIR}/${name}`;
