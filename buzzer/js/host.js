import { createApi, createClock, phaseOf, playerUrl } from './api.js';

const $ = (s) => document.querySelector(s);

let api, clock;
let room = null;
let starting = false;
let judging = false;
let lastRoster = null;
let lastBuzzKey = null;

// 頁面內的提示訊息。不用 alert／confirm 彈出視窗，因為有些瀏覽器（例如 App 內建瀏覽器）會把它們擋掉。
let noticeTimer = 0;
function notice(text) {
  const el = $('#notice');
  clearTimeout(noticeTimer);
  el.textContent = text;
  el.hidden = !text;
  if (text) noticeTimer = setTimeout(() => { el.hidden = true; }, 5000);
}

async function refresh() {
  try { room = await api.getRoom(); render(); } catch { /* 輪詢會再試 */ }
}

async function loadPlayers() {
  try {
    const list = await api.listPlayers();
    // 積分高的在前；同分的人名次相同（例如 1、1、3），同分時先加入的排前面
    list.sort((a, b) => (b.score - a.score) || (a.joinedAt - b.joinedAt));
    const key = list.map((p) => `${p.id}:${p.score}`).join(',');
    if (key === lastRoster) return;
    lastRoster = key;
    $('#count').textContent = String(list.length);
    $('#no-players').hidden = list.length > 0;
    let rank = 0;
    $('#players').replaceChildren(...list.map((p, i) => {
      if (i === 0 || p.score !== list[i - 1].score) rank = i + 1;
      const tr = document.createElement('tr');
      if (rank === 1 && p.score > 0) tr.className = 'top';
      for (const text of [String(rank), p.name, String(p.score)]) {
        const td = document.createElement('td');
        td.textContent = text;
        tr.appendChild(td);
      }
      return tr;
    }));
  } catch { /* 下次再試 */ }
}

// 本輪按鈴順序的第 2～10 名和秒數（秒數 = 按下時間 − 開放時間，都是伺服器時間）
async function loadBuzzes() {
  const r = room;
  if (!r || !r.round || r.opensAt == null || typeof api.listBuzzes !== 'function') { showBuzzes([], r); return; }
  try {
    const list = await api.listBuzzes(r.round);
    if (room && room.round !== r.round) return;   // 這段時間已經換下一輪
    showBuzzes(list, r);
  } catch { /* 資料庫還沒更新或網路斷線，下次再試 */ }
}

function showBuzzes(list, r) {
  const rest = list.slice(1, 10);
  const key = (r ? r.round : 0) + '|' + rest.map((b) => `${b.playerId}:${b.at}`).join(',');
  if (key === lastBuzzKey) return;
  lastBuzzKey = key;
  $('#buzzes').hidden = rest.length === 0;
  $('#buzzes').replaceChildren(...rest.map((b, i) => {
    const li = document.createElement('li');
    const sec = (Math.max(0, b.at - r.opensAt) / 1000).toFixed(3) + ' 秒';
    for (const [cls, text] of [['rk', String(i + 2)], ['nm', b.name], ['sc', sec]]) {
      const span = document.createElement('span');
      span.className = cls;
      span.textContent = text;
      li.appendChild(span);
    }
    return li;
  }));
}

function render() {
  if (!room) return;
  const now = clock.now();
  const phase = phaseOf(room, now);
  const btn = $('#start');
  let big = '', status = '';

  if (phase === 'idle') {
    big = '準備開始';
    status = '按下「開始倒數」，5 秒後開放玩家搶答';
  } else if (phase === 'countdown') {
    big = String(Math.ceil((room.opensAt - now) / 1000));
    status = '倒數中…';
  } else if (phase === 'open') {
    big = '搶答開放！';
    status = '等待最快的玩家…';
  } else {
    big = room.winnerName;
    if (room.judged === 'correct') status = '⭕ 答對！+1 分';
    else if (room.judged === 'wrong') status = '❌ 答錯，不加分';
    else status = '🏆 最快搶答｜請判定答對或答錯';
  }
  // 有人搶到、還沒判定時才出現「答對／答錯」；判定完才能進下一輪
  const needJudge = phase === 'done' && !room.judged;
  // 搶答秒數：從開放搶答到按下的時間，兩個時間點都是資料庫伺服器記錄的
  const showTime = phase === 'done' && room.wonAt != null && room.opensAt != null;
  $('#buzz-time').hidden = !showTime;
  if (showTime) {
    $('#buzz-time').textContent = `⏱ ${(Math.max(0, room.wonAt - room.opensAt) / 1000).toFixed(3)} 秒`;
  }
  $('#judge').hidden = !needJudge;
  $('#judge-correct').disabled = judging;
  $('#judge-wrong').disabled = judging;

  $('#round').textContent = room.round ? `第 ${room.round} 輪` : '';
  $('#big').textContent = big;
  $('#status').textContent = status;
  btn.textContent = room.round ? '下一輪：開始倒數' : '開始倒數';
  btn.disabled = starting || phase === 'countdown' || needJudge;
  document.body.dataset.phase = phase;
}

