# anycubic-lan-agent-cli

**Give your AI coding agent a 3D printer.**

`anycubic-lan-agent-cli` is a command-line tool and MCP server that lets Claude Code, OpenAI Codex, or any other agent that can run shell commands
drive an **Anycubic 3D printer over its local LAN mode**. It can check the printer, slice a model,
upload the G-code, start the print and watch it. There is no cloud and no Anycubic app in the loop.

Here is how it was born. An agent designed a 3D-printed bathroom fan housing from a LiDAR scan,
sliced it on a home server and started the print on a Kobra X, all on its own. The only thing
the human did was turn on LAN mode and check that the bed was clear.

> Tested on the **Anycubic Kobra X** (model id 20030, built-in 4-slot ACE), December 2026.
> Other recent Anycubic printers that offer "LAN mode" speak the same protocol and will
> probably work, but they are untested. Reports are welcome.

## What it can do

| Action | Command |
|---|---|
| Status: state, temperatures, job progress, ACE filament slots | `status` |
| Upload a G-code file | `upload file.gcode` |
| Upload and start a print | `start file.gcode --yes` |
| Pause / resume / stop | `pause`, `resume`, `stop --yes` |
| Light | `light on`, `light off`, `lightstate` |
| All of the above as MCP tools for agents | `node mcp.mjs` (see below) |
| Slice an STL headless with the official Kobra X profile | `slicer/slice.sh` (OrcaSlicer in Docker) |

## Why agents?

A coding agent with shell access can already write CAD code (e.g. with manifold-3d or OpenSCAD).
This repo closes the loop from *idea* to *physical part*:

```
describe a part → agent writes CAD → STL → slicer/slice.sh → kobra.mjs start → print
                                                             ↑ kobra.mjs status (agent watches)
```

[`AGENTS.md`](AGENTS.md) tells an agent how to use the printer **safely**. Point your agent at it,
or copy it into your project's `CLAUDE.md` / `AGENTS.md`.

## Quick start

1. On the printer, turn **LAN mode** on and note the IP it shows.
2. Install (Node 18+, `curl`):
   ```sh
   git clone https://github.com/xtoro024/anycubic-lan-agent-cli && cd anycubic-lan-agent-cli && npm install
   ```
3. Read the status:
   ```sh
   KOBRA_HOST=192.168.1.50 node kobra.mjs status
   ```
4. Print a file sliced for your printer:
   ```sh
   KOBRA_HOST=192.168.1.50 \
   KOBRA_AMS='{"use_ams":true,"ams_box_mapping":[{"paint_index":0,"ams_index":0,"paint_color":[255,255,255,255],"ams_color":[255,255,255,255],"material_type":"PLA"}]}' \
   node kobra.mjs start part.gcode --yes
   ```
   `ams_index` is the ACE slot (0 to 3) to print from. **Check that the bed is clear first.**

These environment variables are available:

| Variable | Meaning |
|---|---|
| `KOBRA_HOST` | Printer IP (required) |
| `KOBRA_AMS` | Filament slot mapping (see above). Without it the external spool is used. |
| `KOBRA_LEVEL=1` | Auto-leveling before the print (default off) |
| `KOBRA_LIGHT` | Light type (3 on the Kobra X) |
| `KOBRA_OUT` | Append the raw MQTT reports to this file (off by default; the file contains the upload URL with the printer token) |

## Use it as an MCP server (Claude Code, Codex, Claude Desktop, ...)

`mcp.mjs` exposes the same commands as typed MCP tools over stdio, so an agent can use the printer
without shell access:

| Tool | What it does |
|---|---|
| `printer_status` | State, temperatures, job progress, ACE slots (read-only) |
| `printer_light_state` / `printer_light` | Read / switch the light |
| `printer_upload` | Upload a `.gcode` file without starting it |
| `printer_start_print` | Upload and start. Refuses unless `confirmed_by_human: true` |
| `printer_pause` / `printer_resume` | Pause / resume the running print |
| `printer_stop_print` | Cancel. Refuses unless `confirmed_by_human: true` |

The confirmation flag is a seatbelt, not a lock: the tool descriptions tell the agent to set it only after
you said yes. Keep your client's per-tool approval prompts on for `printer_start_print` and `printer_stop_print`.

**Claude Code**

```sh
claude mcp add anycubic --scope user -e KOBRA_HOST=192.168.1.50 -- node /path/to/anycubic-lan-agent-cli/mcp.mjs
```

**Codex** (`~/.codex/config.toml`)

```toml
[mcp_servers.anycubic]
command = "node"
args = ["/path/to/anycubic-lan-agent-cli/mcp.mjs"]
env = { KOBRA_HOST = "192.168.1.50" }
tool_timeout_sec = 900   # uploads of large G-code files take a while
```

**Claude Desktop** (`claude_desktop_config.json`)

```json
{ "mcpServers": { "anycubic": { "command": "node",
  "args": ["/path/to/anycubic-lan-agent-cli/mcp.mjs"], "env": { "KOBRA_HOST": "192.168.1.50" } } } }
```

