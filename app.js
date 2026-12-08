/* 单词卡 · standalone
 * 数据: window.WORDS [[w, ph, pos, zh, en]], window.DECKS [{id,name,en,desc,words:[wi]}],
 *       window.EXAMPLES {wi: [[en, zh], ...]} (仅六个基础词表的词)
 * 进度: localStorage 'wordcard.v1' (SM-2 式间隔重复)
 */
'use strict';

var SIX = ['zk', 'gk', 'cet4', 'cet6', 'ky', 'ielts'];
var LS_KEY = 'wordcard.v1';
var LEARNING_STEPS = [1, 10];      // 分钟
var RELEARN_STEPS = [10];          // 分钟
var GRADUATING_INTERVAL = 1;       // 天
var EASY_INTERVAL = 4;             // 天
var EASE_START = 250, EASE_MIN = 130, EASE_MAX = 250;
var MIN = 60000, DAY = 86400000;

/* ---------- store ---------- */
function defaultStore() {
  return {
    progress: {},       // key -> {state, step, ease, interval, due, lapses, reps}
    customDecks: [],    // {id, name, desc, words:[{w,ph,pos,zh,en,ex:[[en,zh]]}]}
    settings: { dailyNew: 20, selected: null },
    days: {},           // 'YYYY-MM-DD' -> {n:new, r:reviews}
    totals: { reviews: 0, lapses: 0 },
  };
}
/* localStorage 可能不可用（如隐私模式或个别 file:// 环境）：失败时退回内存存储 */
var memStore = {};
function lsGet(k) {
  try { return localStorage.getItem(k); } catch (e) { return (k in memStore) ? memStore[k] : null; }
}
function lsSet(k, v) {
  try { localStorage.setItem(k, v); } catch (e) { memStore[k] = v; }
}
var store = defaultStore();
try {
  var raw = lsGet(LS_KEY);
  if (raw) {
    var parsed = JSON.parse(raw);
    store = Object.assign(defaultStore(), parsed);
    store.settings = Object.assign({ dailyNew: 20, selected: null }, parsed.settings || {});
    store.totals = Object.assign({ reviews: 0, lapses: 0 }, parsed.totals || {});
  }
} catch (e) { /* 损坏的存储则从默认开始 */ }
function saveStore() {
  try { lsSet(LS_KEY, JSON.stringify(store)); } catch (e) { toast('保存进度失败：浏览器存储空间不足'); }
}

/* ---------- helpers ---------- */
function $(id) { return document.getElementById(id); }
function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
  });
}
function nl2br(s) { return esc(s).replace(/\n/g, '<br>'); }
var toastTimer = null;
function toast(msg) {
  var t = $('toast');
  t.textContent = msg; t.style.display = 'block';
  clearTimeout(toastTimer);
  toastTimer = setTimeout(function () { t.style.display = 'none'; }, 2600);
}
function todayStr(d) {
  d = d || new Date();
  return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
}
function fmtDue(ms) {
  if (ms <= 0) return '现在';
  var m = Math.round(ms / MIN);
  if (m < 1) return '不到1分钟';
  if (m < 60) return m + '分钟';
  var h = Math.round(ms / 3600000);
  if (h < 24) return h + '小时';
  var d = Math.round(ms / DAY);
  if (d < 30) return d + '天';
  return Math.round(d / 30) + '个月';
}
function speak(text) {
  if (!('speechSynthesis' in window)) { toast('此浏览器不支持朗读'); return; }
  try {
    speechSynthesis.cancel();
    var u = new SpeechSynthesisUtterance(text);
    u.lang = 'en-US'; u.rate = 0.9;
    speechSynthesis.speak(u);
  } catch (e) { toast('朗读失败'); }
}

