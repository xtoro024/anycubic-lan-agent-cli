#!/usr/bin/env node
// MCP server (stdio) for anycubic-lan-agent-cli. Each tool runs kobra.mjs as a subprocess, so the
// printer connection never shares stdout with the JSON-RPC stream. Nothing here is logged to stdout.
// Config: KOBRA_HOST=<printer-ip> (required). Optional: KOBRA_AMS, KOBRA_LEVEL, KOBRA_LIGHT, KOBRA_OUT.
import { execFile } from 'child_process';
import path from 'path';
import { fileURLToPath } from 'url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';

const CLI = path.join(path.dirname(fileURLToPath(import.meta.url)), 'kobra.mjs');
const HUMAN_OK = 'Only call this after the human explicitly confirmed it in this conversation ' +
  '(bed empty, right plate and filament loaded, someone nearby). Never on your own initiative.';

function run(args, timeoutMs) {
  return new Promise(resolve => {
    if (!process.env.KOBRA_HOST) return resolve(fail('KOBRA_HOST is not set in the MCP server config.'));
    execFile(process.execPath, [CLI, ...args], { timeout: timeoutMs, maxBuffer: 1 << 20, env: process.env },
      (err, stdout, stderr) => {
        const text = [stdout, stderr].map(s => String(s || '').trim()).filter(Boolean).join('\n');
        if (err) resolve(fail(text || (err.killed ? `Timed out after ${timeoutMs / 1000} s` : err.message)));
        else resolve({ content: [{ type: 'text', text: text || 'ok' }] });
      });
  });
}
const fail = text => ({ content: [{ type: 'text', text }], isError: true });
const file = z.string().describe('Path to a sliced .gcode file on the machine running this server (absolute path recommended)');
const abs = p => path.resolve(p);

const server = new McpServer({ name: 'anycubic-lan-agent', version: '0.2.0' });

server.registerTool('printer_status', {
  title: 'Printer status',
  description: 'Read the printer state: idle/busy/printing, nozzle and bed temperatures, current job with progress and ' +
    'remaining minutes, and the filament slots of the ACE unit. Read-only; call this before any other action.',
  inputSchema: {}, annotations: { readOnlyHint: true },
}, () => run(['status'], 60_000));

server.registerTool('printer_light_state', {
  title: 'Light state', description: 'Read whether the printer light is on. Read-only.',
  inputSchema: {}, annotations: { readOnlyHint: true },
}, () => run(['lightstate'], 60_000));

server.registerTool('printer_light', {
  title: 'Switch light', description: 'Switch the printer light on or off.',
  inputSchema: { state: z.enum(['on', 'off']) }, annotations: { destructiveHint: false },
}, ({ state }) => run(['light', state], 60_000));

server.registerTool('printer_upload', {
  title: 'Upload G-code',
  description: 'Upload a sliced .gcode file to the printer without starting it. Large files can take a few minutes. ' +
    'Do not call while a print is running unless the human asked for it.',
  inputSchema: { file }, annotations: { destructiveHint: false },
}, ({ file: f }) => run(['upload', abs(f)], 900_000));

server.registerTool('printer_start_print', {
  title: 'Start print',
  description: 'Upload a sliced .gcode file and start printing it. ' + HUMAN_OK +
    ' Filament slot and auto-levelling come from the server env (KOBRA_AMS, KOBRA_LEVEL). ' +
    'Afterwards, tell the human the expected time and filament use and check progress with printer_status.',
  inputSchema: { file, confirmed_by_human: z.boolean().describe('true only if the human explicitly said to start this print') },
  annotations: { destructiveHint: true },
}, ({ file: f, confirmed_by_human }) => confirmed_by_human === true
  ? run(['start', abs(f), '--yes'], 900_000)
  : fail('Refused: ask the human to confirm the print first, then call again with confirmed_by_human=true.'));

server.registerTool('printer_pause', {
  title: 'Pause print', description: 'Pause the running print. Safe to use when something looks wrong (spaghetti, noise, warping).',
  inputSchema: {}, annotations: { destructiveHint: false },
}, () => run(['pause'], 60_000));

server.registerTool('printer_resume', {
  title: 'Resume print', description: 'Resume a paused print. ' + HUMAN_OK,
  inputSchema: {}, annotations: { destructiveHint: false },
}, () => run(['resume'], 60_000));

server.registerTool('printer_stop_print', {
  title: 'Cancel print', description: 'Cancel the running print. It cannot be resumed afterwards. Prefer printer_pause. ' + HUMAN_OK,
  inputSchema: { confirmed_by_human: z.boolean().describe('true only if the human explicitly said to cancel the print') },
  annotations: { destructiveHint: true },
}, ({ confirmed_by_human }) => confirmed_by_human === true
  ? run(['stop', '--yes'], 60_000)
  : fail('Refused: ask the human to confirm cancelling the print first, then call again with confirmed_by_human=true.'));

await server.connect(new StdioServerTransport());
