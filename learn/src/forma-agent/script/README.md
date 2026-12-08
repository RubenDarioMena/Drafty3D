# Forma Script reader

`parseScript(text)` returns `{ statements }`. Each statement has the `line` of its first token. The tree can be serialized to JSON and evaluated after a round trip.

| Syntax | Statement fields in addition to `line` |
| --- | --- |
| `a = box ...` | `{ target, create: { verb, args }, steps }` |
| `a \| step ...` | `{ target, create: null, steps }` |
| `units mm` | `{ type: 'units', unit }` |
| `let x = expr` | `{ type: 'let', name, value }` |
| `join a b`, `delete a`, `open a` | `{ type: 'join' \| 'delete' \| 'open', names }` in source order |
| `b = copy a ...` | `{ type: 'copy', target, source, args }` |
| `material steel ...` | `{ type: 'material', name, args }` |
| `expect a ...` | `{ type: 'expect', target, checks }` |
| `query clearance a b` | `{ type: 'query', query: 'clearance', target, other }` |
| `query section a z=v` | `{ type: 'query', query: 'section', target, args: { z } }` |
| `query measure a` | `{ type: 'query', query: 'measure', target }` |

Each step is `{ verb, args }`. Named arguments are direct properties of `args`. If present, `$positional` is an array in argument order. It includes the points expression for `profile` and the literal command ID for `cmd` as the first entry. A repeated named argument keeps its last value. `select` has `{ domain, selector, operation }` as its arguments. `selector` preserves interior whitespace and line breaks after comment removal. `operation` is `set`, `add`, or `sub`.

An `expect` check has a `type` named by its keyword. `g`, `shells`, `size`, `vol`, and `faces` include a `value` expression. With `tol=`, `size` and `vol` also include `tolerance` and the boolean `relative`. A relative tolerance uses the written percentage (`2` for `2%`). `clear` includes `other` and a minimum distance `value`. `touches` includes `other`.

Numeric literals are JSON numbers. Names, unary minus, infix operations, and calls use `name`, `negate`, `binary`, and `call` nodes with their source coordinates. `tuple` and `list` nodes contain `items`. A `comprehension` contains its `value` expression and `clauses` in source order. Each clause has a loop variable `name`, `range` arguments in `args`, and source coordinates. A diagnostic reports the logical `line` and the offending token's physical `col`. Its `physicalLine` gives the token's actual line.

To bind variables, visit `let` statements in order and pass each to `evaluateExpression(statement, env)` with the same mutable object. Use that object with `evaluateExpression(node, env)` or `resolveArgs(step, env)` for subsequent expressions. Both tuples and lists evaluate to arrays. The built-in bindings are `pi`, `true`, and `false`. Bare names are looked up in the environment, so a caller supplies object and enum bindings where their meaning depends on a verb or a command descriptor. Signed `symmetrize` directions are literals. Arithmetic and math functions operate on numbers. Angles are degrees: `sin`, `cos`, and `tan` take degrees and `atan2` returns degrees.

## Compiling and running

`compileStatement(statement, env, ctx)` accepts one parsed statement, its evaluated
`let` bindings, and a context with `describeCommand(id)`, `describeModifier(type)`,
and the script `unit` (defaults to `m`). Advance the unit after each `units`
statement. Calls are returned as `{ id, params }`. Values go through the engine's
parameter descriptors. Lengths are in meters and rotations are in radians after
compilation. Unitless values, including `SIMPLE_DEFORM.angle`, retain their values.
An empty `modifier` string addresses the active modifier, which is set by each
`object.modifier_add`.

The compiler also emits operations that require the current scene or edit cage.

| Operation | Execution |
| --- | --- |
| `{ op: 'activate', name }` | Selects the named object with `object.select_set`. |
| `{ op: 'select_objects', names }` | Selects the group for join or delete, using the first name as the active object. |
| `{ op: 'rename', name }` | Renames the active object through the engine's name allocator. |
| `{ op: 'z0', value }` | Reads the evaluated world-space minimum Z and translates the object to put its base at `value` in meters. |
| `{ op: 'pattern', points }` | Starts with the object at the first point, duplicates it at the remaining points in meters, then joins the copies into one mesh. |
| `{ op: 'select', domain, selector, operation }` | Evaluates the selector against the current edit cage in world space and script units, then calls `forma.select` with the indices. |
| `{ op: 'loopcut_edge', point, cuts }` | Finds the nearest visible edge to the world-space point in meters and passes its index and cut count to `mesh.loopcut_slide`. |
| `{ op: 'tag', name }` | Invokes the F2b face-tag helper on the active edit selection when available. |
| `{ op: 'cutter', target, names }` | Resolves the boolean operand. For multiple names it duplicates and joins them into the next available `_cut_<target>_<n>` mesh, then sets the active Boolean's `object` property. |
| `{ op: 'hide_cutters' }` | Hides the cutters and the auxiliary from the preceding Boolean step, then reactivates the target. |
| `{ op: 'apply_modifiers' }` | Applies the active object's modifiers from the top of the stack down. |
| `{ op: 'material', params }` | Declares material data with `material.new` on a temporary mesh and deletes the temporary mesh. |
| `{ op: 'use_material', name }` | Resolves a declared material by name. Slot binding is pending an engine command that can set the material in the slot. |
| `{ op: 'open', names }` | Records explicit open-object declarations for downstream validation. |

`runScript(engine, text, { onCall } = {})` parses the script and executes each
statement in order. It returns `{ objects, calls, statements }`. Objects are
snapshot entries with an additional boolean `open` marker. `calls` contains the
exact `{ id, params }` pairs sent to the engine, including selector indices.
The optional `onCall(call)` callback receives each successful call in that same
order. The executor returns to Object Mode after each statement and hides
underscore-prefixed auxiliaries after the final statement. `expect` and `query`
are returned in the tree for F3c. Earlier commands remain in the engine's history
if a later command fails. Runtime errors retain the original cause, the logical
line and the failing step.

The compiler follows the rotation descriptor and emits `LOCAL` for object resize.
The current object-mode handlers interpret the rotation value as degrees and
ignore the resize orientation. The acceptance tests track these engine gaps.