function renderQr() {
  const url = playerUrl();
  const link = $('#player-link');
  link.href = url;
  link.textContent = url;
  if (typeof window.qrcode !== 'function') return;
  const qr = window.qrcode(0, 'M');
  qr.addData(url);
  qr.make();
  const img = document.createElement('img');
  img.src = qr.createDataURL(8, 8);
  img.alt = '玩家加入 QR Code';
  $('#qr').replaceChildren(img);
}

async function enter() {
  $('#login').hidden = true;
  $('#console').hidden = false;
  renderQr();
  await clock.sync();
  api.subscribe((r) => { room = r; render(); loadBuzzes(); }, () => { loadPlayers(); loadBuzzes(); });
  await Promise.all([refresh(), loadPlayers()]);
  await loadBuzzes();
  setInterval(refresh, 2000);
  setInterval(loadPlayers, 3000);
  setInterval(loadBuzzes, 2000);
  setInterval(() => clock.sync(), 30000);
  setInterval(render, 100);
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) { clock.sync(); refresh(); loadPlayers(); loadBuzzes(); }
  });
}

async function init() {
  try {
    api = await createApi();
  } catch {
    $('#loading').innerHTML = '<p class="error">無法連線，請重新整理頁面</p>';
    return;
  }
  clock = createClock(api);
  if (api.mock) $('#mock-banner').hidden = false;
  $('#loading').hidden = true;

  $('#login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const err = $('#login-error');
    err.hidden = true;
    try {
      await api.signIn($('#email').value.trim(), $('#password').value);
      $('#password').value = '';
      enter();
    } catch {
      err.textContent = '登入失敗：帳號或密碼錯誤';
      err.hidden = false;
    }
  });

  $('#start').addEventListener('click', async () => {
    starting = true;
    render();
    try { await api.startRound(); } catch { notice('開始失敗，請檢查網路後再按一次'); }
    starting = false;
    await refresh();
  });

  const judge = async (correct) => {
    if (judging || !room) return;
    judging = true;
    render();
    try {
      const res = await api.judge(room.round, correct);
      if (res === 'correct' || res === 'wrong') room = { ...room, judged: res };
    } catch { notice('判定失敗，請檢查網路後再按一次'); }
    judging = false;
    await Promise.all([refresh(), loadPlayers()]);
  };
  $('#judge-correct').addEventListener('click', () => judge(true));
  $('#judge-wrong').addEventListener('click', () => judge(false));

  // 清空名單要按兩次：第一次按鈕變成「再按一次確認清空」，5 秒內再按才會真的清空
  let clearArmed = 0;
  const disarmClear = () => {
    clearTimeout(clearArmed);
    clearArmed = 0;
    $('#clear').textContent = '清空名單';
    $('#clear').classList.remove('danger');
  };
  $('#clear').addEventListener('click', async () => {
    const btn = $('#clear');
    if (!clearArmed) {
      btn.textContent = '再按一次確認清空';
      btn.classList.add('danger');
      notice('清空後所有玩家要重新輸入姓名，輪次和積分也會歸零。確定的話請再按一次。');
      clearArmed = setTimeout(disarmClear, 5000);
      return;
    }
    disarmClear();
    btn.disabled = true;
    try {
      await api.clearPlayers();
      notice('已清空名單');
    } catch { notice('清空失敗，請再試一次'); }
    btn.disabled = false;
    lastRoster = null;
    await Promise.all([refresh(), loadPlayers()]);
    await loadBuzzes();
  });

  $('#logout').addEventListener('click', async () => {
    await api.signOut();
    location.reload();
  });

  if (await api.getSession()) enter();
  else $('#login').hidden = false;
}

init();
