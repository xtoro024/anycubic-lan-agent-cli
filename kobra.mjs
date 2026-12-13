#!/usr/bin/env node
// Anycubic Kobra X LAN client. Protocol as documented by chrisfore/anycubic_ha_local (AGPL-3.0).
// Secrets (token, MQTT password, upload URL) are never printed.
// Usage: KOBRA_HOST=<ip> node kobra.mjs status | upload <file.gcode> | start <file.gcode> --yes | pause | resume | stop --yes | light on|off | lightstate
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import mqtt from 'mqtt';

const HOST = process.env.KOBRA_HOST;
if (!HOST) { console.error('Set KOBRA_HOST=<printer-ip>'); process.exit(2); }
const PORT = 18910;
const PREFIX = 'anycubic/anycubicCloud/v1';
const OUT = process.env.KOBRA_OUT || 'reports.jsonl';
const md5 = s => crypto.createHash('md5').update(s).digest('hex');
const rnd = (n, abc) => Array.from({ length: n }, () => abc[crypto.randomInt(abc.length)]).join('');

async function handshake() {
  const info = await (await fetch(`http://${HOST}:${PORT}/info`)).json();
  if (info.ctrlType !== 'lan') throw new Error(`ctrlType=${info.ctrlType} (LAN-Modus an?)`);
  const token = info.token, ts = Date.now();
  const nonce = rnd(6, 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
  const did = rnd(32, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789');
  const sign = md5(md5(token.slice(0, 16)) + ts + nonce);
  const u = new URL(info.ctrlInfoUrl);
  const qs = new URLSearchParams({ ts, nonce, sign, did });
  const url = `http://${HOST}:${u.port || PORT}${u.pathname}?${u.search ? u.search.slice(1) + '&' : ''}${qs}`;
  const ctrl = await (await fetch(url, { method: 'POST' })).json();
  if (ctrl.code !== 200) throw new Error(`/ctrl abgelehnt: code ${ctrl.code} ${String(ctrl.message || '').slice(0, 60)}`);
  const iv = Buffer.alloc(16); Buffer.from(ctrl.data.token).copy(iv, 0, 0, 16);
  const dec = crypto.createDecipheriv('aes-128-cbc', Buffer.from(token.slice(16, 32)), iv);
  const data = JSON.parse(Buffer.concat([dec.update(Buffer.from(ctrl.data.info, 'base64')), dec.final()]).toString());
  const m = /mqtts?:\/\/([^:]+):(\d+)/.exec(data.broker);
  return { modelId: String(info.modelId), deviceId: data.deviceId, username: data.username, password: data.password,
    brokerPort: +m[2], modelName: info.modelName };
}

function connect(hs) {
  return new Promise((res, rej) => {
    const c = mqtt.connect(`mqtts://${HOST}:${hs.brokerPort}`, { username: hs.username, password: hs.password,
      clientId: `cc-${rnd(8, 'abcdef0123456789')}`, rejectUnauthorized: false, reconnectPeriod: 0, connectTimeout: 10000 });
    c.once('connect', () => c.subscribe(`${PREFIX}/printer/public/${hs.modelId}/${hs.deviceId}/#`, e => e ? rej(e) : res(c)));
    c.once('error', e => rej(new Error('MQTT: ' + e.message)));
  });
}
const send = (c, hs, type, action, data = null) => {
  const msgid = crypto.randomUUID();
  c.publish(`${PREFIX}/web/printer/${hs.modelId}/${hs.deviceId}/${type}`,
    JSON.stringify({ type, action, timestamp: Date.now(), msgid, data }));
  return msgid;
};
const sleep = ms => new Promise(r => setTimeout(r, ms));

function summarize(st) {
  const i = st.info?.data || {}, t = st.tempature?.data || {}, p = i.project || st.print?.data || {};
  const lines = [`Modell: ${st.model}`, `Zustand: ${i.state ?? st.status?.data?.state ?? '?'}`];
  const temp = i.temp || t;
  if (temp) lines.push(`Düse: ${temp.curr_nozzle_temp ?? '?'}/${temp.target_nozzle_temp ?? '?'} °C  Bett: ${temp.curr_hotbed_temp ?? '?'}/${temp.target_hotbed_temp ?? '?'} °C`);
  if (p && (p.filename || p.progress != null)) lines.push(`Job: ${p.filename ?? '?'}  ${p.progress ?? '?'} %  Rest ${p.remain_time ?? '?'} min  (${p.print_status ?? p.state ?? ''})`);
  const box = st.multiColorBox?.data?.multi_color_box;
  if (box) for (const b of box) lines.push(`ACE ${b.id}: ` + (b.slots || []).map((s, k) => `${k + 1}:${s.type || '-'}${s.status != null ? '(' + s.status + ')' : ''}`).join(' '));
  lines.push(`Meldungstypen: ${Object.keys(st).filter(k => k !== 'model').join(', ')}`);
  return lines.join('\n');
}

async function uploadUrl() {
  for (let k = 0; k < 20; k++) {
    const u = st.info?.data?.urls?.fileUploadurl;
    if (u) return u;
    if (k % 6 === 0) send(c, hs, 'info', 'query');
    await sleep(500);
  }
  throw new Error('Drucker nennt keine Upload-URL (info.urls.fileUploadurl)');
}

async function upload(hs, file) {
  const u = new URL(await uploadUrl());
  const url = `http://${HOST}:${u.port || PORT}${u.pathname}${u.search}`;
  const buf = fs.readFileSync(file), name = path.basename(file);
  // Upload per curl: der Form-Parser des Druckers frisst Node-Multipart nicht. URL (mit Token) nur über env.
  const { execFileSync } = await import('child_process');
  const out = execFileSync('sh', ['-c', 'curl -s -m 900 -w "\\n%{http_code}" -H "X-File-Length: $LEN" -F "filename=$NAME" -F "gcode=@$FILE;type=application/octet-stream;filename=$NAME" "$URL"'],
    { env: { ...process.env, URL: url, LEN: String(buf.length), NAME: name, FILE: file } }).toString();
  const nl = out.lastIndexOf('\n'), status = +out.slice(nl + 1);
  let ans = {}; try { ans = JSON.parse(out.slice(0, nl)); } catch {}
  console.log(`Upload HTTP ${status} code ${ans.code ?? '-'} ${String(ans.message ?? '').slice(0, 50)} gespeichert als: ${ans.data?.gcode ?? '?'}`);
  if (status !== 200 || (ans.code != null && ![0, 200].includes(ans.code))) throw new Error('Upload abgelehnt');
  return { name: ans.data?.gcode || name, size: buf.length, md5: md5(buf) };
}

const [cmd, arg] = process.argv.slice(2);
const yes = process.argv.includes('--yes');
const hs = await handshake();
const c = await connect(hs);
const st = { model: `${hs.modelName} (${hs.modelId})` };
const log = fs.createWriteStream(OUT, { flags: 'a' });
const replies = new Map();
c.on('message', (topic, msg) => {
  let o; try { o = JSON.parse(msg); } catch { return; }
  log.write(JSON.stringify({ t: Date.now(), topic: topic.split('/').slice(-2).join('/'), o }) + '\n');
  const type = o.type || topic.split('/').pop();
  st[type] = o;
  if (o.msgid) replies.set(o.msgid, o);
});
try {
  if (cmd === 'status') {
    for (const t of ['info', 'tempature', 'multiColorBox', 'peripherie']) send(c, hs, t, t === 'multiColorBox' ? 'getInfo' : 'query');
    await sleep(6000);
    console.log(summarize(st));
  } else if (cmd === 'upload') {
    const f = await upload(hs, arg);
    console.log(`md5 ${f.md5}  ${f.size} Bytes`);
  } else if (cmd === 'start') {
    if (!yes) throw new Error('start braucht --yes');
    const f = await upload(hs, arg);
    const taskid = String(100000000 + crypto.randomInt(900000000));
    const id = send(c, hs, 'print', 'start', { taskid, filename: f.name, filepath: '/', filetype: 1, filesize: f.size, md5: f.md5,
      ams_settings: JSON.parse(process.env.KOBRA_AMS || '{"use_ams":false,"ams_box_mapping":[]}'),
      task_settings: { auto_leveling: +(process.env.KOBRA_LEVEL || 0), vibration_compensation: 0, flow_calibration: 0, timelapse: { status: 0 }, ai_settings: { status: 0 } } });
    for (let k = 0; k < 30 && !replies.has(id); k++) await sleep(500);
    const r = replies.get(id);
    console.log(`Start-Antwort: code ${r?.code ?? 'keine'} state ${r?.state ?? r?.data?.state ?? '?'} msg ${String(r?.msg ?? r?.message ?? '').slice(0, 60)}`);
    await sleep(5000); send(c, hs, 'info', 'query'); await sleep(3000); console.log(summarize(st));
  } else if (['pause', 'resume', 'stop'].includes(cmd)) {
    if (cmd === 'stop' && !yes) throw new Error('stop braucht --yes');
    send(c, hs, 'print', cmd, { taskid: '-1' }); await sleep(4000); send(c, hs, 'info', 'query'); await sleep(3000);
    console.log(summarize(st));
  } else if (cmd === 'lightstate') {
    send(c, hs, 'light', 'query'); await sleep(3000);
    console.log('Licht:', JSON.stringify(st.light?.data ?? null));
  } else if (cmd === 'light') {
    send(c, hs, 'light', 'control', { type: +(process.env.KOBRA_LIGHT || 3), status: arg === 'on' ? 1 : 0, brightness: arg === 'on' ? 100 : 0 }); await sleep(2500); send(c, hs, 'light', 'query'); await sleep(2500);
    console.log('Licht jetzt:', JSON.stringify(st.light?.data ?? null));
  } else console.log('Befehle: status | upload <f> | start <f> --yes | pause | resume | stop --yes | light on|off');
} finally { c.end(); log.end(); }