/* ---------- decks & words ---------- */
function allDecks() {
  var list = (window.DECKS || []).map(function (d) {
    return { id: d.id, name: d.name, en: d.en, desc: d.desc, count: d.words.length, custom: false };
  });
  store.customDecks.forEach(function (d) {
    list.push({ id: d.id, name: d.name, en: 'Custom', desc: d.desc || '自定义词表', count: d.words.length, custom: true });
  });
  return list;
}
function findDeck(id) {
  var b = (window.DECKS || []).find(function (d) { return d.id === id; });
  if (b) return b;
  return store.customDecks.find(function (d) { return d.id === id; }) || null;
}
function deckRefs(deckId) {
  var d = findDeck(deckId);
  if (!d) return [];
  if (d.words && d.words.length && typeof d.words[0] === 'number') {
    return d.words.map(function (wi) { return { kind: 'w', wi: wi, deckId: deckId }; });
  }
  return d.words.map(function (_, ci) { return { kind: 'c', deckId: deckId, ci: ci }; });
}
function keyOf(ref) {
  return ref.kind === 'w' ? 'w:' + ref.wi : 'c:' + ref.deckId + ':' + ref.ci;
}
function wordData(ref) {
  if (ref.kind === 'w') {
    var r = window.WORDS[ref.wi];
    return { w: r[0], ph: r[1], pos: r[2], zh: r[3], en: r[4] };
  }
  var d = findDeck(ref.deckId);
  var c = d.words[ref.ci];
  return { w: c.w, ph: c.ph || '', pos: c.pos || '', zh: c.zh || '', en: c.en || '' };
}
function examplesFor(ref, anySix) {
  if (ref.kind === 'c') {
    var d = findDeck(ref.deckId);
    return (d.words[ref.ci].ex || []).slice(0, 2);
  }
  if (anySix) return sixWordSet()[ref.wi] ? (window.EXAMPLES[ref.wi] || []).slice(0, 2) : [];
  if (SIX.indexOf(ref.deckId) === -1) return [];
  return (window.EXAMPLES[ref.wi] || []).slice(0, 2);
}
var SIX_WORDS = null;
function sixWordSet() {
  if (!SIX_WORDS) {
    SIX_WORDS = {};
    (window.DECKS || []).forEach(function (d) {
      if (SIX.indexOf(d.id) !== -1) d.words.forEach(function (wi) { SIX_WORDS[wi] = true; });
    });
  }
  return SIX_WORDS;
}
function selectedDeckIds() {
  var sel = store.settings.selected;
  var all = allDecks().map(function (d) { return d.id; });
  if (!sel || !sel.length) return all;
  return sel.filter(function (id) { return all.indexOf(id) !== -1; });
}

/* ---------- SM-2 ---------- */
function getCard(key) {
  var c = store.progress[key];
  if (!c) return { state: 'new', step: 0, ease: EASE_START, interval: 0, due: 0, lapses: 0, reps: 0 };
  return c;
}
function gradePreview(card, grade) {
  var now = Date.now();
  if (card.state === 'new') {
    if (grade === 1) return { due: now + 1 * MIN, state: 'learning', step: 0, ease: EASE_START, interval: 0 };
    if (grade === 2) return { due: now + 5 * MIN, state: 'learning', step: 1, ease: EASE_START, interval: 0 };
    if (grade === 3) return { due: now + 10 * MIN, state: 'learning', step: 1, ease: EASE_START, interval: 0 };
    return { due: now + EASY_INTERVAL * DAY, state: 'review', step: 0, ease: EASE_START, interval: EASY_INTERVAL };
  }
  if (card.state === 'learning') {
    if (grade === 1) return { due: now + 1 * MIN, state: 'learning', step: 0, ease: card.ease, interval: 0 };
    if (grade === 2) return { due: now + LEARNING_STEPS[card.step] * MIN, state: 'learning', step: card.step, ease: card.ease, interval: 0 };
    if (grade === 3) {
      if (card.step + 1 < LEARNING_STEPS.length)
        return { due: now + LEARNING_STEPS[card.step + 1] * MIN, state: 'learning', step: card.step + 1, ease: card.ease, interval: 0 };
      return { due: now + GRADUATING_INTERVAL * DAY, state: 'review', step: 0, ease: card.ease, interval: GRADUATING_INTERVAL };
    }
    return { due: now + EASY_INTERVAL * DAY, state: 'review', step: 0, ease: card.ease, interval: EASY_INTERVAL };
  }
  if (card.state === 'relearning') {
    if (grade <= 2) return { due: now + RELEARN_STEPS[0] * MIN, state: 'relearning', step: 0, ease: card.ease, interval: card.interval };
    var ni = Math.max(1, Math.round((card.interval || 1) * 0.5));
    return { due: now + ni * DAY, state: 'review', step: 0, ease: card.ease, interval: ni };
  }
  var iv = card.interval || 1;
  if (grade === 1) return { due: now + RELEARN_STEPS[0] * MIN, state: 'relearning', step: 0, ease: Math.max(EASE_MIN, card.ease - 20), interval: iv };
  if (grade === 2) {
    var h = Math.max(1, Math.round(iv * 1.2));
    return { due: now + h * DAY, state: 'review', step: 0, ease: Math.max(EASE_MIN, card.ease - 15), interval: h };
  }
  if (grade === 3) {
    var g = Math.max(1, Math.round(iv * card.ease / 100));
    return { due: now + g * DAY, state: 'review', step: 0, ease: card.ease, interval: g };
  }
  var e = Math.max(1, Math.round(iv * card.ease / 100 * 1.3));
  return { due: now + e * DAY, state: 'review', step: 0, ease: Math.min(EASE_MAX, card.ease + 15), interval: e };
}

