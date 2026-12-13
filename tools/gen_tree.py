#!/usr/bin/env python3
"""Generate tree-<ver>.js and tree-<ver>-layout.js from Path of Building PoE2 tree data.

Usage:
  1. Get tree.json from Path of Building Community PoE2:
     https://github.com/PathOfBuildingCommunity/PathOfBuilding-PoE2/tree/dev/src/TreeData/<ver_with_underscore>/tree.json
     or GGG's export: https://github.com/grindinggear/poe2-skilltree-export (data.json).
  2. python3 gen_tree.py path/to/tree.json 0.5 ["source note for the file header"]
  3. Copy the two generated .js files into the extension folder and add them to
     manifest.json (tree-<ver>.js) and compare.html (both files).
"""
import json
import math
import re
import sys


def clean(s):
    # GGG's export marks up terms as [Tag] or [Tag|Shown text].
    s = re.sub(r"\[(?:[^\]|]*\|)?([^\]]*)\]", r"\1", s)
    return re.sub(r"\s+", " ", s).strip()


def asc_of(v):
    return v.get("ascendancyName") or v.get("ascendancyId")


def main(path, ver, source=None):
    t = json.load(open(path, encoding="utf-8"))
    tag = ver.replace(".", "_")
    source = source or "Path of Building Community PoE2 (src/TreeData/%s/tree.json)" % tag

    # Names, types and stats: id -> [name, type, stats]
    # Types: K keystone, N notable, A ascendancy notable, a ascendancy small,
    #        J jewel socket, T attribute, S small
    names = {}
    for k, v in t["nodes"].items():
        if not v.get("name") or v.get("isOnlyImage") or v.get("isMastery"):
            continue
        if v.get("isKeystone"):
            ty = "K"
        elif asc_of(v):
            ty = "A" if v.get("isNotable") else "a"
        elif v.get("isNotable"):
            ty = "N"
        elif v.get("isJewelSocket"):
            ty = "J"
        elif v.get("isAttribute") or v.get("isGenericAttribute"):
            ty = "T"
        else:
            ty = "S"
        names[k] = [clean(v["name"]), ty, [clean(s) for s in v.get("stats", [])]]

    with open("tree-%s.js" % tag, "w", encoding="utf-8") as f:
        f.write("// Passive tree node names and stats, PoE2 tree %s.\n" % ver)
        f.write("// Source: %s.\n" % source)
        f.write("// Format: id -> [name, type, stats]. Types: K keystone, N notable, A ascendancy notable,\n")
        f.write("// a ascendancy small, J jewel socket, T attribute, S small.\n")
        f.write("var PoeTree = PoeTree || {};\nPoeTree[%s] = " % json.dumps(ver))
        f.write(json.dumps(names, separators=(",", ":"), ensure_ascii=False) + ";\n")

    # Layout: node positions (same formula as PoB PassiveTree.lua), edges, ascendancy flags.
    # GGG's export gives x/y per node; PoB's tree.json needs them computed from the orbits.
    groups = t.get("groups")  # PoB: node.group is a 1-based index into this list
    radii = t.get("constants", {}).get("orbitRadii")
    angles = t.get("constants", {}).get("orbitAnglesByOrbit")
    pos = {}
    for k, v in t["nodes"].items():
        if k in names and "x" in v and "y" in v:
            pos[k] = [round(v["x"]), round(v["y"])]
            continue
        g = v.get("group")
        if g is None or k not in names:
            continue
        grp = groups[g - 1]
        o, oi = v.get("orbit", 0), v.get("orbitIndex", 0)
        a = angles[o][oi]
        pos[k] = [round(grp["x"] + math.sin(a) * radii[o]), round(grp["y"] - math.cos(a) * radii[o])]

    edges = set()
    for k, v in t["nodes"].items():
        if k not in pos:
            continue
        # PoB lists connections as {id}; GGG's export lists every edge in "out".
        for c in v.get("out") or [c["id"] for c in v.get("connections", [])]:
            j = str(c)
            if j in pos and j != k:
                edges.add(tuple(sorted((int(k), int(j)))))
    asc = {k: asc_of(v) for k, v in t["nodes"].items() if k in pos and asc_of(v)}

    with open("tree-%s-layout.js" % tag, "w", encoding="utf-8") as f:
        f.write("// Passive tree layout (node positions and connections), PoE2 tree %s.\n" % ver)
        f.write("// Source: %s.\n" % source)
        f.write("var PoeTreeLayout = PoeTreeLayout || {};\nPoeTreeLayout[%s] = " % json.dumps(ver))
        f.write(json.dumps({"pos": pos, "edges": sorted(edges), "asc": asc}, separators=(",", ":")) + ";\n")

    print("nodes %d, positioned %d, edges %d" % (len(names), len(pos), len(edges)))


if __name__ == "__main__":
    if len(sys.argv) not in (3, 4):
        sys.exit(__doc__)
    main(*sys.argv[1:])
