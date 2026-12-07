// Flashcards: the question on the front, Blender's answer (menu path, keys, context) on the back.
// Tap or Show turns the card; once the answer shows, "Got it" or "Not yet" grades it and moves on.
// Prev and Next browse without grading. The end shows the score and a cheat sheet of every card.
import { passed } from './course.js';

const el = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

function keycaps(keys) {
  const row = el('span', 'keys');
  keys.forEach((key, index) => {
    if (index) row.append(el('span', 'plus', '+'));
    row.append(el('kbd', '', key));
  });
  return row;
}

/** The answer as Blender shows it: a menu path, a label, keys and where they work, or a short idea. */
export function answerNode(answer, { compact = false } = {}) {
  const node = el('div', 'answer');
  if (answer.text) node.append(el('p', 'answer-text', answer.text));
  if (answer.path) {
    const path = el('p', 'answer-path');
    answer.path.forEach((label, index) => {
      if (index) path.append(el('span', 'sep', '▸'));
      path.append(el('span', 'crumb', label));
    });
    node.append(path);
  }
  if (answer.label) node.append(el('p', 'answer-label', answer.label));
  if (answer.keys) {
    const keys = el('p', 'answer-keys');
    if ((answer.path || answer.label) && !compact) keys.append(el('span', 'or', 'Shortcut'));
    keys.append(keycaps(answer.keys));
    node.append(keys);
    if (answer.context && !compact) node.append(el('p', 'answer-context', answer.context));
  }
  return node;
}

export class Quiz {
  /**
   * @param root  the <main> that holds the quiz
   * @param deck  { title, eyebrow, cards, back, onFinish(score, total) → { title, text, actions: [{ label, href, primary }] } }
   */
  constructor(root, deck) {
    this.root = root;
    this.deck = deck;
    this.cards = deck.cards;
    this.index = 0;
    this.flipped = false;
    this.grades = new Array(this.cards.length).fill(null);
    this.onKey = event => this.key(event);
  }

  start() {
    document.addEventListener('keydown', this.onKey);
    this.render();
  }

  stop() {
    document.removeEventListener('keydown', this.onKey);
  }

  key(event) {
    if (event.target.closest?.('input, textarea')) return;
    if (this.finished) return;
    if (event.key === ' ' || event.key === 'Enter') {
      if (event.target.closest?.('a, button:not(.flashcard)')) return;
      event.preventDefault();
      this.flip();
    } else if (event.key === 'ArrowRight') this.go(1);
    else if (event.key === 'ArrowLeft') this.go(-1);
    else if (this.flipped && event.key === '1') this.grade(false);
    else if (this.flipped && event.key === '2') this.grade(true);
  }

  render() {
    this.finished = false;
    const header = el('header', 'quiz-head');
    const back = el('a', 'quiz-back', '←');
    back.href = this.deck.back;
    back.setAttribute('aria-label', 'Back to the course');
    const titles = el('div', 'quiz-titles');
    titles.append(el('p', 'eyebrow', this.deck.eyebrow), el('h1', '', this.deck.title));
    header.append(back, titles);

    const dots = el('ol', 'quiz-dots');
    dots.setAttribute('aria-hidden', 'true');
    this.grades.forEach((grade, index) => {
      const dot = el('li');
      dot.classList.toggle('current', index === this.index);
      if (grade !== null) dot.classList.add(grade ? 'got' : 'missed');
      dots.append(dot);
    });

    const card = this.cards[this.index];
    const count = el('p', 'quiz-count', `${this.index + 1} / ${this.cards.length}`);
    const flashcard = el('button', `flashcard${this.flipped ? ' flipped' : ''}`);
    flashcard.type = 'button';
    flashcard.setAttribute('aria-label', this.flipped ? 'Show the question' : 'Show the answer');
    const inner = el('span', 'flashcard-inner');
    const front = el('span', 'face front');
    front.append(el('span', 'face-tag', 'Question'), el('span', 'question', card.q), el('span', 'tap', 'Tap to show the answer'));
    const backFace = el('span', 'face back');
    backFace.append(el('span', 'face-tag', 'Answer'), answerNode(card.answer));
    if (card.note) backFace.append(el('span', 'note', card.note));
    backFace.append(el('span', 'from', `From “${card.lessonTitle}”`));
    front.setAttribute('aria-hidden', String(this.flipped));
    backFace.setAttribute('aria-hidden', String(!this.flipped));
    inner.append(front, backFace);
    flashcard.append(inner);
    flashcard.addEventListener('click', () => this.flip());

    const nav = el('div', 'quiz-nav');
    const prev = el('button', 'soft', '← Prev');
    prev.type = 'button';
    prev.disabled = this.index === 0;
    prev.addEventListener('click', () => this.go(-1));
    const flip = el('button', 'primary flip', this.flipped ? 'Hide' : 'Show');
    flip.type = 'button';
    flip.addEventListener('click', () => this.flip());
    const next = el('button', 'soft', 'Next →');
    next.type = 'button';
    next.disabled = this.index === this.cards.length - 1;
    next.addEventListener('click', () => this.go(1));
    nav.append(prev, flip, next);

    const grade = el('div', 'quiz-grade');
    // Kept in the layout while the question shows, so the buttons never jump when the card turns.
    grade.classList.toggle('waiting', !this.flipped);
    grade.inert = !this.flipped;
    grade.append(el('p', '', 'Did you know it?'));
    const missed = el('button', 'grade-missed', '✗ Not yet');
    missed.type = 'button';
    missed.addEventListener('click', () => this.grade(false));
    const got = el('button', 'grade-got', '✓ Got it');
    got.type = 'button';
    got.addEventListener('click', () => this.grade(true));
    grade.append(missed, got);

    const status = el('p', 'quiz-status');
    status.setAttribute('role', 'status');
    status.textContent = this.flipped ? 'Answer shown' : '';

    this.root.replaceChildren(header, dots, count, flashcard, nav, grade, status);
    this.flashcard = flashcard;
  }