/* ---------- queue ---------- */
function buildQueue(deckIds) {
  var now = Date.now();
  var dueL = [], dueR = [], news = [];
  var seen = {};
  deckIds.forEach(function (deckId) {
    deckRefs(deckId).forEach(function (ref) {
      var key = keyOf(ref);
      if (seen[key]) return;
      seen[key] = true;
      var c = getCard(key);
      if (c.state === 'learning' || c.state === 'relearning') {
        if (c.due <= now) dueL.push({ ref: ref, key: key, card: c });
      } else if (c.state === 'review') {
        if (c.due <= now) dueR.push({ ref: ref, key: key, card: c });
      } else {
        news.push({ ref: ref, key: key, card: c });
      }
    });
  });
  dueL.sort(function (a, b) { return a.card.due - b.card.due; });
  dueR.sort(function (a, b) { return a.card.due - b.card.due; });
  var introduced = ((store.days[todayStr()] || {}).n) || 0;
  var quota = Math.max(0, store.settings.dailyNew - introduced);
  return dueL.concat(dueR, news.slice(0, quota));
}
function countToday() {
  var now = Date.now();
  var due = 0, learned = 0;
  var seen = {};
  allDecks().forEach(function (d) {
    deckRefs(d.id).forEach(function (ref) {
      var key = keyOf(ref);
      if (seen[key]) return;
      seen[key] = true;
      var c = getCard(key);
      if (c.state !== 'new') {
        learned++;
        if ((c.state === 'review' || c.state === 'learning' || c.state === 'relearning') && c.due <= now) due++;
      }
    });
  });
  var introduced = ((store.days[todayStr()] || {}).n) || 0;
  var totalNew = 0;
  Object.keys(seen).forEach(function (k) { if (getCard(k).state === 'new') totalNew++; });
  return { due: due, learned: learned, newLeft: Math.max(0, Math.min(totalNew, store.settings.dailyNew - introduced)) };
}

/* ---------- views ---------- */
function showView(name) {
  document.querySelectorAll('.view').forEach(function (v) { v.classList.remove('active'); });
  document.querySelectorAll('#tabs button').forEach(function (b) {
    b.classList.toggle('active', b.dataset.view === name);
  });
  var map = { learn: 'view-learn', study: 'view-study', browse: 'view-browse', stats: 'view-stats', settings: 'view-settings' };
  $(map[name] || 'view-learn').classList.add('active');
  if (name === 'learn') renderLearn();
  if (name === 'browse') renderBrowse();
  if (name === 'stats') renderStats();
  if (name === 'settings') renderSettings();
}
document.querySelectorAll('#tabs button').forEach(function (b) {
  b.addEventListener('click', function () { showView(b.dataset.view); });
});

function stateBadge(c) {
  if (c.state === 'new') return '<span class="badge">新词</span>';
  if (c.state === 'learning') return '<span class="badge learning">学习中</span>';
  if (c.state === 'relearning') return '<span class="badge lapsed">重学中</span>';
  return '<span class="badge review">复习中</span>';
}

