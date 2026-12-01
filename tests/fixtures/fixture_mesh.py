"""Mesh snapshots for Blender fixture generators."""

# The UV sphere welds its poles and longitude seam. The resulting edge
# order, edge endpoint direction, and face order vary between Blender runs.
NONDETERMINISTIC_PRIMITIVE_ORDER = {'uv_sphere'}


def sort_edit_faces(bm):
    # Keep loop starts and winding intact. The unwrap solver and packer
    # consume faces in BMesh order, so sort before either reads the mesh.
    bm.verts.index_update()
    for index, face in enumerate(sorted(bm.faces, key=lambda f: tuple(v.index for v in f.verts))):
        face.index = index
    bm.faces.sort()
    bm.faces.index_update()


def edit_snapshot(bm, *, canonical_order=False):
    bm.verts.index_update()
    bm.edges.index_update()
    bm.faces.index_update()
    edges = list(bm.edges)
    faces = list(bm.faces)

    def edge_indices(edge):
        indices = [vert.index for vert in edge.verts]
        return sorted(indices) if canonical_order else indices

    def face_indices(face):
        return [vert.index for vert in face.verts]

    if canonical_order:
        edges.sort(key=edge_indices)
        faces.sort(key=face_indices)

    return {
        "verts": [[round(c, 6) for c in v.co] for v in bm.verts],
        "edges": [edge_indices(edge) for edge in edges],
        "faces": [face_indices(face) for face in faces],
        "select": {
            "verts": [v.index for v in bm.verts if v.select],
            "edges": [i for i, edge in enumerate(edges) if edge.select],
            "faces": [i for i, face in enumerate(faces) if face.select],
        },
    }
