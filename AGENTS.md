# Using the 3D printer (instructions for AI agents)

You can operate an Anycubic printer over LAN with `node kobra.mjs <command>`.
If the `anycubic` MCP server is connected, use its `printer_*` tools instead; the same rules apply
(set `confirmed_by_human` only after the human said yes to that exact print or cancel).
`KOBRA_HOST` must be set to the printer's IP.

## Rules

1. **Never start a print without the human's explicit go-ahead for that print.** Before you start,
   ask them to confirm three things: the bed is clear, the right plate is on it, and the right
   filament is in the slot you will use.
2. Run `status` first. Only start when the state is `free`.
3. Never print or log the token, the MQTT password or the upload URL. The client already hides them.
   Do not work around that.
4. If anything looks wrong while printing, run `pause`. Use `stop --yes` only when the human asks for it.
5. Tell the human the estimated print time and filament use before you start.
   Both are in the G-code header as `estimated printing time` and `filament used [g]`.

## Workflow

```sh
node kobra.mjs status                       # state, temperatures, ACE slots (type and colour)
slicer/slice.sh work model.stl              # -> work/out/plate_1.gcode (see README)
grep -E "^; (estimated printing time|filament used \[g\])" work/out/plate_1.gcode
# ask the human, then:
KOBRA_AMS='{"use_ams":true,"ams_box_mapping":[{"paint_index":0,"ams_index":<slot 0-3>,"paint_color":[r,g,b,255],"ams_color":[r,g,b,255],"material_type":"PLA"}]}' \
  node kobra.mjs start work/out/plate_1.gcode --yes
node kobra.mjs status                       # repeat now and then: progress, remaining minutes
```

## Reading `status`

| Field | Meaning |
|---|---|
| `free` | Idle |
| `busy` | Doing something. The job line shows the phase: `nozzle_heating`, `nozzle_purging`, `printing`, ... |
| `ACE -1: 1:PLA+(5) ...` | Built-in ACE, slot number, material, slot status (5 = loaded) |

## Model design tips for prints

- Keep each part within the bed (Kobra X: 260 × 260 mm). Leave a margin.
- Avoid overhangs steeper than 45°, or enable supports in `process.json`.
- Use 0.2–0.3 mm clearance for parts that plug into each other.