/* ----- learn view ----- */
function renderLearn() {
  var t = countToday();
  $('t-due').textContent = t.due;
  $('t-new').textContent = t.newLeft;
  $('t-learned').textContent = t.learned;
  var now = Date.now();
  var sel = selectedDeckIds();
  var grid = $('deck-grid');
  grid.innerHTML = '';
  allDecks().forEach(function (d) {
    var total = 0, learned = 0, due = 0, nw = 0;
    var seen = {};
    deckRefs(d.id).forEach(function (ref) {
      var key = keyOf(ref);
      if (seen[key]) return;
      seen[key] = true;
      total++;
      var c = getCard(key);
      if (c.state === 'new') nw++;
      else {
        learned++;
        if (c.due <= now) due++;
      }
    });
    var pct = total ? Math.round(learned / total * 100) : 0;
    var btn = document.createElement('button');
    btn.className = 'deck' + (sel.indexOf(d.id) !== -1 ? ' sel' : '');
    btn.innerHTML =
      '<div><span class="d-name">' + esc(d.name) + '</span><span class="d-en">' + esc(d.en) + '</span></div>' +
      '<div class="d-desc">' + esc(d.desc) + '</div>' +
      '<div class="d-counts"><b>' + total + '</b> 词 · 已学 ' + learned + ' · 待复习 ' + due + ' · 新词 ' + nw + '</div>' +
      '<div class="bar"><i style="width:' + pct + '%"></i></div>';
    btn.addEventListener('click', function () {
      var s = selectedDeckIds();
      var i = s.indexOf(d.id);
      if (i === -1) s.push(d.id); else s.splice(i, 1);
      if (!s.length) { toast('至少保留一个词表'); return; }
      store.settings.selected = s;
      saveStore();
      renderLearn();
    });
    grid.appendChild(btn);
  });
}
$('btn-start').addEventListener('click', function () {
  var q = buildQueue(selectedDeckIds());
  if (!q.length) { toast('没有到期的卡片，也没有可学的新词了'); return; }
  session = { queue: q, idx: 0, done: 0, newDone: 0, revDone: 0 };
  showView('study');
  renderCard(false);
});
$('btn-end').addEventListener('click', function () {
  session = null;
  showView('learn');
});

