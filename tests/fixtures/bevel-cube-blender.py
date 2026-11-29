import bmesh, bpy, json
out = {"blender": bpy.app.version_string, "cube": "bmesh.ops.create_cube size=2 (verts at +-1)", "offset_type": "OFFSET", "profile": 0.5, "clamp_overlap": True, "cases": []}
for corner in (False, True):
    for offset, segs in ((0.2, (1, 2, 3, 4, 5)), (0.35, (2, 3, 4))):
      for seg in segs:
        bm = bmesh.new(); bmesh.ops.create_cube(bm, size=2); bm.verts.ensure_lookup_table()
        v0 = list(bm.verts[0].co)
        geom = list(bm.verts[0].link_edges) if corner else list(bm.edges)
        bmesh.ops.bevel(bm, geom=geom, offset=offset, offset_type='OFFSET', segments=seg, profile=0.5, affect='EDGES', clamp_overlap=True)
        bm.verts.index_update()
        out["cases"].append({"selection": "edges of corner vertex at %s" % [round(c,4) for c in v0] if corner else "all 12 edges", "segments": seg, "offset": offset,
            "verts": [[round(c, 6) for c in v.co] for v in bm.verts], "faces": [[v.index for v in f.verts] for f in bm.faces]})
        bm.free()
json.dump(out, open(__import__('os').path.join(__import__('os').path.dirname(__file__), 'bevel-cube-blender.json'), "w"), indent=1)
