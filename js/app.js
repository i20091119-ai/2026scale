/* ═══════════════════════════════════════════════════════════════
 * app.js — 균형 저울 게임 본체
 * 경남수학문화관 체험전시관 · 터치형 전자칠판용
 * ═══════════════════════════════════════════════════════════════ */
(function () {
  'use strict';

  /* ── 상수 ─────────────────────────────────────────────────── */
  var STAGE_W = 1920, STAGE_H = 1080;
  var BEAM_W = 1300, BEAM_H = 30, SLOT_GAP = 145;   // 거리 1칸 = 145px
  var WEIGHT_ON_BEAM = 116;                          // 저울 위 추 크기(px)
  var MAX_ANGLE = 11;                                // 최대 기울기(도)
  var TOTAL_QUESTIONS = 10;
  var TIME_BASE = 100, TIME_STEP = 5;                // 1단계 100초, 단계마다 5초씩 감소
  var BONUS_THRESHOLD = 1500;                        // 이 점수 이상으로 완주하면 보너스 도전권
  var BONUS_COUNT = 2;                               // 보너스 문제 수 (11·12단계 취급)
  var IDLE_LIMIT_MS = 90000;                         // 방치 → 시작화면
  var SCAFFOLD_MAX_TIER = 4;                         // 이 단계까지 도움 표시 (무게×거리 익히기)

  /* ── DOM ──────────────────────────────────────────────────── */
  var $ = function (id) { return document.getElementById(id); };
  var stage = $('stage');
  var screens = {
    start: $('screen-start'),
    game: $('screen-game'),
    result: $('screen-result'),
    name: $('screen-name'),
    ranking: $('screen-ranking')
  };
  var beamEl = $('beam');
  var scaleArea = $('scale-area');
  var trayEl = $('tray');
  var equationEl = $('equation');
  var messageEl = $('message');
  var timerBar = $('timer-bar');
  var scoreEl = $('score');
  var qProgressEl = $('q-progress');
  var starRowEl = $('star-row');
  var feedbackOverlay = $('feedback-overlay');
  var feedbackCard = $('feedback-card');

  /* ── 상태 ─────────────────────────────────────────────────── */
  var pool = ProblemPool.generate();   // 100문제 (10단계 × 10)
  var state = {
    screen: 'start',
    problems: [],       // 이번 판 10문제
    qIndex: 0,
    problem: null,
    score: 0,
    correctCount: 0,
    wrongAttempts: 0,
    results: [],        // 문제별 true/false
    locked: true,
    solved: false,
    timerEnd: 0,
    timerRaf: 0,
    timeLimit: TIME_BASE,
    pausedRemaining: null,
    lastTickSec: -1,
    blankChips: [],    // 등식의 빈칸 칩 [{el, d}]
    targets: []        // 저울의 목표 칸 [{el, d, side, stack}] (중3 단계는 2개)
  };
  var drag = null;
  var lastInputAt = Date.now();

  /* ══════════ 화면 배율 ══════════
   * 기본 무대는 1920×1080이지만, 화면 비율이 다르면 무대의 폭(또는
   * 높이)을 늘려 여백(레터박스) 없이 꽉 차게 만든다. UI는 모두 중앙
   * 기준이라 늘어난 부분에는 배경이 자연스럽게 이어진다. */
  var STAGE_MAX_W = 2560, STAGE_MAX_H = 1440;   // 초광폭·세로형 화면 안전 한계

  function fitStage() {
    var aspect = window.innerWidth / window.innerHeight;
    var w = Math.min(STAGE_MAX_W, Math.max(STAGE_W, Math.round(STAGE_H * aspect)));
    var h = Math.min(STAGE_MAX_H, Math.max(STAGE_H, Math.round(STAGE_W / aspect)));
    stage.style.width = w + 'px';
    stage.style.height = h + 'px';
    var s = Math.min(window.innerWidth / w, window.innerHeight / h);
    stage.style.transform = 'translate(-50%, -50%) scale(' + s + ')';
    stage.dataset.scale = s;
  }
  window.addEventListener('resize', fitStage);
  fitStage();

  function stageScale() { return parseFloat(stage.dataset.scale) || 1; }

  /* ══════════ 화면 전환 ══════════ */
  function showScreen(name) {
    Object.keys(screens).forEach(function (k) {
      screens[k].classList.toggle('active', k === name);
    });
    state.screen = name;
  }

  /* ══════════ 무게추 요소 생성 ══════════
   * assets/weights/weight-NN.png 가 있으면 일러스트를 쓰고,
   * 없으면 내장 그래픽(파스텔 추 + 숫자)으로 대체한다. */
  function makeWeight(n, cls) {
    var el = document.createElement('div');
    el.className = 'weight ' + (cls || '');
    el.dataset.n = n;
    el.style.setProperty('--wh', (n * 47) % 360);

    var img = document.createElement('img');
    img.className = 'w-img';
    img.alt = '';
    img.draggable = false;
    img.src = 'assets/weights/weight-' + String(n).padStart(2, '0') + '.png';
    img.addEventListener('load', function () { el.classList.add('has-img'); });
    img.addEventListener('error', function () { img.remove(); });

    var fb = document.createElement('div');
    fb.className = 'w-fallback';
    fb.innerHTML =
      '<div class="w-knob"></div>' +
      '<div class="w-body"><span class="w-num">' + n + '</span></div>';

    el.appendChild(fb);
    el.appendChild(img);
    return el;
  }

  /* ══════════ 저울 렌더링 ══════════ */
  function slotX(side, d) {
    var sign = side === 'left' ? -1 : 1;
    return BEAM_W / 2 + sign * d * SLOT_GAP;
  }

  var STACK_STEP = 128;   // 같은 칸에 추를 쌓을 때의 세로 간격(px)

  function renderScale(p) {
    beamEl.innerHTML = '';
    state.targets = [];
    var stacks = {};   // '팔:거리' → 그 칸에 쌓인 추 개수
    function stackLevel(side, d) {
      var key = side + ':' + d;
      var lv = stacks[key] || 0;
      stacks[key] = lv + 1;
      return lv;
    }

    // 거리 눈금 (양팔 1~4칸)
    ['left', 'right'].forEach(function (side) {
      for (var d = 1; d <= ProblemPool.MAX_DIST; d++) {
        var mark = document.createElement('div');
        mark.className = 'slot-mark';
        mark.style.left = slotX(side, d) + 'px';
        mark.innerHTML = '<div class="slot-tick"></div><div class="slot-num">' + d + '</div>';
        beamEl.appendChild(mark);
      }
    });

    // 이미 올라가 있는 추
    var scaffold = isScaffold();
    var slotBadges = {};   // 스캐폴딩: 칸마다 풍선 하나 (쌓인 추는 "2+3"처럼 합쳐 표시)
    ['left', 'right'].forEach(function (side) {
      p[side].forEach(function (t) {
        var w = makeWeight(t.w, 'on-beam');
        w.style.left = (slotX(side, t.d) - WEIGHT_ON_BEAM / 2) + 'px';
        w.style.bottom = 'calc(100% + ' + (stackLevel(side, t.d) * STACK_STEP) + 'px)';
        beamEl.appendChild(w);
        if (scaffold) {
          var key = side + ':' + t.d;
          if (!slotBadges[key]) slotBadges[key] = { el: w, values: [] };
          slotBadges[key].el = w;              // 맨 위 추가 풍선을 단다
          slotBadges[key].values.push(t.w);
        }
      });
    });
    Object.keys(slotBadges).forEach(function (key) {
      var info = slotBadges[key];
      var d = +key.split(':')[1];
      var expr = info.values.join('+');
      var total = info.values.reduce(function (a, b) { return a + b; }, 0);
      var text = d > 1 ? expr + '×' + d + '=' + total * d
        : (info.values.length > 1 ? expr : expr);
      addBadgeText(info.el, text);
    });

    renderSideSums(p);

    // 목표 칸(? 또는 x) — 그 칸에 이미 추가 있으면 그 위에 표시.
    // 미지수가 양쪽에 있는 방정식(중3)은 목표 칸이 양팔에 하나씩 생긴다.
    p.blanks.forEach(function (b) {
      var stack = stacks[b.side + ':' + b.d] || 0;
      var target = document.createElement('div');
      target.className = 'target-slot';
      target.style.left = (slotX(b.side, b.d) - WEIGHT_ON_BEAM / 2) + 'px';
      target.style.bottom = 'calc(100% + ' + (stack * STACK_STEP) + 'px)';
      target.innerHTML = '<span class="target-q' + (p.x ? ' x' : '') + '">' + (p.x ? 'x' : '?') + '</span>';
      beamEl.appendChild(target);
      state.targets.push({ el: target, d: b.d, side: b.side, stack: stack });
    });

    setTilt(computeTilt(null), false);
  }

  /* ══════════ 유아용 스캐폴딩 (1~2단계) ══════════
   * 추마다 "이 칸에서는 이 값" 풍선을 달고, 양팔 아래에 합계를 보여준다. */
  function isScaffold() {
    return state.problem && state.problem.tier <= SCAFFOLD_MAX_TIER;
  }

  function addBadgeText(weightEl, text) {
    var b = document.createElement('div');
    b.className = 'w-badge';
    b.textContent = text;
    weightEl.appendChild(b);
  }

  function addValueBadge(weightEl, w, d) {
    addBadgeText(weightEl, d > 1 ? (w + '×' + d + '=' + w * d) : String(w));
  }

  function renderSideSums(p) {
    var scaffold = isScaffold();
    ['left', 'right'].forEach(function (side) {
      var el = $(side === 'left' ? 'sum-left' : 'sum-right');
      el.classList.toggle('hidden', !scaffold);
      if (!scaffold) return;
      var parts = p[side].map(function (t) { return t.d > 1 ? t.w + '×' + t.d : String(t.w); });
      var hasBlank = p.blanks.some(function (b) { return b.side === side; });
      if (hasBlank) parts.push(p.x ? 'x' : '?');
      var text = parts.join(' + ') || '0';
      // 빈칸이 없는 팔은 합계까지 보여줘 목표 값을 알 수 있게 한다
      // (곱셈 항이 있으면 한 항이어도 계산 결과를 보여준다: 3×2 = 6)
      var hasProduct = p[side].some(function (t) { return t.d > 1; });
      if (!hasBlank && (parts.length > 1 || hasProduct)) {
        text += ' = ' + ProblemPool.torque(p[side]);
      }
      el.innerHTML = (side === 'left' ? '👈 왼쪽 ' : '👉 오른쪽 ') + '<b>' + text + '</b>';
    });
  }

  /* placedW: 목표 칸(들)에 임시/정답으로 올린 무게 (없으면 null) */
  function torquesWith(placedW) {
    var L = ProblemPool.torque(state.problem.left);
    var R = ProblemPool.torque(state.problem.right);
    if (placedW != null) {
      state.problem.blanks.forEach(function (b) {
        if (b.side === 'left') L += placedW * b.d; else R += placedW * b.d;
      });
    }
    return { L: L, R: R };
  }

  function computeTilt(placedW) {
    var t = torquesWith(placedW);
    var diff = t.R - t.L;   // 양수 → 오른쪽이 무거움 → 시계방향 회전
    return Math.max(-MAX_ANGLE, Math.min(MAX_ANGLE, diff * 1.2));
  }

  function setTilt(angle, settle) {
    beamEl.classList.toggle('settle', !!settle);
    beamEl.style.transform = 'rotate(' + angle + 'deg)';
  }

  function heavierSideText(placedW) {
    var t = torquesWith(placedW);
    if (t.L === t.R) return null;
    return t.L > t.R ? '왼쪽' : '오른쪽';
  }

  /* ══════════ 등식 렌더링 ══════════ */
  function termHTML(w, d) {
    return d > 1
      ? '<span class="t-w">' + w + '</span><span class="t-x">×</span><span class="t-d">' + d + '</span>'
      : '<span class="t-w">' + w + '</span>';
  }

  function blankChipHTML(p, d) {
    if (p.x) {
      // 방정식 표기: x, 2x, 3x … (계수 = 거리)
      return (d > 1 ? '<span class="t-w">' + d + '</span>' : '') +
             '<span class="blank-box x">x</span>';
    }
    return d > 1
      ? '<span class="blank-box">?</span><span class="t-x">×</span><span class="t-d">' + d + '</span>'
      : '<span class="blank-box">?</span>';
  }

  function renderEquation(p) {
    equationEl.innerHTML = '';
    state.blankChips = [];

    function stagger(el) {
      el.style.animationDelay = (equationEl.children.length * 0.05) + 's';
    }
    function addChip(html, cls) {
      var s = document.createElement('span');
      s.className = 'chip ' + (cls || '');
      s.innerHTML = html;
      stagger(s);
      equationEl.appendChild(s);
      return s;
    }
    function addOp(txt) {
      var s = document.createElement('span');
      s.className = 'op';
      s.textContent = txt;
      stagger(s);
      equationEl.appendChild(s);
    }

    ['left', 'right'].forEach(function (side, si) {
      if (si === 1) addOp('=');
      var knowns = p[side].map(function (t) { return { html: termHTML(t.w, t.d), blank: false }; });
      var blanks = p.blanks
        .filter(function (b) { return b.side === side; })
        .map(function (b) { return { html: blankChipHTML(p, b.d), blank: true, d: b.d }; });
      // 방정식(x) 표기에서는 미지수 항을 앞에 쓴다: 3x + 4 = 16
      var chips = p.x ? blanks.concat(knowns) : knowns.concat(blanks);
      chips.forEach(function (c, i) {
        if (i > 0) addOp('+');
        var el = addChip(c.html, c.blank ? 'blank' : '');
        if (c.blank) state.blankChips.push({ el: el, d: c.d });
      });
    });
  }

  function fillBlank(answer) {
    var p = state.problem;
    state.blankChips.forEach(function (c) {
      if (p.x && c.d > 1) {
        // 3x → 3×6 형태로 채워 계산 결과가 보이게 한다
        c.el.innerHTML = '<span class="t-w">' + c.d + '</span><span class="t-x">×</span>' +
                         '<span class="blank-box filled">' + answer + '</span>';
      } else {
        var box = c.el.querySelector('.blank-box');
        if (box) { box.textContent = answer; box.classList.add('filled'); box.classList.remove('x'); }
      }
      c.el.classList.add('solved');
    });
  }

  /* ══════════ 보관함 렌더링 ══════════ */
  function renderTray(p) {
    trayEl.innerHTML = '';
    ProblemPool.trayNumbers(p.answer).forEach(function (n, i) {
      var w = makeWeight(n, 'tray-weight');
      w.style.animationDelay = (i * 0.06) + 's';   // 통통 튀며 순차 등장
      w.addEventListener('pointerdown', onWeightPointerDown);
      trayEl.appendChild(w);
    });
  }

  /* ══════════ 드래그 앤 드롭 (Pointer Events) ══════════ */
  function clientToStage(cx, cy) {
    var r = stage.getBoundingClientRect();
    var s = stageScale();
    return { x: (cx - r.left) / s, y: (cy - r.top) / s };
  }

  function onWeightPointerDown(e) {
    if (state.locked || drag) return;
    e.preventDefault();
    SFX.unlock();
    SFX.pickup();

    var src = e.currentTarget;
    var ghost = src.cloneNode(true);
    ghost.classList.add('drag-ghost');
    ghost.classList.remove('tray-weight');
    if (src.classList.contains('has-img')) ghost.classList.add('has-img');
    stage.appendChild(ghost);

    drag = { n: +src.dataset.n, src: src, ghost: ghost, pointerId: e.pointerId };
    src.classList.add('drag-src');
    src.setPointerCapture(e.pointerId);
    src.addEventListener('pointermove', onWeightPointerMove);
    src.addEventListener('pointerup', onWeightPointerUp);
    src.addEventListener('pointercancel', onWeightPointerUp);
    moveGhost(e.clientX, e.clientY);
  }

  function moveGhost(cx, cy) {
    var p = clientToStage(cx, cy);
    drag.ghost.style.left = (p.x - 65) + 'px';
    drag.ghost.style.top = (p.y - 80) + 'px';
    // 목표 칸 위에 있으면 하이라이트 (양쪽 미지수면 두 칸 모두).
    // 유아용 단계에서는 "이 칸에 놓으면 이 값이 돼요"를 미리 보여준다.
    var over = isOverTarget(cx, cy);
    state.targets.forEach(function (t) {
      t.el.classList.toggle('hover', over);
      if (isScaffold() && drag) setTargetPreview(t, over ? drag.n : null);
    });
  }

  function setTargetPreview(t, n) {
    var q = t.el.querySelector('.target-q');
    if (!q) return;
    if (n != null) {
      q.textContent = String(n * t.d);
      q.classList.add('preview');
    } else {
      q.textContent = state.problem.x ? 'x' : '?';
      q.classList.remove('preview');
    }
  }

  function isOverTarget(cx, cy) {
    var pad = 60 * stageScale();
    return state.targets.some(function (t) {
      var r = t.el.getBoundingClientRect();
      return cx > r.left - pad && cx < r.right + pad &&
             cy > r.top - pad && cy < r.bottom + pad * 1.6;
    });
  }

  function onWeightPointerMove(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    moveGhost(e.clientX, e.clientY);
  }

  function onWeightPointerUp(e) {
    if (!drag || e.pointerId !== drag.pointerId) return;
    var d = drag;
    drag = null;
    d.src.removeEventListener('pointermove', onWeightPointerMove);
    d.src.removeEventListener('pointerup', onWeightPointerUp);
    d.src.removeEventListener('pointercancel', onWeightPointerUp);
    state.targets.forEach(function (t) {
      t.el.classList.remove('hover');
      if (isScaffold()) setTargetPreview(t, null);
    });

    if (!state.locked && !state.solved && isOverTarget(e.clientX, e.clientY)) {
      d.ghost.remove();
      d.src.classList.remove('drag-src');
      attemptPlace(d.n);
    } else {
      flyBack(d);
    }
  }

  function flyBack(d) {
    var srcRect = d.src.getBoundingClientRect();
    var p = clientToStage(srcRect.left, srcRect.top);
    d.ghost.classList.add('fly-back');
    d.ghost.style.left = p.x + 'px';
    d.ghost.style.top = p.y + 'px';
    setTimeout(function () {
      d.ghost.remove();
      d.src.classList.remove('drag-src');
    }, 300);
    SFX.drop();
  }

  /* ══════════ 정답 판정 ══════════ */
  function attemptPlace(n) {
    var p = state.problem;
    if (n === p.answer) succeed();
    else fail(n);
  }

  /* 목표 칸(들)에 추 올리기 — 양쪽 미지수면 같은 추가 양팔에 올라간다 */
  function placeWeightOnTarget(n) {
    return state.targets.map(function (t) {
      var w = makeWeight(n, 'on-beam placed');
      w.style.left = (slotX(t.side, t.d) - WEIGHT_ON_BEAM / 2) + 'px';
      w.style.bottom = 'calc(100% + ' + (t.stack * STACK_STEP) + 'px)';
      if (isScaffold()) addValueBadge(w, n, t.d);
      beamEl.appendChild(w);
      return w;
    });
  }

  /* 정답 순간 목표 칸 자리에서 터지는 미니 팡파레 */
  function miniBurst() {
    var emo = ['✨', '⭐', '🎉', '💫'];
    state.targets.forEach(function (t) {
      var r = t.el.getBoundingClientRect();
      var c = clientToStage(r.left + r.width / 2, r.top + r.height / 2);
      for (var i = 0; i < 10; i++) {
        var s = document.createElement('span');
        s.className = 'burst-p';
        s.textContent = emo[i % emo.length];
        var ang = Math.random() * Math.PI * 2;
        var dist = 80 + Math.random() * 90;
        s.style.setProperty('--dx', Math.cos(ang) * dist + 'px');
        s.style.setProperty('--dy', (Math.sin(ang) * dist - 40) + 'px');
        s.style.left = c.x + 'px';
        s.style.top = c.y + 'px';
        stage.appendChild(s);
        setTimeout(function (el) { return function () { el.remove(); }; }(s), 900);
      }
    });
  }

  function succeed() {
    state.solved = true;
    state.locked = true;
    stopTimer();
    miniBurst();
    state.targets.forEach(function (t) { t.el.classList.add('done'); });
    placeWeightOnTarget(state.problem.answer);
    setTilt(0, true);
    fillBlank(state.problem.answer);
    SFX.correct();

    // 점수 = 문제 단계 × 남은 시간(초)
    var timeLeft = Math.max(1, Math.ceil((state.timerEnd - performance.now()) / 1000));
    var tier = state.qIndex + 1;
    var points = tier * timeLeft;

    state.correctCount++;
    state.results.push(true);
    animateScore(state.score, state.score + points);
    state.score += points;
    renderStars();

    // 점수 상자 통통 효과
    var scoreBox = document.querySelector('.score-box');
    scoreBox.classList.add('bump');
    setTimeout(function () { scoreBox.classList.remove('bump'); }, 550);

    messageEl.innerHTML = '⚖️ 수평이 되었어요! <b>무게×거리</b>가 양쪽 모두 같아요.';
    showFeedback('🎉 정답이에요!', '+' + points + '점 (' + tier + '단계 × ' + timeLeft + '초)', 'good');
    setTimeout(nextQuestion, 1800);
  }

  function fail(n) {
    state.locked = true;
    state.wrongAttempts++;
    SFX.wrong();

    var temps = placeWeightOnTarget(n);
    temps.forEach(function (t) { t.classList.add('temp-wrong'); });
    setTilt(computeTilt(n), false);
    scaleArea.classList.add('shake');

    var side = heavierSideText(n);
    messageEl.innerHTML = side
      ? '❌ 아직 수평이 아니에요! <b>' + side + '</b>이 더 무거워요. 다른 추를 골라 보세요.'
      : '❌ 다시 한번 생각해 보세요!';

    setTimeout(function () {
      scaleArea.classList.remove('shake');
      temps.forEach(function (t) { t.remove(); });
      setTilt(computeTilt(null), false);
      state.locked = false;
    }, 1300);
  }

  function questionTimeout() {
    if (state.solved || state.screen !== 'game') return;
    state.solved = true;
    state.locked = true;
    stopTimer();
    SFX.timeout();

    // 정답을 보여주며 수평이 되는 모습으로 학습 기회 제공
    state.targets.forEach(function (t) { t.el.classList.add('done'); });
    placeWeightOnTarget(state.problem.answer);
    setTilt(0, true);
    fillBlank(state.problem.answer);

    state.results.push(false);
    renderStars();
    messageEl.innerHTML = '⏰ 시간 초과! 정답은 <b>' + state.problem.answer + '</b>이었어요.';
    showFeedback('⏰ 시간 초과!', '정답은 ' + state.problem.answer + ' · 게임이 끝났어요', 'bad');
    setTimeout(endGame, 2600);   // 시간 초과 = 게임 종료
  }

  /* ══════════ 피드백 오버레이 ══════════ */
  function showFeedback(title, sub, kind) {
    feedbackCard.className = 'feedback-card ' + kind;
    feedbackCard.innerHTML = '<div class="fb-title">' + title + '</div>' +
                             '<div class="fb-sub">' + sub + '</div>';
    feedbackOverlay.classList.remove('hidden');
    setTimeout(function () { feedbackOverlay.classList.add('hidden'); }, 1400);
  }

  /* ══════════ 점수 · 진행 표시 ══════════ */
  function animateScore(from, to) {
    var t0 = performance.now(), dur = 600;
    (function step(now) {
      var k = Math.min(1, (now - t0) / dur);
      scoreEl.textContent = Math.round(from + (to - from) * (1 - Math.pow(1 - k, 3)));
      if (k < 1) requestAnimationFrame(step);
    })(t0);
  }

  function renderStars() {
    var html = '';
    for (var i = 0; i < TOTAL_QUESTIONS; i++) {
      if (i < state.results.length) html += state.results[i] ? '⭐' : '<span class="star-miss">☆</span>';
      else html += '<span class="star-todo">☆</span>';
    }
    // 보너스 문제는 🔥로 표시
    if (state.bonus) {
      for (var b = 0; b < BONUS_COUNT; b++) {
        var idx = TOTAL_QUESTIONS + b;
        if (idx < state.results.length) html += state.results[idx] ? '🔥' : '<span class="star-miss">☆</span>';
        else html += '<span class="star-todo">🔥</span>';
      }
    }
    starRowEl.innerHTML = html;
  }

  /* ══════════ 타이머 ══════════ */
  function timeLimitFor(tier) {
    return TIME_BASE - (tier - 1) * TIME_STEP;   // 1단계 100초 → 10단계 55초
  }

  function startTimer() {
    state.timeLimit = timeLimitFor(state.problem.tier);
    state.timerEnd = performance.now() + state.timeLimit * 1000;
    state.lastTickSec = -1;
    state.pausedRemaining = null;
    timerBar.classList.remove('warn', 'danger');
    runTimerLoop();
  }

  function runTimerLoop() {
    cancelAnimationFrame(state.timerRaf);
    (function tick(now) {
      if (state.screen !== 'game' || state.solved) return;
      var left = Math.max(0, state.timerEnd - now);
      var ratio = left / (state.timeLimit * 1000);
      timerBar.style.width = (ratio * 100) + '%';
      timerBar.classList.toggle('warn', ratio < 0.4 && ratio >= 0.17);
      timerBar.classList.toggle('danger', ratio < 0.17);
      var sec = Math.ceil(left / 1000);
      if (sec <= 5 && sec !== state.lastTickSec && sec > 0) { SFX.tick(); state.lastTickSec = sec; }
      if (left <= 0) { questionTimeout(); return; }
      state.timerRaf = requestAnimationFrame(tick);
    })(performance.now());
  }

  function stopTimer() { cancelAnimationFrame(state.timerRaf); }

  /* 게임 방법 팝업이 열려 있는 동안 남은 시간을 보존한다 */
  function pauseTimer() {
    if (state.screen === 'game' && !state.solved && state.pausedRemaining == null) {
      state.pausedRemaining = Math.max(0, state.timerEnd - performance.now());
      stopTimer();
    }
  }

  function resumeTimer() {
    if (state.pausedRemaining != null) {
      state.timerEnd = performance.now() + state.pausedRemaining;
      state.pausedRemaining = null;
      runTimerLoop();
    }
  }

  /* ══════════ 게임 진행 ══════════ */
  function startGame() {
    state.problems = ProblemPool.drawGame(pool);
    state.qIndex = 0;
    state.score = 0;
    state.correctCount = 0;
    state.results = [];
    state.bonus = false;
    state.locked = true;
    state.solved = false;
    scoreEl.textContent = '0';
    showScreen('game');
    // 준비 화면: 큰 시작 버튼을 눌러야 첫 문제와 타이머가 시작된다
    equationEl.innerHTML = '';
    beamEl.innerHTML = '';
    trayEl.innerHTML = '';
    state.targets = [];
    $('sum-left').classList.add('hidden');
    $('sum-right').classList.add('hidden');
    qProgressEl.textContent = '문제 1 / ' + TOTAL_QUESTIONS;
    $('q-grade').textContent = '';
    renderStars();
    timerBar.style.width = '100%';
    messageEl.innerHTML = '준비되면 <b>시작</b> 버튼을 눌러 주세요!';
    $('ready-overlay').classList.remove('hidden');
  }

  function loadQuestion() {
    var p = state.problems[state.qIndex];
    state.problem = p;
    state.solved = false;
    state.locked = false;
    state.wrongAttempts = 0;

    if (state.qIndex >= TOTAL_QUESTIONS) {
      qProgressEl.textContent = '🔥 보너스 ' + (state.qIndex - TOTAL_QUESTIONS + 1) + ' / ' + BONUS_COUNT;
      $('q-grade').textContent = '최고 난도';
    } else {
      qProgressEl.textContent = '문제 ' + (state.qIndex + 1) + ' / ' + TOTAL_QUESTIONS;
      $('q-grade').textContent = ProblemPool.TIER_INFO[p.tier - 1].grade + ' 수준';
    }
    renderStars();

    // 수식 카드를 저울과 부딪히지 않는 모서리에 배치:
    // 무거운(내려가는) 팔 쪽 위 모서리에 두면 올라가는 추와 겹치지 않는다.
    var t0 = torquesWith(null);
    var panel = document.querySelector('.equation-panel');
    panel.classList.toggle('right', t0.R > t0.L);
    var termCount = p.left.length + p.right.length + p.blanks.length;
    panel.classList.toggle('compact', termCount >= 5);

    renderEquation(p);
    renderScale(p);
    renderTray(p);
    if (p.x) {
      messageEl.innerHTML = p.blanks.length > 1
        ? '<b class="mx">x</b>의 값을 구해 보세요! 양쪽 <b class="mx">x</b> 칸에 <b>같은 무게추</b>가 함께 올라가요.'
        : '<b class="mx">x</b>의 값을 구해서 무게추를 <b class="mx">x</b> 칸에 올려 보세요!';
    } else {
      messageEl.innerHTML = '무게추를 끌어서 반짝이는 <b>?</b> 칸에 올려 보세요! <span class="msg-hint">(무게 × 거리를 계산해요)</span>';
    }
    timerBar.style.width = '100%';
    startTimer();
    // 문제 전환 중에 게임 방법 팝업을 열어 둔 경우: 새 문제도 멈춘 채 시작
    if (!$('howto-modal').classList.contains('hidden')) pauseTimer();
  }

  function nextQuestion() {
    state.qIndex++;
    // 기본 10문제를 높은 점수로 완주하면 보너스 도전 제안
    if (state.qIndex === TOTAL_QUESTIONS && !state.bonus) {
      if (state.score >= BONUS_THRESHOLD) { offerBonus(); return; }
      endGame(); return;
    }
    if (state.qIndex >= state.problems.length) endGame();
    else loadQuestion();
  }

  function offerBonus() {
    stopTimer();
    SFX.fanfare();
    $('bonus-overlay').classList.remove('hidden');
  }

  function startBonus() {
    SFX.click();
    $('bonus-overlay').classList.add('hidden');
    state.bonus = true;
    state.problems = state.problems.concat(ProblemPool.drawBonus(BONUS_COUNT));
    loadQuestion();
  }

  function endGame() {
    showScreen('result');
    $('result-score').textContent = state.score;
    var baseCorrect = Math.min(state.correctCount, TOTAL_QUESTIONS);
    var bonusCorrect = Math.max(0, state.correctCount - TOTAL_QUESTIONS);
    $('result-detail').textContent =
      TOTAL_QUESTIONS + '문제 중 ' + baseCorrect + '문제 정답' +
      (bonusCorrect > 0 ? ' · 🔥 보너스 ' + bonusCorrect + '문제 성공!' : '');

    // 최대 점수 = Σ 단계×제한시간 = 3850점
    var rank;
    if (state.score >= 2900) rank = '🏆 수학 천재!';
    else if (state.score >= 1950) rank = '🎓 수학 박사!';
    else if (state.score >= 1050) rank = '🌟 수학 우등생!';
    else if (state.score > 0) rank = '💪 멋진 도전자!';
    else rank = '🍀 다음엔 잘할 수 있어요!';
    $('result-rank').textContent = rank;

    var starCount = state.correctCount === 0 ? 0
      : Math.max(1, Math.round(state.correctCount / TOTAL_QUESTIONS * 5));
    var sHtml = '';
    for (var i = 0; i < 5; i++) {
      sHtml += '<span class="rstar' + (i < starCount ? ' on' : '') + '" style="animation-delay:' + (0.15 * i) + 's">★</span>';
    }
    $('result-stars').innerHTML = sHtml;

    SFX.fanfare();
    Confetti.start($('confetti-canvas'));

    // assets/celebration.mp4 가 있으면 배경 영상으로 재생 (없으면 내장 연출만)
    var video = $('celebration-video');
    video.currentTime = 0;
    video.muted = true;
    video.loop = true;
    video.play().then(function () {
      video.classList.add('visible');
    }).catch(function () { /* 파일 없음/재생 불가 → 내장 연출만 사용 */ });
  }

  function goHome() {
    stopTimer();
    $('howto-modal').classList.add('hidden');
    $('ready-overlay').classList.add('hidden');
    $('bonus-overlay').classList.add('hidden');
    Confetti.stop();
    var video = $('celebration-video');
    video.pause();
    video.classList.remove('visible');
    showScreen('start');
  }

  /* ══════════ 명예의 전당 ══════════
   * 서버(구글 시트, config.js 설정 시)에 저장하고 모든 기기가 공유한다.
   * 서버가 없거나 연결이 안 되면 이 기기(localStorage)에 저장하고,
   * 연결이 돌아오면 밀린 기록(전송 대기열)을 자동으로 올린다. */
  var RANK_KEY = 'gnmc-scale-ranking';
  var PENDING_KEY = 'gnmc-scale-pending';
  var NAME_MAX = 8;
  var BANNED_WORDS = ['시발', '씨발', '병신', '새끼', '존나', '좆', '니미', 'fuck', 'shit', '섹스'];
  var composer = Hangul.create();

  function loadRanking() {
    try { return JSON.parse(localStorage.getItem(RANK_KEY)) || []; }
    catch (e) { return []; }
  }

  function saveRanking(list) {
    localStorage.setItem(RANK_KEY, JSON.stringify(list.slice(0, 50)));
  }

  function addRanking(name, score) {
    var list = loadRanking();
    var entry = { n: name, s: score, d: Date.now() };
    list.push(entry);
    list.sort(function (a, b) { return b.s - a.s || a.d - b.d; });
    saveRanking(list);
    return entry;
  }

  /* 전송 대기열: 서버 전송에 실패한 기록을 보관했다가 재시도 */
  function loadPending() {
    try { return JSON.parse(localStorage.getItem(PENDING_KEY)) || []; }
    catch (e) { return []; }
  }

  function queuePending(entry) {
    var pend = loadPending();
    pend.push(entry);
    // 오프라인이 몇 주씩 이어져도 기록을 잃지 않도록 넉넉하게 보관
    // (예전 한도 30건 때문에 오래된 기록이 서버로 못 가고 사라진 일이 있었음)
    localStorage.setItem(PENDING_KEY, JSON.stringify(pend.slice(-500)));
  }

  /* 밀린 기록 전송 → 보낸 개수를 돌려준다.
   *  - 동시에 두 번 돌지 않게 해 같은 기록이 중복 전송되지 않도록 한다.
   *  - 한 건이라도 실패하면(서버 불통) 나머지는 다음 기회로 미룬다.
   *  - 보내는 동안 새로 쌓인 기록은 지우지 않는다. */
  var flushing = null;
  function flushPending() {
    if (!RemoteRank.enabled) return Promise.resolve(0);
    if (flushing) return flushing;
    var pend = loadPending();
    if (!pend.length) return Promise.resolve(0);
    var sent = [], stop = false;
    var chain = Promise.resolve();
    pend.forEach(function (en) {
      chain = chain.then(function () {
        if (stop) return;
        return RemoteRank.submit(en.n, en.s, en.d).then(function (ok) {
          if (ok) sent.push(en); else stop = true;
        });
      });
    });
    flushing = chain.then(function () {
      var left = loadPending().filter(function (en) {
        return !sent.some(function (x) { return x.n === en.n && x.s === en.s && x.d === en.d; });
      });
      localStorage.setItem(PENDING_KEY, JSON.stringify(left));
      flushing = null;
      return sent.length;
    });
    return flushing;
  }

  /* 같은 이름·같은 점수는 한 번만 (가장 이른 날짜를 남김) 후 점수순 정렬.
   * 전송이 겹쳐 서버에 같은 기록이 두 번 들어간 경우에도 화면에는 한 번만 보이게 한다. */
  function dedupeRanking(list) {
    var byKey = {};
    list.forEach(function (e) {
      var k = e.n + '\u0000' + e.s;
      if (!byKey[k] || e.d < byKey[k].d) byKey[k] = e;
    });
    return Object.keys(byKey).map(function (k) { return byKey[k]; })
      .sort(function (a, b) { return b.s - a.s || a.d - b.d; });
  }

  /* 서버 목록 + 아직 못 보낸 이 기기의 기록 */
  function mergeWithPending(list) {
    return dedupeRanking(list.concat(loadPending()));
  }

  function renderRankingRows(list, highlight) {
    var host = $('ranking-list');
    var top = dedupeRanking(list).slice(0, 10);
    if (!top.length) {
      host.innerHTML = '<li class="rank-empty">아직 기록이 없어요. 첫 번째 주인공이 되어 보세요!</li>';
      return;
    }
    var medals = ['🥇', '🥈', '🥉'];
    var hlDone = false;
    host.innerHTML = top.map(function (e, i) {
      var when = new Date(e.d);
      var dateStr = when.getFullYear() + '.' + (when.getMonth() + 1) + '.' + when.getDate() + '.';
      var isMe = !hlDone && highlight && e.n === highlight.n && e.s === highlight.s;
      if (isMe) hlDone = true;
      return '<li class="rank-row' + (isMe ? ' me' : '') + '">' +
        '<span class="rank-no">' + (medals[i] || (i + 1) + '위') + '</span>' +
        '<span class="rank-name">' + escapeHTML(e.n) + '</span>' +
        '<span class="rank-date">' + dateStr + '</span>' +
        '<span class="rank-score">' + e.s + '점</span></li>';
    }).join('');
  }

  /* highlight: {n, s} — 방금 등록한 내 기록 강조 */
  function showRankingScreen(highlight) {
    Confetti.stop();
    showScreen('ranking');
    var statusEl = $('ranking-status');
    renderRankingRows(loadRanking(), highlight);
    if (!RemoteRank.enabled) { statusEl.textContent = ''; return; }
    statusEl.textContent = '🌐 전체 랭킹을 불러오는 중…';

    function refresh(isRetry) {
      return RemoteRank.fetchTop().then(function (list) {
        if (state.screen !== 'ranking') return;
        if (list) {
          var merged = mergeWithPending(list);
          saveRanking(merged);   // 서버 목록을 이 기기에도 캐시 (오프라인 대비)
          renderRankingRows(merged, highlight);
          statusEl.textContent = '🌐 전체 전시장 랭킹';
        } else if (!isRetry) {
          statusEl.textContent = '📴 서버 연결 안 됨 — 이 기기의 기록만 보여요';
        }
      });
    }

    // 랭킹은 바로 불러오고, 밀린 기록은 뒤에서 보낸 뒤 한 번 더 갱신한다
    // (예전엔 밀린 기록을 다 보낼 때까지 "불러오는 중"에 멈춰 있었음)
    refresh(false);
    flushPending().then(function (sent) { if (sent > 0) refresh(true); });
  }

  function escapeHTML(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  /* ── 닉네임 입력 + 화면 키보드 ── */
  var OSK_PAGES = {
    '한글': [
      ['ㄱ', 'ㄲ', 'ㄴ', 'ㄷ', 'ㄸ', 'ㄹ', 'ㅁ', 'ㅂ', 'ㅃ', 'ㅅ'],
      ['ㅆ', 'ㅇ', 'ㅈ', 'ㅉ', 'ㅊ', 'ㅋ', 'ㅌ', 'ㅍ', 'ㅎ'],
      ['ㅏ', 'ㅐ', 'ㅑ', 'ㅒ', 'ㅓ', 'ㅔ', 'ㅕ', 'ㅖ', 'ㅗ', 'ㅛ'],
      ['ㅜ', 'ㅠ', 'ㅡ', 'ㅣ', '⌫']
    ],
    'ABC': [
      'ABCDEFGHIJ'.split(''),
      'KLMNOPQRS'.split(''),
      'TUVWXYZ'.split('').concat(['⌫'])
    ],
    '123': [
      '1234567890'.split(''),
      ['⭐', '🌙', '❤', '😀', '🐥', '⚖', '⌫']
    ]
  };

  function renderOSK(pageName) {
    var host = $('osk');
    host.innerHTML = '';
    OSK_PAGES[pageName].forEach(function (row) {
      var rowEl = document.createElement('div');
      rowEl.className = 'osk-row';
      row.forEach(function (key) {
        var b = document.createElement('button');
        b.className = 'osk-key' + (key === '⌫' ? ' osk-back' : '');
        b.textContent = key;
        b.addEventListener('click', function () { onOSKKey(key); });
        rowEl.appendChild(b);
      });
      host.appendChild(rowEl);
    });
    document.querySelectorAll('.osk-tab').forEach(function (t) {
      t.classList.toggle('active', t.dataset.page === pageName);
    });
  }

  function onOSKKey(key) {
    SFX.click();
    if (key === '⌫') composer.backspace();
    else if (composer.length() < NAME_MAX) composer.input(key);
    $('name-display').textContent = composer.text();
  }

  function showNameEntry() {
    Confetti.stop();
    composer.reset();
    $('name-display').textContent = '';
    $('name-warn').classList.add('hidden');
    $('name-score').textContent = state.score;
    renderOSK('한글');
    showScreen('name');
  }

  function nameWarn(msg) {
    $('name-warn').textContent = msg;
    $('name-warn').classList.remove('hidden');
    $('name-display').parentElement.classList.remove('need');
    void $('name-display').parentElement.offsetWidth;   // 애니메이션 재시작
    $('name-display').parentElement.classList.add('need');
    SFX.wrong();
  }

  function submitName() {
    var name = composer.text().trim();
    if (!name) { nameWarn('이름을 입력해 주세요!'); return; }
    var lower = name.toLowerCase();
    var banned = BANNED_WORDS.some(function (w) { return lower.indexOf(w) >= 0; });
    if (banned) { nameWarn('그 이름은 사용할 수 없어요. 다른 이름을 골라 주세요!'); return; }
    SFX.correct();
    var entry = addRanking(name, state.score);
    // 서버 사용 시: 전송 대기열에 넣으면 랭킹 화면 진입 시 flushPending이 올린다
    if (RemoteRank.enabled) queuePending({ n: entry.n, s: entry.s, d: entry.d });
    showRankingScreen({ n: entry.n, s: entry.s });
  }

  document.querySelectorAll('.osk-tab').forEach(function (t) {
    t.addEventListener('click', function () { SFX.click(); renderOSK(t.dataset.page); });
  });
  $('btn-rank-entry').addEventListener('click', function () { SFX.click(); showNameEntry(); });
  $('btn-name-ok').addEventListener('click', submitName);
  $('btn-name-skip').addEventListener('click', function () { SFX.click(); showRankingScreen(null); });
  $('btn-hall').addEventListener('click', function () { SFX.unlock(); SFX.click(); showRankingScreen(null); });
  $('btn-rank-restart').addEventListener('click', function () { SFX.click(); startGame(); });
  $('btn-rank-home').addEventListener('click', function () { SFX.click(); goHome(); });

  /* ══════════ 게임 방법 팝업 ══════════ */
  var howtoModal = $('howto-modal');

  function openHowto() {
    SFX.unlock();
    SFX.click();
    pauseTimer();
    howtoModal.classList.remove('hidden');
  }

  function closeHowto() {
    SFX.click();
    howtoModal.classList.add('hidden');
    resumeTimer();
  }

  $('btn-howto-start').addEventListener('click', openHowto);
  $('btn-howto-game').addEventListener('click', openHowto);
  $('btn-howto-close').addEventListener('click', closeHowto);
  howtoModal.addEventListener('click', function (e) {
    if (e.target === howtoModal) closeHowto();   // 바깥(배경) 터치로도 닫기
  });

  /* ══════════ 버튼 ══════════ */
  $('btn-start').addEventListener('click', function () { SFX.unlock(); SFX.click(); startGame(); });
  $('btn-ready').addEventListener('click', function () {
    SFX.unlock();
    SFX.click();
    $('ready-overlay').classList.add('hidden');
    loadQuestion();
  });
  $('btn-bonus-go').addEventListener('click', startBonus);
  $('btn-bonus-skip').addEventListener('click', function () {
    SFX.click();
    $('bonus-overlay').classList.add('hidden');
    endGame();
  });
  $('btn-restart').addEventListener('click', function () { SFX.click(); Confetti.stop(); startGame(); });
  $('btn-quit').addEventListener('click', function () { SFX.click(); goHome(); });
  $('btn-mute').addEventListener('click', function () {
    var m = SFX.toggleMute();
    $('btn-mute').textContent = m ? '🔇' : '🔊';
    if (!m) SFX.click();
  });
  $('btn-mute').textContent = SFX.isMuted() ? '🔇' : '🔊';

  /* ══════════ 관리자 비밀 종료: 오른쪽 위 모서리 5번 연속 터치 ══════════
   * 설치판(키오스크)에서 창 닫기 버튼이 없으므로, 화면 오른쪽 위 빈 영역
   * (160×160, 버튼 제외)을 2.5초 안에 5번 두드리면 앱을 종료한다.
   * 브라우저에서 열었을 때는 아무 일도 하지 않는다. */
  var QUIT_ZONE = 160, QUIT_TAPS = 5, QUIT_WINDOW_MS = 2500;
  var quitTaps = [];

  function requestKioskQuit() {
    state.quitRequested = true;
    if (location.protocol !== 'app:') return;        // 설치판이 아니면 무시
    window.close();                                    // Electron: 창 닫힘 → 앱 종료
    setTimeout(function () { location.href = '__quit'; }, 300);   // 예비 경로
  }

  document.addEventListener('pointerdown', function (e) {
    if (e.target.closest('button')) return;
    var p = clientToStage(e.clientX, e.clientY);
    var inZone = p.x >= stage.offsetWidth - QUIT_ZONE && p.y <= QUIT_ZONE;
    if (!inZone) { quitTaps = []; return; }
    var now = Date.now();
    quitTaps = quitTaps.filter(function (t) { return now - t < QUIT_WINDOW_MS; });
    quitTaps.push(now);
    if (quitTaps.length >= QUIT_TAPS) { quitTaps = []; requestKioskQuit(); }
  }, true);

  /* ══════════ 설치판 버전 표시 (시작 화면 구석) ══════════
   * 어떤 버전이 돌고 있는지 바로 알 수 있도록. 브라우저에서는 표시하지 않는다. */
  if (location.protocol === 'app:') {
    // 9월(v1.0.0) 설치판은 __version 을 몰라 404 를 준다 → 그때는 표시하지 않음
    fetch('__version').then(function (r) { if (!r.ok) throw new Error(); return r.text(); }).then(function (t) {
      var el = document.createElement('div');
      el.className = 'build-stamp';
      el.textContent = t;
      $('screen-start').appendChild(el);
    }).catch(function () {});
  }

  /* ══════════ 디자인 교체 슬롯 감지 ══════════
   * assets/ui/ 에 이미지가 있으면 body 클래스로 스킨을 켠다.
   * (규격: docs/디자인_가이드.md) */
  [
    ['assets/ui/bg-start.png', 'skin-bg-start'],
    ['assets/ui/bg-game.png', 'skin-bg-game'],
    ['assets/ui/bg-result.png', 'skin-bg-result'],
    ['assets/ui/title.png', 'skin-title'],
    ['assets/ui/beam.png', 'skin-beam'],
    ['assets/ui/stand.png', 'skin-stand'],
    ['assets/ui/tray.png', 'skin-tray']
    // 시작 화면 안내 카드(howto-1~3.png)는 카드의 img onload 로 개별 적용된다
  ].forEach(function (pair) {
    var im = new Image();
    im.onload = function () { document.body.classList.add(pair[1]); };
    im.src = pair[0];
  });

  /* ══════════ 전시(키오스크) 대응 ══════════ */
  // 방치 시 시작화면 복귀
  document.addEventListener('pointerdown', function () { lastInputAt = Date.now(); }, true);
  setInterval(function () {
    if (state.screen !== 'start' && Date.now() - lastInputAt > IDLE_LIMIT_MS) goHome();
  }, 5000);

  // 롱프레스 메뉴·더블탭 확대·드래그 선택 차단
  document.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  document.addEventListener('dblclick', function (e) { e.preventDefault(); });
  document.addEventListener('gesturestart', function (e) { e.preventDefault(); });

  showScreen('start');

  // 점검·테스트용 (콘솔에서 상태 확인)
  window.GameDebug = { state: state, pool: pool };
})();