/* ----- study ----- */
var session = null;
var revealed = false;
function renderCard(showAnswer) {
  revealed = !!showAnswer;
  var box = $('flash-card');
  var item = session.queue[session.idx];
  if (!item) { endSession(); return; }
  var data = wordData(item.ref);
  var card = getCard(item.key);
  var total = session.queue.length;
  var head = '<div class="progress-line">第 ' + (session.idx + 1) + ' / ' + total + ' 张 · ' +
    stateBadge(card) + ' · 本轮已完成 ' + session.done + ' 张</div>';
  var html = head +
    '<div class="word">' + esc(data.w) + '</div>' +
    (data.ph ? '<div class="phon">/' + esc(data.ph) + '/</div>' : '') +
    '<div><button class="speak" id="btn-speak">🔊 朗读</button></div>';
  if (!revealed) {
    html += '<div style="margin-top:26px"><button class="btn primary big" id="btn-show">显示答案</button></div>';
  } else {
    html += (data.pos ? '<div class="pos">' + esc(data.pos) + '</div>' : '') +
      '<div class="zh">' + nl2br(data.zh) + '</div>' +
      (data.en ? '<div class="en-def">' + nl2br(data.en) + '</div>' : '');
    var exs = examplesFor(item.ref);
    if (exs.length) {
      html += '<div class="ex">' + exs.map(function (p) {
        return '<p class="ex-en">' + esc(p[0]) + '</p><p class="ex-zh">' + esc(p[1]) + '</p>';
      }).join('') + '<p class="small">例句来源：Tatoeba（CC BY 2.0 FR）</p></div>';
    } else {
      html += '<div class="noex">暂无例句</div>';
    }
    var now = Date.now();
    var grades = [
      [1, '再来', 'g-again'], [2, '困难', 'g-hard'], [3, '良好', 'g-good'], [4, '简单', 'g-easy'],
    ];
    html += '<div class="grades">' + grades.map(function (g) {
      var pv = gradePreview(card, g[0]);
      return '<button class="' + g[2] + '" data-grade="' + g[0] + '">' + g[1] +
        '<small>' + fmtDue(pv.due - now) + '</small></button>';
    }).join('') + '</div>';
  }
  box.innerHTML = html;
  $('btn-speak').addEventListener('click', function () { speak(data.w); });
  if (!revealed) {
    $('btn-show').addEventListener('click', function () { renderCard(true); });
  } else {
    box.querySelectorAll('[data-grade]').forEach(function (b) {
      b.addEventListener('click', function () { onGrade(parseInt(b.dataset.grade, 10)); });
    });
  }
}
function onGrade(g) {
  var item = session.queue[session.idx];
  var card = getCard(item.key);
  var wasNew = card.state === 'new';
  var wasReview = card.state === 'review';
  var pv = gradePreview(card, g);
  var nc = {
    state: pv.state, step: pv.step, ease: pv.ease, interval: pv.interval,
    due: pv.due, lapses: card.lapses + ((wasReview && g === 1) ? 1 : 0),
    reps: (card.reps || 0) + 1,
  };
  store.progress[item.key] = nc;
  var day = store.days[todayStr()] || (store.days[todayStr()] = { n: 0, r: 0 });
  if (wasNew) day.n++;
  day.r++;
  if (wasReview) {
    store.totals.reviews++;
    if (g === 1) store.totals.lapses++;
  }
  saveStore();
  session.done++;
  if (wasNew) session.newDone++;
  if (!wasNew) session.revDone++;
  if (nc.state === 'learning' || nc.state === 'relearning') session.queue.push(item);
  session.idx++;
  if (session.idx >= session.queue.length) endSession();
  else renderCard(false);
}
function endSession() {
  var box = $('flash-card');
  var s = session || { done: 0, newDone: 0, revDone: 0 };
  box.innerHTML =
    '<div class="word" style="font-size:28px">本轮完成 ✓</div>' +
    '<p class="muted">共复习 ' + s.done + ' 张卡片，其中新词 ' + s.newDone + ' 个，复习 ' + s.revDone + ' 张。</p>' +
    '<div style="margin-top:18px"><button class="btn primary big" id="btn-back">返回学习页</button></div>';
  $('btn-back').addEventListener('click', function () { session = null; showView('learn'); });
  session = null;
}
document.addEventListener('keydown', function (e) {
  if (!$('view-study').classList.contains('active') || !session) return;
  if (e.key === ' ' && !revealed) { e.preventDefault(); renderCard(true); }
  if (revealed && ['1', '2', '3', '4'].indexOf(e.key) !== -1) onGrade(parseInt(e.key, 10));
});

