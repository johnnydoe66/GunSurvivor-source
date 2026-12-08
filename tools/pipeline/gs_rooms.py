r"""data\rooms.json: serve.py's /recomp/rooms (room_graph, copied verbatim) computed once at import, which the app's
server hands to the page (fps.js level select and gvmworker.js warpRoom).

  python -E -s gs_rooms.py <data folder>
"""
import glob
import json
import os
import sys


def room_graph():
    """Every room the viewer has (models/*.events.json): stage, room, model and its door transitions."""
    out = {}
    for f in glob.glob(os.path.join("models", "*.events.json")):
        try:
            j = json.load(open(f, encoding="utf-8"))
            if j.get("demo_disc"):   # another disc's model of a room (ROOM_7_DEMO_199, beta 7/4): never the room's model
                continue
            for r in j.get("rooms", []):
                k = "%d/%d" % (r.get("stage"), r.get("room"))
                if k in out:
                    continue
                # each door: [index, dest stage, dest room, then the raw 0x18-byte record fields the game's transition
                # reads (stagprog.py transitions): door id +0, trigger +2 (negative = variant << 8 | id), door
                # animation +4, destination +6 (negative = (stage + 1) << 8 | room), +0x0C] - the page's room warp
                # replays one of these to enter a room the game's own way (gvmworker.js warpRoom)
                st = r.get("stage")
                def raw(t):
                    trig = -((t["variant"] << 8) | t["trigger"]) if t.get("variant") else t["trigger"]
                    dest = t["dest_room"] if t["dest_stage"] == st else -(((t["dest_stage"] + 1) << 8) | t["dest_room"])
                    return [t["door"], trig, t["anim"], dest, t.get("per_frame", 0)]
                out[k] = {"model": os.path.basename(f)[:-len(".events.json")],
                          "doors": [[t["index"], t["dest_stage"], t["dest_room"]] + raw(t) for t in r.get("transitions", [])]}
        except (ValueError, OSError, KeyError, TypeError):
            pass
    return out


if __name__ == "__main__":
    os.chdir(sys.argv[1])
    g = room_graph()
    with open("rooms.json.tmp", "w", encoding="utf-8") as f:
        json.dump(g, f)
    os.replace("rooms.json.tmp", "rooms.json")
    print("rooms", len(g))