  flip() {
    this.flipped = !this.flipped;
    this.flashcard.classList.toggle('flipped', this.flipped);
    // Re-render after the turn so the grade buttons and labels follow; the class change animates first.
    clearTimeout(this.renderTimer);
    this.renderTimer = setTimeout(() => {
      this.render();
      this.root.querySelector(this.flipped ? '.grade-got' : '.flashcard')?.focus({ preventScroll: true });
    }, matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 260);
  }

  go(delta) {
    const index = this.index + delta;
    if (index < 0 || index >= this.cards.length) return;
    clearTimeout(this.renderTimer);
    this.index = index;
    this.flipped = false;
    this.render();
  }

  grade(knew) {
    clearTimeout(this.renderTimer);
    this.grades[this.index] = knew;
    const next = this.grades.findIndex((grade, index) => grade === null && index > this.index);
    const first = this.grades.indexOf(null);
    const target = next >= 0 ? next : first;
    if (target < 0) {
      this.finish();
      return;
    }
    this.index = target;
    this.flipped = false;
    this.render();
  }

  finish() {
    this.finished = true;
    const score = this.grades.filter(Boolean).length;
    const total = this.cards.length;
    const outcome = this.deck.onFinish(score, total);
    const result = el('section', `quiz-result ${passed(score, total) ? 'pass' : 'retry'}`);
    const ring = el('div', 'score');
    ring.style.setProperty('--score', String(score / total));
    ring.append(el('strong', '', String(score)), el('span', '', `of ${total}`));
    result.append(ring, el('h2', '', outcome.title), el('p', '', outcome.text));
    const actions = el('div', 'result-actions');
    const missed = this.cards.filter((_, index) => !this.grades[index]);
    if (missed.length) {
      const again = el('button', 'secondary', `Review the ${missed.length} I missed`);
      again.type = 'button';
      again.addEventListener('click', () => {
        const retry = new Quiz(this.root, { ...this.deck, cards: missed, title: `${this.deck.title}: review`, onFinish: this.deck.onReview ?? (() => ({
          title: 'Reviewed', text: 'The cards you missed, once more.', actions: outcome.actions,
        })) });
        this.stop();
        this.root.quiz = retry;
        retry.start();
      });
      actions.append(again);
    }
    for (const action of outcome.actions) {
      const button = el('a', action.primary ? 'primary' : 'soft', action.label);
      button.href = action.href;
      actions.append(button);
    }
    result.append(actions);

    const sheet = el('section', 'cheat-sheet');
    sheet.append(el('h3', '', 'Cheat sheet'));
    const table = el('table');
    const head = el('tr');
    head.append(el('th', '', 'Question'), el('th', '', 'Answer'));
    table.append(head);
    this.cards.forEach((card, index) => {
      const row = el('tr');
      row.classList.toggle('missed', !this.grades[index]);
      const answer = el('td');
      answer.append(answerNode(card.answer, { compact: true }));
      row.append(el('td', '', card.q), answer);
      table.append(row);
    });
    sheet.append(table);
    this.root.replaceChildren(result, sheet);
    this.root.scrollTop = 0;
  }
}