/* ----- browse ----- */
var browseLimit = 100;
function browseDeckOptions() {
  var sel = $('browse-deck');
  sel.innerHTML = '<option value="all">全部词表</option>' +
    allDecks().map(function (d) {
      return '<option value="' + esc(d.id) + '">' + esc(d.name) + '（' + d.count + '）</option>';
    }).join('');
}
function currentBrowseRefs() {
  var deckId = $('browse-deck').value;
  var q = $('browse-q').value.trim().toLowerCase();
  var filter = $('browse-filter').value;
  var refs = [];
  var seen = {};
  var deckIds = deckId === 'all' ? allDecks().map(function (d) { return d.id; }) : [deckId];
  deckIds.forEach(function (id) {
    deckRefs(id).forEach(function (ref) {
      var key = keyOf(ref);
      if (seen[key]) return;
      seen[key] = true;
      refs.push({ ref: ref, key: key });
    });
  });
  if (q) {
    refs = refs.filter(function (it) {
      var d = wordData(it.ref);
      return d.w.toLowerCase().indexOf(q) !== -1 || d.zh.toLowerCase().indexOf(q) !== -1 ||
        (d.en && d.en.toLowerCase().indexOf(q) !== -1);
    });
  }
  if (filter !== 'all') {
    refs = refs.filter(function (it) { return getCard(it.key).state === filter; });
  }
  return refs;
}
function renderBrowse() {
  browseDeckOptions();
  renderCustomSection();
  renderBrowseList();
}
function renderBrowseList() {
  var refs = currentBrowseRefs();
  var list = $('browse-list');
  var shown = refs.slice(0, browseLimit);
  list.innerHTML = '<p class="muted">共 ' + refs.length + ' 个词' + (refs.length > shown.length ? '，已显示 ' + shown.length + ' 个' : '') + '</p>' +
    shown.map(function (it) {
      var d = wordData(it.ref);
      var c = getCard(it.key);
      return '<button class="word-row" data-key="' + esc(it.key) + '" data-deck="' + esc(it.ref.deckId) + '">' +
        '<span class="w">' + esc(d.w) + (d.ph ? '<small>/' + esc(d.ph) + '/</small>' : '') + '</span>' +
        '<span class="z">' + esc(d.zh.split('\n')[0]) + '</span>' + stateBadge(c) + '</button>';
    }).join('');
  $('browse-more').style.display = refs.length > browseLimit ? '' : 'none';
  list.querySelectorAll('.word-row').forEach(function (b) {
    b.addEventListener('click', function () { openDetail(b.dataset.key, b.dataset.deck); });
  });
}
$('browse-deck').addEventListener('change', function () { browseLimit = 100; renderBrowseList(); });
$('browse-q').addEventListener('input', function () { browseLimit = 100; renderBrowseList(); });
$('browse-filter').addEventListener('change', function () { browseLimit = 100; renderBrowseList(); });
$('browse-more').addEventListener('click', function () { browseLimit += 200; renderBrowseList(); });

function findRefByKey(key, deckId) {
  var refs = deckRefs(deckId);
  for (var i = 0; i < refs.length; i++) if (keyOf(refs[i]) === key) return refs[i];
  return null;
}
function openDetail(key, deckId) {
  var ref = findRefByKey(key, deckId);
  if (!ref) {
    // 跨词表去重后可能来自别的词表：全局找
    var all = allDecks();
    for (var i = 0; i < all.length; i++) {
      ref = findRefByKey(key, all[i].id);
      if (ref) { deckId = all[i].id; break; }
    }
  }
  if (!ref) return;
  var d = wordData(ref);
  var c = getCard(key);
  var browseDeck = $('browse-deck').value;
  var exs = examplesFor(ref, browseDeck === 'all');
  var dueText = c.state === 'new' ? '尚未学习' :
    '下次复习：' + new Date(c.due).toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  $('modal').innerHTML =
    '<button class="btn close" id="modal-close">关闭</button>' +
    '<div class="word" style="font-size:30px;font-weight:800">' + esc(d.w) + '</div>' +
    (d.ph ? '<div class="phon muted">/' + esc(d.ph) + '/</div>' : '') +
    '<div><button class="speak" id="modal-speak">🔊 朗读</button></div>' +
    '<dl class="kv">' +
    (d.pos ? '<dt>词性</dt><dd>' + esc(d.pos) + '</dd>' : '') +
    '<dt>中文释义</dt><dd>' + nl2br(d.zh) + '</dd>' +
    (d.en ? '<dt>英语释义</dt><dd>' + nl2br(d.en) + '</dd>' : '') +
    '<dt>状态</dt><dd>' + stateBadge(c) + ' ' + esc(dueText) + '</dd>' +
    '</dl>' +
    (exs.length
      ? '<div class="ex">' + exs.map(function (p) {
          return '<p class="ex-en">' + esc(p[0]) + '</p><p class="ex-zh">' + esc(p[1]) + '</p>';
        }).join('') + '<p class="small">例句来源：Tatoeba（CC BY 2.0 FR）</p></div>'
      : '<p class="muted">暂无例句' + (ref.kind === 'w' && browseDeck !== 'all' && SIX.indexOf(deckId) === -1 ? '（例句仅六个基础词表提供）' : '') + '</p>');
  $('modal-back').classList.add('open');
  $('modal-close').addEventListener('click', closeModal);
  $('modal-speak').addEventListener('click', function () { speak(d.w); });
}
function closeModal() { $('modal-back').classList.remove('open'); }
$('modal-back').addEventListener('click', function (e) { if (e.target === $('modal-back')) closeModal(); });

