"""Flatten OrcaSlicer vendor profiles (machine, process, filament) into standalone JSON for the CLI.
Run next to Anycubic.json from the OrcaSlicer repo (resources/profiles/Anycubic.json).
Usage: python3 resolve_profiles.py "<machine>" "<process>" "<filament>"
"""
import json, sys, urllib.request, urllib.parse, os
BASE = "https://raw.githubusercontent.com/OrcaSlicer/OrcaSlicer/v2.5.3/resources/profiles/Anycubic/"
idx = json.load(open("Anycubic.json"))
paths = {e["name"]: e["sub_path"] for k in ("process_list","filament_list","machine_list","machine_model_list") for e in idx[k]}
def get(name):
    sp = paths[name]
    with urllib.request.urlopen(BASE + urllib.parse.quote(sp)) as r: d = json.load(r)
    if d.get("inherits"):
        p = get(d["inherits"]); p.update(d); d = p
    return d
for name, out in [(sys.argv[1],"machine.json"),(sys.argv[2],"process.json"),(sys.argv[3],"filament.json")]:
    d = get(name); d.pop("inherits", None); d["from"] = "User"; d["is_custom_defined"] = "0"
    if d.get("type") == "machine":
        d["retraction_distances_when_cut"] = ["18"]   # CLI rejects 0 (range 10-18)
    if d.get("type") == "process":
        d["curr_bed_type"] = "Textured PEI Plate"      # default "Cool Plate" -> bed 35 C
    json.dump(d, open(out,"w"), indent=1); print(out, d.get("type"), d.get("name"), len(d))
