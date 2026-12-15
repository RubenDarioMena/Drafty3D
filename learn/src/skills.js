// Level 1's skill map: what a learner can do, judged from the progress saved on this device.
// Pure: tested in tests/learn-build.test.mjs; drawn on the home page by main.js.

const lesson = name => `basics/${name}`;

/** Each skill: the lesson to watch, the practice that proves it, and other places that also count. */
export const SKILLS = [
  { id: 'view', label: 'Look around the scene', watch: lesson('look-around'), practice: lesson('tower-tour') },
  { id: 'add', label: 'Add objects', watch: lesson('add-objects'), practice: lesson('add-shapes') },
  { id: 'transform', label: 'Move, rotate and scale', watch: lesson('move-rotate-scale'), practice: lesson('arrange-blocks') },
  { id: 'organize', label: 'Duplicate, rename and hide', watch: lesson('fence'), practice: lesson('pillars') },
  { id: 'modes', label: 'Switch modes', watch: lesson('modes'), practice: lesson('modes-tower') },
  { id: 'project', label: 'Build from a blueprint', watch: lesson('project-table'), practice: lesson('project-desk'), build: 'basics/free-bench' },
  { id: 'recall', label: 'Find menus and keys from memory', drill: 'basics/drill' },
];

export const STATES = { none: 'Not yet', seen: 'Seen', helped: 'With help', solid: 'On your own' };

/** A practice counts as on your own when at least 80 % of its steps needed no hint. */
function practiceState(progress) {
  if (!progress?.completed) return null;
  const levels = progress.levels ?? [];
  if (!levels.length) return progress.helps ? 'helped' : 'solid';
  const alone = levels.filter(level => !level).length;
  return alone / levels.length >= 0.8 ? 'solid' : 'helped';
}

const href = key => key === 'basics/drill' ? '#/drill/basics' : key === 'basics/free-bench' ? 'forma.html?challenge=bench' : `#/lesson/${key}`;

/** One row per skill: { id, label, state, text, next: { href, label } | null }. progressOf(key) reads saved progress. */
export function skillMap(progressOf) {
  return SKILLS.map(skill => {
    let state = 'none';
    let next = null;
    if (skill.drill) {
      const best = progressOf(skill.drill).best;
      state = best == null ? 'none' : best >= 6 ? 'solid' : 'helped';
      if (state !== 'solid') next = { href: href(skill.drill), label: best == null ? 'Try the drill' : 'Drill again' };
    } else {
      const practice = practiceState(progressOf(skill.practice));
      const built = skill.build && progressOf(skill.build).completed;
      if (practice === 'solid' || (practice && built)) state = 'solid';
      else if (practice || built) state = 'helped';
      else if (progressOf(skill.watch).completed) state = 'seen';
      if (state === 'none') next = { href: href(skill.watch), label: 'Watch' };
      else if (state === 'seen') next = { href: href(skill.practice), label: 'Practice' };
      else if (state === 'helped') next = skill.build && !built ? { href: href(skill.build), label: 'Free build' } : { href: href(skill.practice), label: 'Practice again' };
      else if (skill.build && !built) next = { href: href(skill.build), label: 'Free build' };
    }
    return { id: skill.id, label: skill.label, state, text: STATES[state], next };
  });
}