/* ----- custom decks ----- */
function renderCustomSection() {
  var box = $('custom-decks');
  if (!store.customDecks.length) { box.innerHTML = '<p class="muted">还没有自定义词表。</p>'; return; }
  box.innerHTML = store.customDecks.map(function (d) {
    return '<div class="card" style="margin-bottom:10px"><b>' + esc(d.name) + '</b> <span class="muted">（' + d.words.length + ' 词）</span>' +
      '<div class="muted">' + esc(d.desc || '') + '</div>' +
      '<div style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">' +
      '<button class="btn" data-view-deck="' + esc(d.id) + '">查看</button>' +
      '<button class="btn" data-add-word="' + esc(d.id) + '">加单词</button>' +
      '<button class="btn danger" data-del-deck="' + esc(d.id) + '">删除词表</button>' +
      '</div></div>';
  }).join('');
  box.querySelectorAll('[data-view-deck]').forEach(function (b) {
    b.addEventListener('click', function () {
      $('browse-deck').value = b.dataset.viewDeck;
      browseLimit = 100; renderBrowseList();
      window.scrollTo(0, 0);
    });
  });
  box.querySelectorAll('[data-add-word]').forEach(function (b) {
    b.addEventListener('click', function () { openAddWord(b.dataset.addWord); });
  });
  box.querySelectorAll('[data-del-deck]').forEach(function (b) {
    b.addEventListener('click', function () {
      if (!confirm('确定删除这个自定义词表及其中单词和学习进度吗？')) return;
      var id = b.dataset.delDeck;
      store.customDecks = store.customDecks.filter(function (d) { return d.id !== id; });
      Object.keys(store.progress).forEach(function (k) { if (k.indexOf('c:' + id + ':') === 0) delete store.progress[k]; });
      if (store.settings.selected) store.settings.selected = store.settings.selected.filter(function (x) { return x !== id; });
      saveStore(); renderBrowse(); renderLearn(); toast('已删除');
    });
  });
}
$('btn-create-deck').addEventListener('click', function () {
  var name = $('new-deck-name').value.trim();
  if (!name) { toast('请先填写词表名称'); return; }
  var id = 'custom-' + Date.now().toString(36);
  store.customDecks.push({ id: id, name: name, desc: $('new-deck-desc').value.trim(), words: [] });
  $('new-deck-name').value = ''; $('new-deck-desc').value = '';
  saveStore(); renderBrowse(); toast('词表已创建');
});
function openAddWord(deckId) {
  var d = store.customDecks.find(function (x) { return x.id === deckId; });
  if (!d) return;
  $('modal').innerHTML =
    '<button class="btn close" id="modal-close">关闭</button>' +
    '<h3>向「' + esc(d.name) + '」加单词</h3>' +
    '<div class="form-row"><label>单词 *</label><input id="aw-w"></div>' +
    '<div class="form-row"><label>音标</label><input id="aw-ph" placeholder="例如 əˈbændən"></div>' +
    '<div class="form-row"><label>词性</label><input id="aw-pos" placeholder="例如 v."></div>' +
    '<div class="form-row"><label>中文释义 *</label><input id="aw-zh"></div>' +
    '<div class="form-row"><label>英语释义</label><input id="aw-en"></div>' +
    '<div class="form-row"><label>例句（英文）</label><input id="aw-exen"></div>' +
    '<div class="form-row"><label>例句（中文）</label><input id="aw-exzh"></div>' +
    '<button class="btn primary" id="aw-save">保存单词</button>';
  $('modal-back').classList.add('open');
  $('modal-close').addEventListener('click', closeModal);
  $('aw-save').addEventListener('click', function () {
    var w = $('aw-w').value.trim();
    var zh = $('aw-zh').value.trim();
    if (!w || !zh) { toast('单词和中文释义是必填的'); return; }
    var ex = [];
    if ($('aw-exen').value.trim()) ex.push([$('aw-exen').value.trim(), $('aw-exzh').value.trim()]);
    d.words.push({
      w: w, ph: $('aw-ph').value.trim(), pos: $('aw-pos').value.trim(),
      zh: zh, en: $('aw-en').value.trim(), ex: ex,
    });
    saveStore(); closeModal(); renderBrowse(); toast('已加入「' + d.name + '」');
  });
}

