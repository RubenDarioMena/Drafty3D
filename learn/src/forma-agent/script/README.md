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
