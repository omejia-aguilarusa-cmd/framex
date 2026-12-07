import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {spawnSync} from 'node:child_process';
import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
import {assetsFor,fail,snapshot,plan} from './project.mjs';

export const dataDirectory = () => process.env.FRAME_X_DATA || path.join(process.env.LOCALAPPDATA || path.join(os.homedir(),'.local','share'),'Frame X');
function folder() {
  const dir = dataDirectory();
  fs.mkdirSync(dir,{recursive:true,mode:0o700});
  return dir;
}
function protect(value, decode = false) {
  if (process.platform !== 'win32') return value;
  const command = decode
    ? '$s=ConvertTo-SecureString ([Console]::In.ReadToEnd()); [Console]::Write([System.Net.NetworkCredential]::new("",$s).Password)'
    : '$s=ConvertTo-SecureString ([Console]::In.ReadToEnd()) -AsPlainText -Force; [Console]::Write((ConvertFrom-SecureString $s))';
  const proc = spawnSync('powershell.exe',['-NoProfile','-NonInteractive','-Command',command],{input:value,encoding:'utf8',windowsHide:true,timeout:10000});
  if (proc.status !== 0 || !proc.stdout) fail('Windows could not access the saved Grok Bot connection.');
  return proc.stdout.trim();
}
function settings() {
  const file = path.join(folder(),'grok-bot.json');
  return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file,'utf8')) : {};
}
export function botStatus() {
  const s = settings();
  return {botId:s.botId || '',webhookConfigured:Boolean(s.webhook && s.key)};
}
export function configureBot({botId = '',webhook = '',key = '',disconnect = false}) {
  const config = disconnect ? {} : settings();
  if (typeof botId !== 'string' || !/^[-\w]{0,160}$/.test(botId)) fail('Enter the Bot ID from its share link, or leave it blank for your primary Bot.');
  config.botId = botId;
  if (webhook || key) {
    let url;
    try {url = new URL(webhook);} catch {fail('Enter the HTTPS URL from the routine and its bearer key.');}
    if (url.protocol !== 'https:' || url.username || url.password || !/(^|\.)(x\.ai|grok\.com|cursor\.com|cursor\.sh)$/i.test(url.hostname)) fail('Use the HTTPS webhook URL from your Grok Bot routine.');
    if (typeof key !== 'string' || !key.trim() || /[\r\n]/.test(key)) fail('Enter the webhook bearer key.');
    config.webhook = url.href;
    config.key = protect(key.trim().replace(/^(?:Authorization:\s*)?Bearer\s+/i,''));
  }
  const file = path.join(folder(),'grok-bot.json'),temp = file+'.'+randomUUID()+'.tmp';
  try {fs.writeFileSync(temp,JSON.stringify(config),{flag:'wx',mode:0o600});fs.renameSync(temp,file);}
  finally {fs.rmSync(temp,{force:true});}
  return botStatus();
}
function withTickets(fn) {
  const db = new DatabaseSync(path.join(folder(),'bot-requests.sqlite'));
  try {
    db.exec('PRAGMA busy_timeout=5000; CREATE TABLE IF NOT EXISTS requests(id TEXT PRIMARY KEY, expires INTEGER, brief TEXT, reply TEXT)');
    db.prepare('DELETE FROM requests WHERE expires <= ?').run(Date.now());
    return fn(db);
  } finally {db.close();}
}
function lookup(db,id) {
  return db.prepare('SELECT * FROM requests WHERE id=?').get(id) ?? fail('This request expired, was canceled, or has already finished.',404);
}
export function botBrief(id) {
  const brief = withTickets(db => JSON.parse(lookup(db,id).brief));
  const {project,revision} = snapshot(brief.file);
  if (revision !== brief.revision) fail('The timeline changed. Request a new edit.',409);
  return {...brief,project,assets:[...assetsFor(brief.file).values()]};
}
export function botReply(id,reply) {
  if (typeof reply?.summary !== 'string' || !reply.summary.trim() || reply.summary.length > 4000 || !Array.isArray(reply.operations) || reply.operations.length>4000) fail('Reply with a summary and an operations array.');
  if(reply.motions!==undefined&&(!Array.isArray(reply.motions)||reply.motions.length>20))fail('Invalid motion scene list.');
  const clean = JSON.stringify({summary:reply.summary,operations:reply.operations,motions:reply.motions,exportMP4:reply.exportMP4===true||undefined});
  if (Buffer.byteLength(clean)>2_000_000) fail('The edit plan is too large.');
  return withTickets(db => {
    const ticket = lookup(db,id);
    if (ticket.reply) {
      if (ticket.reply === clean) return {received:true};
      fail('A reply already exists for this request.',409);
    }
    const {file,revision} = JSON.parse(ticket.brief),current = snapshot(file);
    if (current.revision !== revision) fail('The timeline changed. Request a new edit.',409);
    if (reply.operations.length&&!reply.motions?.length) plan(current.project,reply.operations,assetsFor(file));
    if (!db.prepare('UPDATE requests SET reply=? WHERE id=? AND reply IS NULL').run(clean,id).changes) fail('A reply already exists.',409);
    return {received:true};
  });
}
export async function requestBotPlan(brief,progress,signal) {
  const id = randomUUID(), expires = Date.now()+15*60*1000;
  const s = settings();
  const instructions = 'Use your local Windows computer to run framex brief '+id+' for my Frame X comment, selected clip, project and edit format. Prepare the edit. On that computer save the JSON plan and run framex reply '+id+' <plan.json>. Frame X will apply or preview it according to my choice.';
  const link = new URL('grokbot://app/v1/prompt');
  if (s.botId) link.searchParams.set('id',s.botId);
  link.searchParams.set('text',instructions);
  withTickets(db => db.prepare('INSERT INTO requests(id,expires,brief) VALUES(?,?,?)').run(id,expires,JSON.stringify(brief)));
  try {
    if (s.webhook && s.key) {
      const response = await fetch(s.webhook,{method:'POST',redirect:'error',
        headers:{Authorization:'Bearer '+protect(s.key,true),'Content-Type':'application/json'},
        body:JSON.stringify({requestId:id,instructions}),signal:AbortSignal.any([AbortSignal.timeout(15000),...(signal?[signal]:[])])});
      if (response.status !== 200) fail('Grok Bot declined the webhook (HTTP '+response.status+'). Check the routine URL and key.');
      progress({message:'Grok Bot accepted the request. Waiting for its edit…',botTicket:id});
    } else progress({message:'Open Grok Bot and press Send in its chat. Frame X is waiting for its edit.',botLink:link.href,botTicket:id});
    while (Date.now() < expires) {
      signal?.throwIfAborted();
      const reply = withTickets(db => lookup(db,id).reply);
      if (reply) return {...JSON.parse(reply),provider:'grokbot'};
      await delay(650,undefined,{signal});
    }
    fail('Grok Bot did not return an edit within 15 minutes.');
  } finally {withTickets(db => db.prepare('DELETE FROM requests WHERE id=?').run(id));}
}