/* ----- stats ----- */
function computeStreak() {
  var streak = 0;
  var d = new Date();
  var today = store.days[todayStr(d)];
  if (!today || (today.n + today.r) === 0) d.setDate(d.getDate() - 1);
  while (true) {
    var day = store.days[todayStr(d)];
    if (day && (day.n + day.r) > 0) { streak++; d.setDate(d.getDate() - 1); }
    else break;
  }
  return streak;
}
function renderStats() {
  $('s-streak').textContent = computeStreak() + ' 天';
  $('s-total').textContent = store.totals.reviews + ' 次';
  $('s-retention').textContent = store.totals.reviews
    ? Math.round((1 - store.totals.lapses / store.totals.reviews) * 100) + '%'
    : '–';
  var t = countToday();
  $('s-learned').textContent = t.learned + ' 个';
  // forecast
  var start = new Date(); start.setHours(0, 0, 0, 0);
  var counts = [0, 0, 0, 0, 0, 0, 0];
  Object.keys(store.progress).forEach(function (k) {
    var c = store.progress[k];
    if (c.state === 'new' || !c.due) return;
    var off = Math.floor((c.due - start.getTime()) / DAY);
    if (off >= 0 && off < 7) counts[off]++;
  });
  var max = Math.max.apply(null, counts.concat([1]));
  var labels = ['今天', '明天'];
  for (var i = 2; i < 7; i++) {
    var dd = new Date(start.getTime() + i * DAY);
    labels.push((dd.getMonth() + 1) + '/' + dd.getDate());
  }
  $('forecast').innerHTML = counts.map(function (n, i) {
    return '<div class="fcol"><div class="fbar" style="height:' + Math.max(2, Math.round(n / max * 80)) + 'px"></div>' +
      '<b style="color:var(--text)">' + n + '</b><br>' + labels[i] + '</div>';
  }).join('');
  // per-deck
  var now = Date.now();
  $('deck-progress').innerHTML = allDecks().map(function (d) {
    var total = 0, learned = 0, due = 0;
    var seen = {};
    deckRefs(d.id).forEach(function (ref) {
      var key = keyOf(ref);
      if (seen[key]) return;
      seen[key] = true;
      total++;
      var c = getCard(key);
      if (c.state !== 'new') { learned++; if (c.due <= now) due++; }
    });
    return '<p><b>' + esc(d.name) + '</b>：' + learned + ' / ' + total + ' 已学，待复习 ' + due + ' 个</p>';
  }).join('');
}

/* ----- settings ----- */
function renderSettings() {
  $('set-daily-new').value = store.settings.dailyNew;
}
$('btn-save-settings').addEventListener('click', function () {
  var v = parseInt($('set-daily-new').value, 10);
  if (!v || v < 1 || v > 200) { toast('每日新词上限请填 1–200'); return; }
  store.settings.dailyNew = v;
  saveStore();
  toast('设置已保存');
});
$('btn-reset').addEventListener('click', function () {
  if (!confirm('确定要重置全部学习进度和复习记录吗？词表和自定义单词不会被删除。')) return;
  store.progress = {};
  store.days = {};
  store.totals = { reviews: 0, lapses: 0 };
  saveStore();
  renderLearn();
  toast('进度已重置');
});

/* ---------- init ---------- */
(function init() {
  if (!window.WORDS || !window.DECKS) {
    document.querySelector('.wrap').insertAdjacentHTML('afterbegin',
      '<div class="card" style="border-color:#dc2626"><b>数据文件未加载。</b><br>' +
      '<span class="muted">请确认 data/words.js、data/decks.js、data/examples.js 与 index.html 在同一目录下，直接双击 index.html 打开即可。</span></div>');
    return;
  }
  renderLearn();
})();
