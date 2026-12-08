// Forma Script v0 reference shown by forma-agent spec.
export const spec = `Forma Script (Blender 5.3 semantics, Z up). One statement per line, # comments.
units mm|cm|m (default m). Angles in degrees. let r = 3. Math: + - * / sin cos tan atan2 sqrt abs min max floor pi.
Lists: [(10*i, 0, 0) for i in range(4)]; nested for allowed.
Create: name = box size=(x,y,z) | cylinder r= h= segments=32 | cone r1= r2= h= | sphere r= | ico r= | torus R= r= | plane size= | circle r= | grid | profile [(x,y),...] plane=xy|xz|yz fill=true
  common: at=(x,y,z) rot=(rx,ry,rz) z0=base_z; at=[(...),(...)] makes one joined object (patterns).
Object steps: name | move (x,y,z) | rotate (rx,ry,rz) | scale (sx,sy,sz) | apply [scale] | smooth | flat | hide | use material
Modifiers (+ = non-destructive): +bevel width= segments= angle= | +subsurf levels= | +mirror x|xy|xyz | +array count= offset=(x,y,z) | +solidify t= | +boolean difference|union|intersect obj... | +twist|+bend|+taper angle= axis= | +screw angle= steps= | +weld | +remesh voxel= | +mod TYPE prop=v | applymods
Edit Mode (needs select first on the same line):
  select faces|edges|verts SEL [add|sub]
  faces: all top bottom front back left right sides normal(x,y,z) max z|min x... z>v x<v area>v sides=n near (x,y,z) tag:n
  edges: vertical horizontal sharp(30) boundary top_rim bottom_rim between(A,B) loop near (x,y,z) ring near (x,y,z)
  combine with and or not ( )
  extrude d | extrude_move (x,y,z) | inset t depth= | bevel w segments= | loopcut cuts= near=(x,y,z) | subdivide cuts= | spin angle=360 steps= axis=z | bridge | fill | merge | dissolve | delete | move/scale/rotate | symmetrize -x | bisect co= no= | solidify t | tag name
Scene: join a b c | b = copy a at=(...) | delete a | material steel color=(r,g,b) metallic= roughness= | open a
Any Forma command: cmd mesh.poke offset=0.1
Checks: expect a solid|open g=n shells=n size=(x,y,z) tol= vol=v faces<=n | expect a clear b >= d | query clearance a b | query section a z=v | query measure a
Closed primitives must stay solid (else rollback). Derive expects from the request; put them after the objects they check.
Booleans: fuse overlapping solids with +boolean union (join does not fuse). Cutters stay hidden; many cutters = one at=[...] object. Make through-cutters longer than the wall.
Reply: OK|ERR|FAIL line n ...; per object: V T WT NM B g shells vol size (WT=ok NM=0 B=0 means watertight).`;
