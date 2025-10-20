const sizeSel = document.getElementById('sizeSel');
const newBtn = document.getElementById('newBtn');
const board = document.getElementById('board');
const kb = document.getElementById('keyboard');
const toast = document.getElementById('toast');
const customBtn = document.getElementById('customBtn');
const customDlg = document.getElementById('customDlg');
const customWordInp = document.getElementById('customWord');
const customApply = document.getElementById('customApply');
const customCancel = document.getElementById('customCancel');

let N = parseInt(sizeSel.value, 10);
let target = '';
let row = 0;
let col = 0;
let rows = 6;
let locked = false;
let wordList = [];

function showToast(msg, ms = 3000) {
  toast.textContent = msg;
  toast.classList.add('show');
  clearTimeout(showToast._t);
  showToast._t = setTimeout(() => toast.classList.remove('show'), ms);
}
function tileAt(r, c) { return document.querySelector(`.tile[data-r="${r}"][data-c="${c}"]`); }

function makeBoard() {
  board.innerHTML = '';
  board.style.gridTemplateRows = `repeat(${rows}, 1fr)`;
  for (let r = 0; r < rows; r++) {
    const rowEl = document.createElement('div');
    rowEl.className = 'row';
    rowEl.style.gridTemplateColumns = `repeat(${N}, 1fr)`;
    for (let c = 0; c < N; c++) {
      const t = document.createElement('div');
      t.className = 'tile';
      t.dataset.r = r; t.dataset.c = c;
      rowEl.appendChild(t);
    }
    board.appendChild(rowEl);
  }
}

function kbRow(chars) {
  const row = document.createElement('div'); row.className = 'kbrow';
  chars.forEach((ch) => {
    const b = document.createElement('button');
    b.className = 'key'; b.textContent = ch;
    b.addEventListener('click', () => press(ch));
    row.appendChild(b);
  });
  return row;
}
function makeKeyboard() {
  kb.innerHTML = '';
  kb.appendChild(kbRow('q w e r t y u i o p'.split(' ')));
  kb.appendChild(kbRow('a s d f g h j k l'.split(' ')));
  const last = document.createElement('div'); last.className = 'kbrow';
  const enter = document.createElement('button');
  enter.className = 'key wide'; enter.textContent = 'enter';
  enter.addEventListener('click', () => press('enter')); last.appendChild(enter);
  'z x c v b n m'.split(' ').forEach((ch) => {
    const b = document.createElement('button');
    b.className = 'key'; b.textContent = ch;
    b.addEventListener('click', () => press(ch));
    last.appendChild(b);
  });
  const back = document.createElement('button');
  back.className = 'key wide'; back.textContent = '⌫';
  back.addEventListener('click', () => press('backspace'));
  last.appendChild(back);
  kb.appendChild(last);
}

function setKeyState(letter, cls) {
  [...document.querySelectorAll('.key')].forEach((b) => {
    if (b.textContent.toLowerCase() === letter) {
      b.classList.remove('good', 'place', 'bad');
      if (cls) b.classList.add(cls);
    }
  });
}

// Server now does a FAST check: isReal=true immediately if in offline set.
async function validateWord(word) {
  try {
    const r = await fetch(`/api/validate?word=${encodeURIComponent(word)}`, { cache: 'no-store' });
    const info = await r.json();
    if (!info.isReal) { showToast('Not a real word'); return false; }
    if (!info.inWordList) { showToast('Not in word list!'); return false; }
    return true;
  } catch {
    // If the server is unreachable, allow play to continue.
    return true;
  }
}

function revealRow(guess) {
  const tgt = target;
  const g = guess.split(''); const t = tgt.split('');
  const res = new Array(N).fill('bad'); const used = new Array(N).fill(false);

  for (let i = 0; i < N; i++) if (g[i] === t[i]) { res[i] = 'good'; used[i] = true; }
  for (let i = 0; i < N; i++) if (res[i] !== 'good') {
    const j = t.findIndex((ch, idx) => ch === g[i] && !used[idx]);
    if (j !== -1) { res[i] = 'place'; used[j] = true; }
  }

  for (let i = 0; i < N; i++) {
    const til = tileAt(row, i);
    til.classList.add('reveal', res[i]);
    setKeyState(g[i], res[i]);
  }

  if (guess === tgt) { locked = true; showToast('You got it! 🎉', 1800); }
  else if (row === rows - 1) { locked = true; showToast(`Answer: ${tgt.toUpperCase()}`, 2200); }
  else { row++; col = 0; }
}

async function submitRow() {
  if (locked || col < N) return;
  const guess = Array.from({ length: N }, (_, i) => tileAt(row, i).textContent.toLowerCase()).join('');
  // No artificial delay—server returns immediately when possible.
  if (!(await validateWord(guess))) return;
  revealRow(guess);
}

function press(key) {
  if (locked) return;
  if (key === 'enter') return submitRow();
  if (key === 'backspace' || key === '⌫') {
    if (col > 0) { col--; tileAt(row, col).textContent = ''; }
    return;
  }
  if (!/^[a-z]$/i.test(key)) return;
  if (col < N) { tileAt(row, col).textContent = key.toUpperCase(); col++; }
}

async function newGame(customWord = '') {
  locked = false; row = 0; col = 0; N = parseInt(sizeSel.value, 10);
  makeBoard(); makeKeyboard();
  try {
    const r = await fetch(`/api/words?len=${N}&count=500`, { cache: 'no-store' });
    const { words } = await r.json();
    wordList = words || [];
  } catch { wordList = []; }
  target = (customWord || wordList[(Math.random() * Math.max(1, wordList.length)) | 0] || 'stare').toLowerCase();
  window.focus();
}

window.addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  if (k === 'enter') press('enter');
  else if (k === 'backspace') press('backspace');
  else if (/^[a-z]$/.test(k)) press(k);
});

document.getElementById('newBtn').addEventListener('click', () => newGame());
sizeSel.addEventListener('change', () => newGame());

document.getElementById('customBtn').addEventListener('click', () => {
  customWordInp.value = ''; customWordInp.maxLength = parseInt(sizeSel.value, 10);
  customDlg.showModal(); setTimeout(() => customWordInp.focus(), 50);
});
customCancel.addEventListener('click', () => customDlg.close());
customApply.addEventListener('click', async () => {
  const need = parseInt(sizeSel.value, 10);
  const w = (customWordInp.value || '').trim().toLowerCase();
  if (!/^[a-z]+$/.test(w) || w.length !== need) { showToast(`Word must be ${need} letters`); return; }
  const ok = await validateWord(w); if (!ok) return;
  customDlg.close(); newGame(w);
});

newGame();
