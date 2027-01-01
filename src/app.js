import './style.css';
import { createGlobe } from './globe.js';
import countries from './data/countries.json';
import quiz from './data/quiz.json';

const $ = id => document.getElementById(id);
const app = document.querySelector('.app');
const buttons = [...document.querySelectorAll('.modes button')];
const voice = $('voice');
const next = $('next');
const badge = $('badge');
const badgeFallback = badge.firstElementChild;
const audioStatus = $('audio-status');
const globe = createGlobe($('globe'), touchCountry);

let mode = 'explore';
let currentClip = 'explore';
let playback = 0;
let audioTouched = false;
let target, questionClip, remaining = [];
let misses = 0, solved = false;

function play(key) {
  currentClip = key;
  audioTouched = true;
  const request = ++playback;
  audioStatus.hidden = true;
  voice.pause();
  // Reuse the element and start here (no await/fetch before play) so Safari
  // can authorize the very first tap, including replay after an interruption.
  const version = __AUDIO_VERSIONS__[key];
  voice.src = `${import.meta.env.BASE_URL}audio/${key}.mp3${version ? `?v=${version}` : ''}`;
  const onFailure = () => {
    if (request === playback) audioStatus.hidden = false;
  };
  voice.play().catch(onFailure);
}

function showCard({ tag, title, detail, country, flagQuestion }) {
  $('tag').textContent = tag;
  $('title').textContent = title;
  $('detail').textContent = detail;
  if (country?.flag) {
    badge.textContent = String.fromCodePoint(...Array.from(country.flag, c => 0x1f1e6 + c.charCodeAt(0) - 65));
    badge.setAttribute('aria-label', flagQuestion ? 'もんだいの こっき' : `${country.name}の こっき`);
  } else {
    badge.replaceChildren(badgeFallback);
    badge.setAttribute('aria-label', country ? 'こっき なし' : 'ちきゅう');
  }
}

function showFeedback(state = '', message = '') {
  $('feedback').parentElement.dataset.state = state;
  $('feedback').textContent = message;
  $('tries').textContent = misses && !solved ? '●'.repeat(misses) + '○'.repeat(3 - misses) : '';
}

function resetFeedback() {
  misses = 0;
  solved = false;
  next.hidden = true;
  showFeedback();
  globe.highlight(null);
}

function showCountry(id) {
  const country = countries[id];
  showCard({ tag: 'みつけた くに', title: country.name, country,
    detail: country.capital ? `${country.cityLabel}：${country.capital}` : 'しゅとの じょうほうは ないよ。' });
}

function drawQuestion(first) {
  resetFeedback();
  if (first) {
    // Start both games with the familiar home view, then shuffle a small pool.
    target = 'JPN';
    remaining = Object.keys(quiz).filter(id => id !== target);
    globe.focus(target);
  } else {
    if (!remaining.length) {
      // Defer the previous answer until at least one different question is asked.
      remaining = Object.keys(quiz).filter(id => id !== target);
      const index = Math.floor(Math.random() * remaining.length);
      const previous = target;
      [target] = remaining.splice(index, 1);
      remaining.push(previous);
    } else {
      [target] = remaining.splice(Math.floor(Math.random() * remaining.length), 1);
    }
  }
  const country = countries[target];
  if (mode === 'flags') {
    showCard({ tag: 'この こっきを みてね', title: 'どこの こっき？', detail: 'ちきゅうぎで くにを さわってね。',
      country, flagQuestion: true });
    questionClip = 'flag-question';
    play(first ? 'flags' : questionClip);
  } else {
    showCard({ tag: 'くにを さがそう', title: `${country.name}は どこ？`, detail: 'ちきゅうぎで くにを さわってね。' });
    questionClip = `find-${target}`;
    play(questionClip);
  }
}

function touchCountry(id) {
  if (!id) {
    if (!audioTouched) play(currentClip);
    return;
  }
  if (mode === 'explore') {
    globe.highlight(id, 'explore');
    showCountry(id);
    play(`country-${id}`);
    return;
  }
  if (solved) return;
  if (id === target) {
    solved = true;
    globe.highlight(id, 'correct');
    showCountry(id);
    showFeedback('correct', 'せいかい！ すごいね！');
    next.hidden = false;
    play('correct');
  } else if (misses < 2) {
    misses++;
    globe.highlight(id, 'wrong');
    showFeedback('wrong', 'ちがうよ、もういちど。');
    play('wrong');
  } else {
    misses = 3;
    globe.focus(target);
    globe.highlight(target, 'hint');
    showFeedback('hint', 'ひかっている ところを さわってね。');
    play('hint');
  }
}

function replay() {
  play(mode !== 'explore' && !solved ? questionClip : currentClip);
}

for (const button of buttons) {
  button.addEventListener('click', () => {
    const choice = button.dataset.mode;
    if (mode === choice) {
      replay();
      return;
    }
    mode = choice;
    app.dataset.mode = mode;
    buttons.forEach(b => b.setAttribute('aria-pressed', String(b === button)));
    $('card-label').textContent = button.querySelector('span').textContent;
    if (mode === 'explore') {
      resetFeedback();
      showCard({ tag: 'さあ、しゅっぱつ', title: 'どこに いこう？', detail: 'きになる くにを さわってね。' });
      play('explore');
    } else {
      drawQuestion(true);
    }
  });
}
$('replay').addEventListener('click', replay);
next.addEventListener('click', () => drawQuestion(false));

// Prevent Safari's native page pinch without interfering with Pointer Events.
for (const name of ['gesturestart', 'gesturechange']) {
  document.addEventListener(name, event => event.preventDefault(), { passive: false });
}