Paths passed to `printer_upload` / `printer_start_print` are files on the machine running the server.
Uploading a large file can take a minute or more over Wi-Fi; if your client gives up earlier, raise its
MCP tool timeout (`MCP_TOOL_TIMEOUT` in Claude Code, `tool_timeout_sec` in Codex).

## Slicing on a headless Linux server

OrcaSlicer 2.5.3 and later ship the Kobra X profile ("Anycubic Kobra X 0.4 nozzle").

1. Download the OrcaSlicer Linux AppImage and extract it. Use `./OrcaSlicer.AppImage --appimage-extract`,
   or `unsquashfs -o <offset> ...` if `/tmp` is `noexec` (the offset is the end of the ELF section headers).
2. The AppImage needs glibc 2.38 or newer, plus GTK/WebKit. On older hosts (e.g. TrueNAS), use the container:
   `docker build -t orca-cli:local slicer/`
3. Prepare the profiles. The bundled vendor profiles are packed (`.opc`), so take the JSON from the OrcaSlicer
   repo and flatten them:
   ```sh
   mkdir work && cd work
   curl -sO https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/v2.5.3/resources/profiles/Anycubic.json
   python3 ../slicer/resolve_profiles.py "Anycubic Kobra X 0.4 nozzle" \
     "0.20mm Standard @Anycubic Kobra X" "Anycubic PLA+ @Anycubic Kobra X 0.4 nozzle"
   ```
   The script also applies two fixes the CLI needs. First, `retraction_distances_when_cut = 18`, because 0 is
   rejected with "Param values in 3mf/config error". Second, `curr_bed_type = Textured PEI Plate`, because
   otherwise the bed only heats to 35 °C.
4. Slice: `ORCA_DIR=/path/to/orcaslicer slicer/slice.sh work model.stl` → `work/out/plate_1.gcode`.
   For supports, add `"enable_support": "1", "support_type": "tree(auto)"` to `process.json`.

## How the LAN protocol works

The protocol is documented by [chrisfore/anycubic_ha_local](https://github.com/chrisfore/anycubic_ha_local).
Full credit goes there. This repo is a small standalone reimplementation, plus the upload details
that differ on the Kobra X.

1. `GET http://<ip>:18910/info` returns `token`, `ctrlInfoUrl` and `modelId`.
2. `POST <ctrlInfoUrl>?ts=<ms>&nonce=<6 chars>&sign=<sig>&did=<32 chars>`, with
   `sig = md5( md5(token[0:16]) + ts + nonce )`.
3. The answer's `data.info` is AES-128-CBC encrypted. The key is `token[16:32]` and the IV is `data.token`.
   Once decrypted it holds the MQTT `broker`, `username`, `password` and `deviceId`.
4. MQTT runs over TLS on port 9883. The certificate is self-signed and expired, so don't verify it.
   - Commands go to `anycubic/anycubicCloud/v1/web/printer/<modelId>/<deviceId>/<type>`.
   - Reports come from `anycubic/anycubicCloud/v1/printer/public/<modelId>/<deviceId>/#`.
   - The body is `{type, action, timestamp, msgid, data}`, e.g. `{type:"info", action:"query"}`.
5. Upload works like this:
   - On the Kobra X the upload URL is **not** in `/info`. It comes in the MQTT `info` report as
     `data.urls.fileUploadurl`.
   - Send a multipart `POST` with the fields `filename` and `gcode`, plus the header `X-File-Length`.
   - The printer's form parser is picky. A curl-style body works, but Node's `fetch` + `FormData` gets
     `19005 Parsing form fail`, so the client calls `curl`.
6. To start a print, send `{type:"print", action:"start", data:{taskid, filename, filepath:"/", filetype:1, filesize, md5, ams_settings, task_settings}}`.
   The printer answers `code 0` and goes `busy`, then `printing`.

Kobra X specifics: the built-in ACE reports box id `-1`, and the light is type `3`.

## Roadmap / ideas

- **Home Assistant**: a service to upload and start a sliced file from HA. For status and controls today,
  see [anycubic_ha_local](https://github.com/chrisfore/anycubic_ha_local).
- **More printers**: other Anycubic LAN-mode models. Other brands with local APIs (Bambu Lab via MQTT,
  Elegoo via SDCP, Prusa via PrusaLink) could sit behind the same agent-facing commands.
- Camera snapshot, so the agent can look at the first layer.

Contributions and test reports for other printers are welcome.

## Safety

- `start` and `stop` need `--yes`. Starting homes and heats the printer, so check that the bed is clear.
- A person should watch the first layer of a print. See [`AGENTS.md`](AGENTS.md).
- The client never prints the token, the MQTT password or the upload URL. Raw reports are only written when
  you set `KOBRA_OUT` (mode 600); keep that file private, it contains the upload URL with the printer token.

## License

AGPL-3.0-or-later, the same license as the integration the protocol knowledge comes from.
This project is not affiliated with Anycubic.
