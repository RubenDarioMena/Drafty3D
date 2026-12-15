// A course challenge inside the Forma workspace (?challenge=bench): the blueprint, goals judged
// live on the scene (learn/src/build/goals.js), a hint ladder per goal, and the result saved to
// the course progress, so the home page and the skill map see it.
import { BENCH, judgeBench, partsOf } from '../build/goals.js';
import { lessonProgress, saveLessonProgress } from '../progress.js';

export const CHALLENGES = {
  bench: { ...BENCH, slot: 'bench', judge: judgeBench, legacyKey: 'drafty3d.learn.build.basics/free-bench' },
};

export function setupChallenge(ctx) {
  const { engine, el, toast, hooks } = ctx;
  const challenge = ctx.challenge;
  let progress = lessonProgress(challenge.key);
  const hints = { ...(progress.hints ?? {}) };
  document.title = `${challenge.title} · Forma`;

  // A bench started in the earlier free-build screen carries over once.
  try {
    const legacy = localStorage.getItem(challenge.legacyKey);
    if (legacy && !engine.snapshot().objects.length) engine.loadDesign(legacy);
    if (legacy) localStorage.removeItem(challenge.legacyKey);
  } catch { /* nothing to carry over */ }

  // Desktop: a Goals section at the top of the dock. Phone: a Goals tab with its own sheet.
  let target = ctx.desktopUI?.goals ?? null;
  if (target) target.hidden = false;
  else {
    const tab = el('button', { type: 'button' }, [el('span', { className: 'fx-tab-icon', textContent: '✓' }), 'Goals']);
    tab.dataset.sheet = 'goals';
    tab.setAttribute('aria-pressed', 'false');
    tab.addEventListener('click', () => ctx.setSheet(ctx.ui.sheet === 'goals' ? null : 'goals'));
    document.getElementById('fx-tabs').prepend(tab);
    ctx.SHEETS.goals = { title: 'Goals', render: body => { target = body; render(); } };
  }

  const blueprint = el('ul', { className: 'fx-blueprint' }, challenge.blueprint.map(([part, text]) =>
    el('li', {}, [el('b', { textContent: part }), ` ${text}`])));

  function render() {
    if (!target) return;
    let results;
    try { results = challenge.judge(partsOf(engine)); } catch { return; }
    const done = results.every(goal => goal.done);
    const list = el('ol', { className: 'fx-goal-list' }, results.map(goal => {
      const ladder = challenge.hints[goal.id] ?? [];
      const used = hints[goal.id] ?? 0;
      const row = el('li', { className: `fx-goal${goal.done ? ' is-done' : ''}` }, [
        el('div', { className: 'fx-goal-head' }, [el('span', { className: 'fx-goal-mark', textContent: goal.done ? '✓' : '○' }), el('b', { textContent: goal.label })]),
        el('p', { className: 'fx-goal-detail', textContent: goal.detail }),
      ]);
      row.dataset.goal = goal.id;
      if (!goal.done) {
        for (const text of ladder.slice(0, used)) row.append(el('p', { className: 'fx-goal-hint', textContent: text }));
        if (used < ladder.length) {
          const button = el('button', { type: 'button', className: 'fx-link-button', textContent: used ? 'More help' : 'Hint' });
          button.addEventListener('click', () => {
            hints[goal.id] = used + 1;
            saveLessonProgress(challenge.key, { hints });
            render();
          });
          row.append(button);
        }
      }
      return row;
    }));
    const head = el('div', { className: 'fx-goals-head' }, [
      el('h2', { textContent: challenge.title.replace(/^Free build: /, 'Build ') }),
      el('span', { className: 'fx-goals-count', textContent: `${results.filter(goal => goal.done).length} of ${results.length}` }),
    ]);
    const children = [head];
    if (done) {
      const exportButton = el('button', { type: 'button', className: 'fx-button is-primary', textContent: 'Export for Blender (.glb)' });
      exportButton.addEventListener('click', () => ctx.desktopUI?.exportGlb());
      const back = el('a', { className: 'fx-button', href: './#/', textContent: 'Back to the course' });
      children.push(el('div', { className: 'fx-goals-done' }, [el('p', { textContent: 'Bench built ✓ Keep changing it, or take it to Blender.' }), ctx.desktopUI ? exportButton : null, back]));
    }
    children.push(el('p', { className: 'fx-note', textContent: challenge.intro }), blueprint, list);
    target.replaceChildren(...children);
    target.classList?.toggle('is-complete', done);

    if (done && !progress.completed) {
      progress = { ...progress, completed: true };
      saveLessonProgress(challenge.key, { completed: true, hints });
      const count = Object.values(hints).reduce((sum, value) => sum + value, 0);
      toast(`Bench built ✓ ${count ? `${count} hint${count === 1 ? '' : 's'} used.` : 'No hints used.'}`, 'good');
    }
  }

  hooks.after.push(render);
  hooks.view.push(changes => { if (changes.has('transform') || changes.has('mesh') || changes.has('objects')) render(); });
  render();
}
