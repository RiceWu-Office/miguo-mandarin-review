(() => {
  const STORAGE_KEY = "miguo_g1_mandarin_progress_v1";
  const DEFAULT_TIMER_SECONDS = 20 * 60;

  const state = {
    currentLessonId: null,
    currentTab: "summary",
    zhuyinOn: true,
    soundOn: true,
    progress: loadProgress(),
    // 閃卡狀態
    fcList: [],
    fcIndex: 0,
    fcFilterReview: false,
    // 測驗狀態
    quizQuestions: [],
    quizIndex: 0,
    quizScore: 0,
    quizAnswered: false,
    quizWrongList: [],
    // 專項特訓狀態（zhuyin | radical | vocab）
    drillMode: "zhuyin",
    drillScope: "all",
    drillQuestions: [],
    drillIndex: 0,
    drillScore: 0,
    drillAnswered: false,
    drillWrongList: [],
    // 計時器
    timerRemaining: DEFAULT_TIMER_SECONDS,
    timerRunning: false,
    timerHandle: null
  };

  const $ = (sel) => document.querySelector(sel);
  const homeView = $("#homeView");
  const lessonView = $("#lessonView");
  const drillView = $("#drillView");
  const dayGrid = $("#dayGrid");
  const zhuyinToggleBtn = $("#zhuyinToggleBtn");
  const soundToggleBtn = $("#soundToggleBtn");
  const timerDisplay = $("#timerDisplay");
  const timerToggleBtn = $("#timerToggleBtn");
  const timerResetBtn = $("#timerResetBtn");

  // --- 本機進度儲存 ---
  function loadProgress() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  }

  function saveProgress() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state.progress));
    } catch {
      // ignore
    }
  }

  function getLessonProgress(lessonId) {
    if (!state.progress[lessonId]) {
      state.progress[lessonId] = {
        summaryDone: false,
        flashcardsDone: false,
        quizBest: null,
        stars: 0,
        cardStatus: {}
      };
    }
    return state.progress[lessonId];
  }

  // --- 注音解析渲染（台灣國小教科書右側直式注音） ---
  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function buildZhuyinHtml(ch, rawZy) {
    let zy = rawZy.trim();
    const isLight = zy.startsWith("˙");
    if (isLight) zy = zy.slice(1);

    let tone = "";
    const last = zy.slice(-1);
    if (["ˊ", "ˇ", "ˋ"].includes(last)) {
      tone = last;
      zy = zy.slice(0, -1);
    }

    const syms = Array.from(zy)
      .map((s) => `<span>${escapeHtml(s)}</span>`)
      .join("");

    const lightHtml = isLight ? `<span class="zy-light">˙</span>` : "";
    const toneHtml = tone ? `<span class="zy-tone">${tone}</span>` : "";

    return `<span class="zy"><span class="zy-ch">${escapeHtml(ch)}</span><span class="zy-ph"><span class="zy-col">${lightHtml}${syms}</span>${toneHtml}</span></span>`;
  }

  function annotatePlainSegment(segment, skipSet) {
    const dict = window.ZHUYIN_DICT || {};
    let out = "";
    for (const ch of segment) {
      if (ch >= "\u4e00" && ch <= "\u9fff" && dict[ch] && (!skipSet || !skipSet.has(ch))) {
        out += buildZhuyinHtml(ch, dict[ch]);
      } else {
        out += escapeHtml(ch);
      }
    }
    return out;
  }

  function renderZhuyinText(text, opts = {}) {
    if (!text) return "";
    const skipSet = opts.skipChars ? new Set(Array.from(opts.skipChars)) : null;

    const placeholders = [];
    const safe = String(text)
      .replace(/<br\s*\/?>/gi, () => {
        placeholders.push("<br/>");
        return `__PH_${placeholders.length - 1}__`;
      })
      .replace(/<\/?strong>/gi, (m) => {
        placeholders.push(m);
        return `__PH_${placeholders.length - 1}__`;
      });

    let html = "";
    const re = /(.)\(([ㄅ-ㄩˊˇˋ˙]+)\)/g;
    let lastIndex = 0;
    let match;
    while ((match = re.exec(safe)) !== null) {
      if (match.index > lastIndex) {
        html += annotatePlainSegment(safe.slice(lastIndex, match.index), skipSet);
      }
      if (skipSet && skipSet.has(match[1])) {
        html += escapeHtml(match[1]);
      } else {
        html += buildZhuyinHtml(match[1], match[2]);
      }
      lastIndex = re.lastIndex;
    }
    if (lastIndex < safe.length) {
      html += annotatePlainSegment(safe.slice(lastIndex), skipSet);
    }

    return html.replace(/__PH_(\d+)__/g, (_, i) => placeholders[Number(i)]);
  }

  function annotateStaticElements(selectorList) {
    selectorList.forEach((sel) => {
      document.querySelectorAll(sel).forEach((el) => {
        if (el.dataset.zyDone === "1") return;
        const raw = el.textContent;
        if (!raw || !/[\u4e00-\u9fff]/.test(raw)) return;
        el.innerHTML = renderZhuyinText(raw);
        el.dataset.zyDone = "1";
      });
    });
  }

  // --- Web Audio 柔和音效 ---
  let audioCtx = null;
  function getAudioCtx() {
    if (!audioCtx && (window.AudioContext || window.webkitAudioContext)) {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
    }
    return audioCtx;
  }

  function playTone(freq, duration = 0.14, type = "sine", delay = 0, vol = 0.12) {
    if (!state.soundOn) return;
    const ctx = getAudioCtx();
    if (!ctx) return;
    if (ctx.state === "suspended") ctx.resume().catch(() => {});
    const now = ctx.currentTime + delay;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.001, now);
    gain.gain.exponentialRampToValueAtTime(vol, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + duration + 0.02);
  }

  function playCorrectSfx() {
    playTone(523.25, 0.13, "triangle", 0, 0.14);
    playTone(659.25, 0.13, "triangle", 0.08, 0.14);
    playTone(783.99, 0.24, "triangle", 0.16, 0.14);
  }

  function playWrongSfx() {
    playTone(280, 0.16, "sine", 0, 0.12);
    playTone(230, 0.22, "sine", 0.11, 0.11);
  }

  function playFlipSfx() {
    playTone(460, 0.07, "sine", 0, 0.07);
  }

  function playFinishSfx() {
    playTone(523.25, 0.15, "triangle", 0, 0.13);
    playTone(659.25, 0.15, "triangle", 0.1, 0.13);
    playTone(783.99, 0.15, "triangle", 0.2, 0.13);
    playTone(1046.5, 0.35, "triangle", 0.3, 0.15);
  }

  // --- TTS 語音朗讀 ---
  function speak(text) {
    if (!("speechSynthesis" in window)) return;
    window.speechSynthesis.cancel();
    const clean = String(text)
      .replace(/<[^>]+>/g, "")
      .replace(/\([^)]+\)/g, "")
      .replace(/[　\s]+/g, " ")
      .trim();
    if (!clean) return;
    const utter = new SpeechSynthesisUtterance(clean);
    utter.lang = "zh-TW";
    utter.rate = 0.85;
    utter.pitch = 1.05;
    window.speechSynthesis.speak(utter);
  }

  // --- 彩帶慶祝 ---
  function launchConfetti() {
    const layer = $("#confettiLayer");
    const colors = ["#c84b1e", "#c98600", "#1f6b52", "#1f5487", "#9e2835"];
    for (let i = 0; i < 32; i++) {
      const piece = document.createElement("div");
      piece.className = "confetti-piece";
      piece.style.left = `${Math.random() * 100}%`;
      piece.style.background = colors[i % colors.length];
      piece.style.animationDelay = `${Math.random() * 0.35}s`;
      piece.style.animationDuration = `${1.4 + Math.random() * 0.9}s`;
      piece.style.transform = `rotate(${Math.random() * 360}deg)`;
      layer.appendChild(piece);
      setTimeout(() => piece.remove(), 2500);
    }
  }

  // --- 20 分鐘計時器 ---
  function updateTimerDisplay() {
    const m = String(Math.floor(state.timerRemaining / 60)).padStart(2, "0");
    const s = String(state.timerRemaining % 60).padStart(2, "0");
    timerDisplay.textContent = `${m}:${s}`;
  }

  function toggleTimer() {
    if (state.timerRunning) {
      clearInterval(state.timerHandle);
      state.timerRunning = false;
      timerToggleBtn.textContent = "繼續";
      return;
    }
    if (state.timerRemaining <= 0) state.timerRemaining = DEFAULT_TIMER_SECONDS;
    state.timerRunning = true;
    timerToggleBtn.textContent = "暫停";
    state.timerHandle = setInterval(() => {
      state.timerRemaining -= 1;
      if (state.timerRemaining <= 0) {
        state.timerRemaining = 0;
        clearInterval(state.timerHandle);
        state.timerRunning = false;
        timerToggleBtn.textContent = "開始";
        playFinishSfx();
      }
      updateTimerDisplay();
    }, 1000);
  }

  function resetTimer() {
    clearInterval(state.timerHandle);
    state.timerRunning = false;
    state.timerRemaining = DEFAULT_TIMER_SECONDS;
    timerToggleBtn.textContent = "開始";
    updateTimerDisplay();
  }

  // --- 找出今日建議練習的單元（第一個未完成的單元，全部完成則選第一課） ---
  function getTodayLesson() {
    for (const lesson of window.LESSONS_DATA) {
      const p = getLessonProgress(lesson.id);
      const isComplete = p.summaryDone && p.flashcardsDone && p.stars > 0;
      if (!isComplete) return lesson;
    }
    return window.LESSONS_DATA[0];
  }

  // --- 首頁渲染 ---
  function renderHome() {
    homeView.classList.add("active");
    lessonView.classList.remove("active");
    drillView.classList.remove("active");
    state.currentLessonId = null;

    // 1. 渲染 Spotlight 今日工作台
    const today = getTodayLesson();
    $("#spotlightTitle").innerHTML = renderZhuyinText(`今天練${today.lessonNo}《${today.title}》`);
    $("#todayDayLabel").innerHTML = renderZhuyinText(`第 ${today.day} 天 · ${today.minutes} 分鐘`);
    $("#todayPagesLabel").innerHTML = renderZhuyinText(today.pages);
    $("#todayPlanLine").innerHTML = renderZhuyinText("課文 6 分鐘 · 閃卡 7 分鐘 · 測驗 7 分鐘（點生字可聽發音）");

    const specimenRow = $("#todaySpecimenRow");
    specimenRow.innerHTML = "";
    today.chars.slice(0, 4).forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "specimen-box";
      btn.innerHTML = `
        <span class="specimen-main">${buildZhuyinHtml(c.ch, c.zy)}</span>
        <span class="specimen-rad">${renderZhuyinText(c.radical)}</span>
      `;
      btn.addEventListener("click", () => {
        playFlipSfx();
        speak(`${c.ch}，${c.radical}，${(c.words[0] || "").replace(/\([^)]+\)/g, "")}`);
      });
      specimenRow.appendChild(btn);
    });

    $("#startTodayBtn").onclick = () => openLesson(today.id, "summary");
    $("#startTodayQuizBtn").onclick = () => openLesson(today.id, "quiz");

    // 2. 渲染 6 天進度目錄
    let completedDays = 0;
    let totalStars = 0;

    dayGrid.innerHTML = "";
    window.LESSONS_DATA.forEach((lesson) => {
      const p = getLessonProgress(lesson.id);
      const isComplete = p.summaryDone && p.flashcardsDone && p.stars > 0;
      if (isComplete) completedDays += 1;
      totalStars += p.stars || 0;

      const starsStr = "★".repeat(p.stars || 0) + "☆".repeat(3 - (p.stars || 0));
      const sampleCharsHtml = lesson.chars
        .slice(0, 6)
        .map((c) => buildZhuyinHtml(c.ch, c.zy))
        .join("");

      const card = document.createElement("button");
      card.type = "button";
      card.className = "day-card";
      card.style.setProperty("--card-accent", lesson.accent);
      card.innerHTML = `
        <div class="day-card-top">
          <span class="day-num-label">${renderZhuyinText(`第 ${lesson.day} 天 · ${lesson.chars.length} 個生字`)}</span>
          <span class="day-stars" aria-label="${p.stars || 0} 顆星">${starsStr}</span>
        </div>
        <h3>${renderZhuyinText(lesson.lessonNo)}《${renderZhuyinText(lesson.title)}》</h3>
        <div class="day-sample-chars">${sampleCharsHtml}</div>
        <div class="day-card-footer">
          <div class="day-badges">
            <span class="mini-badge ${p.summaryDone ? "done" : ""}">${p.summaryDone ? "✓" : "○"} ${renderZhuyinText("課文")}</span>
            <span class="mini-badge ${p.flashcardsDone ? "done" : ""}">${p.flashcardsDone ? "✓" : "○"} ${renderZhuyinText("閃卡")}</span>
            <span class="mini-badge ${p.stars > 0 ? "done" : ""}">${p.stars > 0 ? "✓" : "○"} ${renderZhuyinText("測驗")}</span>
          </div>
          <span class="day-open-label">${renderZhuyinText(isComplete ? "再複習" : "進入單元")}</span>
        </div>
      `;
      card.addEventListener("click", () => openLesson(lesson.id, "summary"));
      dayGrid.appendChild(card);
    });

    $("#overallStatusText").innerHTML = renderZhuyinText(`完成 ${completedDays} / ${window.LESSONS_DATA.length} 天`);
    $("#overallStarsText").innerHTML = renderZhuyinText(`${totalStars} / ${window.LESSONS_DATA.length * 3} 顆星`);
    const pct = Math.round((totalStars / (window.LESSONS_DATA.length * 3)) * 100);
    $("#overallProgressFill").style.width = `${pct}%`;
  }

  // --- 進入單課 ---
  function getCurrentLesson() {
    return window.LESSONS_DATA.find((l) => l.id === state.currentLessonId);
  }

  function openLesson(lessonId, tab = "summary") {
    state.currentLessonId = lessonId;
    const lesson = getCurrentLesson();
    if (!lesson) return;

    homeView.classList.remove("active");
    drillView.classList.remove("active");
    lessonView.classList.add("active");
    window.scrollTo({ top: 0, behavior: "smooth" });

    $("#lessonDayBadge").innerHTML = renderZhuyinText(`第 ${lesson.day} 天`);
    $("#lessonDayBadge").style.background = "#c84b1e";
    $("#lessonTitle").innerHTML = `${renderZhuyinText(lesson.lessonNo)}《${renderZhuyinText(lesson.title)}》`;
    $("#lessonAuthor").innerHTML = `${renderZhuyinText(lesson.author)} · ${renderZhuyinText(lesson.pages)}`;

    renderSummary(lesson);
    initFlashcards(lesson);
    initQuiz(lesson, lesson.quiz);
    updateStepChecks(lesson.id);
    switchTab(tab);
  }

  function updateStepChecks(lessonId) {
    const p = getLessonProgress(lessonId);
    const map = [
      ["summary", p.summaryDone, "#checkSummary"],
      ["flashcards", p.flashcardsDone, "#checkFlashcards"],
      ["quiz", p.stars > 0, "#checkQuiz"]
    ];
    map.forEach(([tabName, done, sel]) => {
      const btn = document.querySelector(`.step-tab[data-tab="${tabName}"]`);
      const icon = $(sel);
      btn.classList.toggle("done", Boolean(done));
      icon.textContent = done ? "✓" : "○";
    });
  }

  function switchTab(tab) {
    state.currentTab = tab;
    document.querySelectorAll(".step-tab").forEach((btn) => {
      const active = btn.dataset.tab === tab;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-selected", String(active));
    });
    $("#panelSummary").classList.toggle("active", tab === "summary");
    $("#panelFlashcards").classList.toggle("active", tab === "flashcards");
    $("#panelQuiz").classList.toggle("active", tab === "quiz");
  }

  // --- 步驟 1：重點整理 ---
  function renderSummary(lesson) {
    $("#lessonTextBody").innerHTML = lesson.poemLines
      .map((line) => `<p class="poem-line">${renderZhuyinText(line)}</p>`)
      .join("");

    const evo = lesson.discovery.evolution;
    const extra = lesson.discovery.extra;
    $("#lessonDiscoveryBody").innerHTML = `
      <div class="discovery-box">
        <strong class="label">${renderZhuyinText(`${evo.title}：${evo.char}`)}</strong>
        <div class="evo-chain">${evo.steps.map((s) => `<span>${renderZhuyinText(s)}</span>`).join(" → ")}</div>
        <div style="margin-top:6px;">${renderZhuyinText(evo.note)}</div>
      </div>
      <div class="discovery-box warm">
        <strong class="label">${renderZhuyinText(extra.title)}</strong>
        <div>${renderZhuyinText(extra.content)}</div>
      </div>
    `;

    const charGrid = $("#charGrid");
    charGrid.innerHTML = "";
    lesson.chars.forEach((c) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "char-tile";
      btn.innerHTML = `
        ${buildZhuyinHtml(c.ch, c.zy)}
        <span class="char-meta">${renderZhuyinText(c.radical)} · ${escapeHtml(c.strokes)}</span>
        <span class="char-word">${renderZhuyinText(c.words[0] || "")}</span>
      `;
      btn.addEventListener("click", () => {
        playFlipSfx();
        speak(`${c.ch}。${(c.words[0] || "").replace(/\([^)]+\)/g, "")}`);
      });
      charGrid.appendChild(btn);
    });

    $("#writingTipBanner").innerHTML = renderZhuyinText(lesson.writingTip);

    $("#vocabPracticeBody").innerHTML = lesson.vocabBlocks
      .map(
        (b) => `
        <div class="info-item">
          <div class="info-item-title">${renderZhuyinText(b.title)}</div>
          <div>${renderZhuyinText(b.text)}</div>
        </div>`
      )
      .join("");

    $("#sentenceBody").innerHTML = lesson.sentences
      .map(
        (s) => `
        <div class="info-item">
          <div class="info-item-title">${renderZhuyinText(s.title)}</div>
          <div>${renderZhuyinText(s.text)}</div>
        </div>`
      )
      .join("");
  }

  // --- 步驟 2：互動閃卡 ---
  function initFlashcards(lesson) {
    state.fcFilterReview = false;
    $("#fcFilterBtn").classList.remove("active");
    state.fcList = lesson.chars.map((c) => ({ ...c }));
    state.fcIndex = 0;
    renderFlashcard();
  }

  function getVisibleFlashcards() {
    const lesson = getCurrentLesson();
    const p = getLessonProgress(lesson.id);
    if (!state.fcFilterReview) return state.fcList;
    return state.fcList.filter((c) => p.cardStatus[c.ch] !== "known");
  }

  function renderFlashcard() {
    const lesson = getCurrentLesson();
    if (!lesson) return;
    const p = getLessonProgress(lesson.id);
    const knownCount = lesson.chars.filter((c) => p.cardStatus[c.ch] === "known").length;
    const reviewCount = lesson.chars.filter((c) => p.cardStatus[c.ch] === "review").length;

    $("#fcKnownText").innerHTML = renderZhuyinText(`已會 ${knownCount} 張`);
    $("#fcReviewText").innerHTML = renderZhuyinText(`再練 ${reviewCount} 張`);

    const visible = getVisibleFlashcards();
    const cardEl = $("#flashcard");
    cardEl.classList.remove("flipped");

    if (visible.length === 0) {
      $("#fcCountText").innerHTML = renderZhuyinText("全部熟練囉！");
      $("#fcFrontLabel").innerHTML = renderZhuyinText("太棒了");
      $("#fcMainChar").innerHTML = `<span class="zy-ch" style="font-size:64px">★</span>`;
      $("#fcBackHead").innerHTML = renderZhuyinText("全部已會！");
      $("#fcMetaChips").innerHTML = "";
      $("#fcWords").innerHTML = renderZhuyinText("可以直接去闖關測驗！");
      $("#fcNote").innerHTML = "";
      return;
    }

    if (state.fcIndex >= visible.length) state.fcIndex = 0;
    if (state.fcIndex < 0) state.fcIndex = visible.length - 1;

    const card = visible[state.fcIndex];
    const status = p.cardStatus[card.ch];
    $("#fcCountText").innerHTML = renderZhuyinText(`第 ${state.fcIndex + 1} / ${visible.length} 張`);
    $("#fcFrontLabel").innerHTML = renderZhuyinText(
      status === "known" ? "已會" : status === "review" ? "再練" : "生字卡"
    );

    $("#fcMainChar").innerHTML = buildZhuyinHtml(card.ch, card.zy);
    $("#fcBackHead").innerHTML = buildZhuyinHtml(card.ch, card.zy);
    $("#fcMetaChips").innerHTML = `
      <span class="fc-meta-chip">${renderZhuyinText(`部首：${card.radical}`)}</span>
      <span class="fc-meta-chip">${renderZhuyinText(`筆畫：${card.strokes}`)}</span>
    `;
    $("#fcWords").innerHTML = card.words.map((w) => renderZhuyinText(w)).join("　");
    $("#fcNote").innerHTML = renderZhuyinText(card.note);
  }

  function markCurrentCard(status) {
    const lesson = getCurrentLesson();
    const visible = getVisibleFlashcards();
    if (!lesson || visible.length === 0) return;
    const card = visible[state.fcIndex];
    const p = getLessonProgress(lesson.id);
    p.cardStatus[card.ch] = status;

    const seenCount = Object.keys(p.cardStatus).length;
    if (seenCount >= Math.min(3, lesson.chars.length)) {
      p.flashcardsDone = true;
    }
    saveProgress();
    updateStepChecks(lesson.id);

    if (status === "known") playCorrectSfx();
    else playFlipSfx();

    state.fcIndex += 1;
    renderFlashcard();
  }

  // --- 步驟 3：闖關小測驗 ---
  function initQuiz(lesson, questions) {
    state.quizQuestions = questions.slice();
    state.quizIndex = 0;
    state.quizScore = 0;
    state.quizAnswered = false;
    state.quizWrongList = [];
    renderQuiz();
  }

  function renderQuiz() {
    const lesson = getCurrentLesson();
    const container = $("#quizContainer");
    if (!lesson) return;

    const total = state.quizQuestions.length;
    if (state.quizIndex >= total) {
      const ratio = total > 0 ? state.quizScore / total : 0;
      const earnedStars = ratio === 1 ? 3 : ratio >= 0.66 ? 2 : 1;
      const p = getLessonProgress(lesson.id);
      if (state.quizQuestions.length === lesson.quiz.length) {
        if (p.quizBest === null || state.quizScore > p.quizBest) p.quizBest = state.quizScore;
        if (earnedStars > (p.stars || 0)) p.stars = earnedStars;
        saveProgress();
        updateStepChecks(lesson.id);
      }

      playFinishSfx();
      if (earnedStars >= 2) launchConfetti();

      const msg =
        earnedStars === 3
          ? "太厲害了！每一題都答對，拿到滿分 3 顆星！"
          : earnedStars === 2
          ? "表現很棒喔！再練一下錯題就能拿 3 顆星！"
          : "加油！先回閃卡看看，再挑戰一次吧！";

      container.innerHTML = `
        <div class="quiz-result">
          <div class="result-stars">${"★".repeat(earnedStars)}${"☆".repeat(3 - earnedStars)}</div>
          <h2>${renderZhuyinText(`答對 ${state.quizScore} / ${total} 題`)}</h2>
          <p>${renderZhuyinText(msg)}</p>
          <div class="result-actions">
            ${
              state.quizWrongList.length > 0
                ? `<button class="ts-button" id="retryWrongBtn" type="button">${renderZhuyinText(`重練錯題（${state.quizWrongList.length} 題）`)}</button>`
                : ""
            }
            <button class="subtle-btn" id="retryAllBtn" type="button">${renderZhuyinText("再測一次")}</button>
            <button class="subtle-btn" id="resultHomeBtn" type="button">${renderZhuyinText("回首頁")}</button>
          </div>
        </div>
      `;

      const retryWrongBtn = $("#retryWrongBtn");
      if (retryWrongBtn) {
        retryWrongBtn.addEventListener("click", () => initQuiz(lesson, state.quizWrongList));
      }
      $("#retryAllBtn").addEventListener("click", () => initQuiz(lesson, lesson.quiz));
      $("#resultHomeBtn").addEventListener("click", renderHome);
      return;
    }

    const q = state.quizQuestions[state.quizIndex];
    const pct = Math.round((state.quizIndex / total) * 100);
    const labels = ["A", "B", "C", "D"];

    let qSkipChars = "";
    if (q.type.includes("注音") || q.type.includes("破音")) {
      const quoted = q.question.match(/「([^」]+)」/g);
      if (quoted && quoted.length > 0) {
        const lastQ = quoted[quoted.length - 1].replace(/[「」]/g, "");
        if (lastQ.length === 1) qSkipChars = lastQ;
      }
    }

    container.innerHTML = `
      <div class="quiz-top">
        <span>${renderZhuyinText(`第 ${state.quizIndex + 1} / ${total} 題`)}</span>
        <span>${renderZhuyinText(`目前答對：${state.quizScore} 題`)}</span>
      </div>
      <div class="quiz-progress-track">
        <div class="quiz-progress-fill" style="width:${pct}%"></div>
      </div>
      <span class="quiz-type-badge">${renderZhuyinText(q.type)}</span>
      <h2 class="quiz-question">${renderZhuyinText(q.question, { skipChars: qSkipChars })}</h2>
      <div class="quiz-options" id="quizOptions">
        ${q.options
          .map(
            (opt, idx) => `
          <button class="quiz-option" type="button" data-idx="${idx}">
            <span class="opt-label">${labels[idx]}</span>
            <span>${renderZhuyinText(opt)}</span>
          </button>`
          )
          .join("")}
      </div>
      <div id="quizFeedbackWrap"></div>
    `;

    container.querySelectorAll(".quiz-option").forEach((btn) => {
      btn.addEventListener("click", () => handleQuizAnswer(Number(btn.dataset.idx)));
    });
  }

  function handleQuizAnswer(selectedIdx) {
    if (state.quizAnswered) return;
    state.quizAnswered = true;

    const q = state.quizQuestions[state.quizIndex];
    const isCorrect = selectedIdx === q.answer;
    if (isCorrect) {
      state.quizScore += 1;
      playCorrectSfx();
    } else {
      state.quizWrongList.push(q);
      playWrongSfx();
    }

    const opts = $("#quizOptions").querySelectorAll(".quiz-option");
    opts.forEach((btn, idx) => {
      btn.disabled = true;
      if (idx === q.answer) btn.classList.add("correct");
      else if (idx === selectedIdx && !isCorrect) btn.classList.add("wrong");
    });

    $("#quizFeedbackWrap").innerHTML = `
      <div class="quiz-feedback ${isCorrect ? "correct" : "wrong"}">
        <div>${renderZhuyinText(isCorrect ? "答對了！真聰明！" : "差一點點！一起看解析：")}</div>
        <div style="margin-top:6px;font-weight:700;">${renderZhuyinText(q.explain)}</div>
      </div>
      <div class="quiz-next-wrap">
        <button class="ts-button" id="nextQuestionBtn" type="button">
          ${renderZhuyinText(state.quizIndex + 1 >= state.quizQuestions.length ? "看成績" : "下一題")}
        </button>
      </div>
    `;

    $("#nextQuestionBtn").addEventListener("click", () => {
      state.quizIndex += 1;
      state.quizAnswered = false;
      renderQuiz();
      $("#nextQuestionBtn")?.blur();
    });
  }

  // --- 專項特訓（注音／部首／造詞） ---
  function shuffle(arr) {
    const copy = arr.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  }

  function stripZy(str) {
    return (str || "").replace(/\([^)]+\)/g, "").replace(/[！。，？]/g, "").trim();
  }

  function getDrillPool(scope) {
    const lessons =
      scope === "all"
        ? window.LESSONS_DATA
        : window.LESSONS_DATA.filter((l) => String(l.id) === String(scope));
    const items = [];
    lessons.forEach((l) => {
      l.chars.forEach((c) => items.push({ ...c, lessonNo: l.lessonNo, lessonTitle: l.title }));
    });
    return items;
  }

  function buildDrillQuestions(mode, scope) {
    const allChars = getDrillPool("all");
    const pool = shuffle(getDrillPool(scope)).slice(0, 10);

    const allZy = Array.from(new Set(allChars.map((c) => c.zy)));
    const allRadicals = Array.from(new Set(allChars.map((c) => c.radical)));
    const allCharOnly = Array.from(new Set(allChars.map((c) => c.ch)));

    if (mode === "zhuyin") {
      return pool.map((c) => {
        const distractors = shuffle(allZy.filter((z) => z !== c.zy)).slice(0, 3);
        const options = shuffle([c.zy, ...distractors]);
        const wordHint = c.words && c.words[0] ? stripZy(c.words[0]) : "";
        return {
          mode,
          targetChar: c.ch,
          bigChar: c.ch,
          bigSub: wordHint ? `提示詞語：${wordHint}` : `${c.lessonNo}《${c.lessonTitle}》`,
          prompt: `這個字怎麼念？選出正確的注音！`,
          options,
          optionKind: "bpmf",
          answer: options.indexOf(c.zy),
          speakText: `${c.ch}。${wordHint}`,
          explain: `「${c.ch}」的正確注音是 ${c.zy}（${c.radical}，${c.strokes} 畫）。${c.note}`
        };
      });
    }

    if (mode === "radical") {
      return pool.map((c) => {
        const distractors = shuffle(allRadicals.filter((r) => r !== c.radical)).slice(0, 3);
        const options = shuffle([c.radical, ...distractors]);
        return {
          mode,
          bigChar: c.ch,
          bigCharZy: c.zy,
          bigSub: `筆畫：${c.strokes}（扣除部首／總筆畫）`,
          prompt: `「${c.ch}」是什麼部首？`,
          options,
          optionKind: "plain",
          answer: options.indexOf(c.radical),
          speakText: `${c.ch}，${c.radical}`,
          explain: `「${c.ch}」（${c.zy}）的部首是「${c.radical}」。${c.note}`
        };
      });
    }

    const vocabItems = [];
    pool.forEach((c) => {
      const candidates = (c.words || []).filter((w) => {
        const plain = stripZy(w);
        return plain.length >= 2 && plain.includes(c.ch);
      });
      if (candidates.length === 0) return;
      const chosen = candidates[Math.floor(Math.random() * candidates.length)];
      const plain = stripZy(chosen);
      const blanked = plain.replace(c.ch, "（　）");
      const distractors = shuffle(allCharOnly.filter((ch) => ch !== c.ch)).slice(0, 3);
      const options = shuffle([c.ch, ...distractors]);
      vocabItems.push({
        mode,
        bigWord: blanked,
        bigSub: `提示注音：${c.zy}　｜　${c.radical}`,
        prompt: `哪一個字放進（　）裡最正確？`,
        options,
        optionKind: "bigch",
        answer: options.indexOf(c.ch),
        speakText: plain,
        explain: `正確詞語是「${plain}」！「${c.ch}」（${c.zy}）— ${c.note}`
      });
    });
    return vocabItems;
  }

  function openDrill(mode, customQuestions = null) {
    state.drillMode = mode;
    const scope = $("#drillScopeSelect").value;
    state.drillScope = scope;

    const meta = {
      zhuyin: { title: "注音練習", badge: "注音特訓", color: "#c84b1e" },
      radical: { title: "部首練習", badge: "部首特訓", color: "#1f6b52" },
      vocab: { title: "造詞練習", badge: "造詞特訓", color: "#1f5487" }
    }[mode];

    homeView.classList.remove("active");
    lessonView.classList.remove("active");
    drillView.classList.add("active");
    window.scrollTo({ top: 0, behavior: "smooth" });

    $("#drillBadge").innerHTML = renderZhuyinText(meta.badge);
    $("#drillBadge").style.background = meta.color;
    $("#drillTitle").innerHTML = renderZhuyinText(meta.title);

    state.drillQuestions = customQuestions ? customQuestions.slice() : buildDrillQuestions(mode, scope);
    state.drillIndex = 0;
    state.drillScore = 0;
    state.drillAnswered = false;
    state.drillWrongList = [];
    renderDrill();
  }

  function renderDrill() {
    const container = $("#drillContainer");
    const total = state.drillQuestions.length;

    if (total === 0) {
      container.innerHTML = `<div class="quiz-result"><h2>${renderZhuyinText("這個範圍暫時沒有題目喔！")}</h2></div>`;
      return;
    }

    if (state.drillIndex >= total) {
      const ratio = state.drillScore / total;
      const stars = ratio === 1 ? 3 : ratio >= 0.7 ? 2 : 1;
      playFinishSfx();
      if (stars >= 2) launchConfetti();

      container.innerHTML = `
        <div class="quiz-result">
          <div class="result-stars">${"★".repeat(stars)}${"☆".repeat(3 - stars)}</div>
          <h2>${renderZhuyinText(`特訓完成！答對 ${state.drillScore} / ${total} 題`)}</h2>
          <p>${renderZhuyinText(
            stars === 3
              ? "太強了！全部都答對，給你大大的讚！"
              : stars === 2
              ? "很棒喔！再練一下錯題就會更熟練！"
              : "沒關係，多練幾次一定會越來越厲害！"
          )}</p>
          <div class="result-actions">
            ${
              state.drillWrongList.length > 0
                ? `<button class="ts-button" id="drillRetryWrongBtn" type="button">${renderZhuyinText(`重練錯題（${state.drillWrongList.length} 題）`)}</button>`
                : ""
            }
            <button class="subtle-btn" id="drillNewRoundBtn" type="button">${renderZhuyinText("再來 10 題")}</button>
            <button class="subtle-btn" id="drillDoneHomeBtn" type="button">${renderZhuyinText("回首頁")}</button>
          </div>
        </div>
      `;
      const rw = $("#drillRetryWrongBtn");
      if (rw) rw.addEventListener("click", () => openDrill(state.drillMode, state.drillWrongList));
      $("#drillNewRoundBtn").addEventListener("click", () => openDrill(state.drillMode));
      $("#drillDoneHomeBtn").addEventListener("click", renderHome);
      return;
    }

    const q = state.drillQuestions[state.drillIndex];
    const pct = Math.round((state.drillIndex / total) * 100);
    const labels = ["A", "B", "C", "D"];

    let visualHtml = "";
    if (q.mode === "zhuyin") {
      visualHtml = `
        <div class="drill-big-wrap">
          <div class="drill-big-char">${escapeHtml(q.bigChar)}</div>
          <div class="drill-hint-word">${renderZhuyinText(q.bigSub, { skipChars: q.targetChar })}</div>
        </div>`;
    } else if (q.mode === "radical") {
      visualHtml = `
        <div class="drill-big-wrap">
          <div class="drill-big-char">${buildZhuyinHtml(q.bigChar, q.bigCharZy)}</div>
          <div class="drill-hint-word">${renderZhuyinText(q.bigSub)}</div>
        </div>`;
    } else {
      visualHtml = `
        <div class="drill-big-wrap">
          <div class="drill-big-char" style="font-size:42px;">${renderZhuyinText(q.bigWord)}</div>
          <div class="drill-hint-word">${renderZhuyinText(q.bigSub)}</div>
        </div>`;
    }

    container.innerHTML = `
      <div class="quiz-top">
        <span>${renderZhuyinText(`第 ${state.drillIndex + 1} / ${total} 題`)}</span>
        <span>${renderZhuyinText(`目前答對：${state.drillScore} 題`)}</span>
      </div>
      <div class="quiz-progress-track">
        <div class="quiz-progress-fill" style="width:${pct}%"></div>
      </div>
      <h2 class="quiz-question" style="text-align:center;margin-bottom:10px;">${renderZhuyinText(q.prompt)}</h2>
      ${visualHtml}
      <div class="quiz-options" id="drillOptions">
        ${q.options
          .map(
            (opt, idx) => `
          <button class="quiz-option" type="button" data-idx="${idx}">
            <span class="opt-label">${labels[idx]}</span>
            <span class="${q.optionKind === "bpmf" || q.optionKind === "bigch" ? "drill-bpmf-opt" : ""}">${
              q.optionKind === "plain" ? renderZhuyinText(opt) : escapeHtml(opt)
            }</span>
          </button>`
          )
          .join("")}
      </div>
      <div id="drillFeedbackWrap"></div>
    `;

    container.querySelectorAll(".quiz-option").forEach((btn) => {
      btn.addEventListener("click", () => handleDrillAnswer(Number(btn.dataset.idx)));
    });
  }

  function handleDrillAnswer(selectedIdx) {
    if (state.drillAnswered) return;
    state.drillAnswered = true;

    const q = state.drillQuestions[state.drillIndex];
    const isCorrect = selectedIdx === q.answer;
    if (isCorrect) {
      state.drillScore += 1;
      playCorrectSfx();
    } else {
      state.drillWrongList.push(q);
      playWrongSfx();
    }

    const opts = $("#drillOptions").querySelectorAll(".quiz-option");
    opts.forEach((btn, idx) => {
      btn.disabled = true;
      if (idx === q.answer) btn.classList.add("correct");
      else if (idx === selectedIdx && !isCorrect) btn.classList.add("wrong");
    });

    $("#drillFeedbackWrap").innerHTML = `
      <div class="quiz-feedback ${isCorrect ? "correct" : "wrong"}">
        <div style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
          <span>${renderZhuyinText(isCorrect ? "答對了！真厲害！" : "沒關係！看解析再記一次：")}</span>
          <button class="chip-btn" id="drillSpeakBtn" type="button">${renderZhuyinText("念給我聽")}</button>
        </div>
        <div style="margin-top:6px;font-weight:700;">${renderZhuyinText(q.explain)}</div>
      </div>
      <div class="quiz-next-wrap">
        <button class="ts-button" id="drillNextBtn" type="button">
          ${renderZhuyinText(state.drillIndex + 1 >= state.drillQuestions.length ? "看成績" : "下一題")}
        </button>
      </div>
    `;

    $("#drillSpeakBtn").addEventListener("click", () => speak(q.speakText));
    $("#drillNextBtn").addEventListener("click", () => {
      state.drillIndex += 1;
      state.drillAnswered = false;
      renderDrill();
    });
  }

  // --- 事件綁定 ---
  $("#goHomeBtn").addEventListener("click", renderHome);
  $("#backHomeBtn").addEventListener("click", renderHome);
  $("#drillBackHomeBtn").addEventListener("click", renderHome);
  $("#startDrillZhuyinBtn").addEventListener("click", () => openDrill("zhuyin"));
  $("#startDrillRadicalBtn").addEventListener("click", () => openDrill("radical"));
  $("#startDrillVocabBtn").addEventListener("click", () => openDrill("vocab"));
  $("#drillScopeSelect").addEventListener("change", () => openDrill(state.drillMode));

  zhuyinToggleBtn.addEventListener("click", () => {
    state.zhuyinOn = !state.zhuyinOn;
    document.body.classList.toggle("hide-zhuyin", !state.zhuyinOn);
    zhuyinToggleBtn.classList.toggle("active", state.zhuyinOn);
    zhuyinToggleBtn.setAttribute("aria-pressed", String(state.zhuyinOn));
    zhuyinToggleBtn.textContent = state.zhuyinOn ? "注音開" : "注音關";
  });

  soundToggleBtn.addEventListener("click", () => {
    state.soundOn = !state.soundOn;
    soundToggleBtn.classList.toggle("active", state.soundOn);
    soundToggleBtn.setAttribute("aria-pressed", String(state.soundOn));
    soundToggleBtn.textContent = state.soundOn ? "音效開" : "音效關";
  });

  timerToggleBtn.addEventListener("click", toggleTimer);
  timerResetBtn.addEventListener("click", resetTimer);

  $("#resetProgressBtn").addEventListener("click", () => {
    if (!confirm("確定要清除全部 6 天的學習紀錄嗎？")) return;
    state.progress = {};
    saveProgress();
    renderHome();
  });

  $("#readLessonBtn").addEventListener("click", () => {
    const lesson = getCurrentLesson();
    if (lesson) speak(`${lesson.lessonNo}，${lesson.title}。${lesson.poemPlain}`);
  });

  document.querySelectorAll(".step-tab").forEach((btn) => {
    btn.addEventListener("click", () => switchTab(btn.dataset.tab));
  });

  $("#completeSummaryBtn").addEventListener("click", () => {
    const lesson = getCurrentLesson();
    if (!lesson) return;
    const p = getLessonProgress(lesson.id);
    p.summaryDone = true;
    saveProgress();
    updateStepChecks(lesson.id);
    playCorrectSfx();
    switchTab("flashcards");
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  $("#goQuizBtn").addEventListener("click", () => {
    const lesson = getCurrentLesson();
    if (!lesson) return;
    const p = getLessonProgress(lesson.id);
    p.flashcardsDone = true;
    saveProgress();
    updateStepChecks(lesson.id);
    switchTab("quiz");
    window.scrollTo({ top: 0, behavior: "smooth" });
  });

  $("#flashcard").addEventListener("click", (e) => {
    if (e.target.closest("#fcSpeakBtn")) return;
    playFlipSfx();
    $("#flashcard").classList.toggle("flipped");
  });

  $("#flashcard").addEventListener("keydown", (e) => {
    if (e.key === " " || e.key === "Enter") {
      e.preventDefault();
      playFlipSfx();
      $("#flashcard").classList.toggle("flipped");
    }
  });

  $("#fcSpeakBtn").addEventListener("click", (e) => {
    e.stopPropagation();
    const visible = getVisibleFlashcards();
    if (visible.length === 0) return;
    const c = visible[state.fcIndex];
    speak(`${c.ch}。${c.words.map((w) => w.replace(/\([^)]+\)/g, "")).join("，")}`);
  });

  $("#fcPrevBtn").addEventListener("click", () => {
    state.fcIndex -= 1;
    renderFlashcard();
  });

  $("#fcNextBtn").addEventListener("click", () => {
    state.fcIndex += 1;
    renderFlashcard();
  });

  $("#fcMarkKnownBtn").addEventListener("click", () => markCurrentCard("known"));
  $("#fcMarkReviewBtn").addEventListener("click", () => markCurrentCard("review"));

  $("#fcFilterBtn").addEventListener("click", () => {
    state.fcFilterReview = !state.fcFilterReview;
    $("#fcFilterBtn").classList.toggle("active", state.fcFilterReview);
    state.fcIndex = 0;
    renderFlashcard();
  });

  $("#fcShuffleBtn").addEventListener("click", () => {
    playFlipSfx();
    state.fcList = shuffle(state.fcList);
    state.fcIndex = 0;
    renderFlashcard();
  });

  // 初始化靜態元素注音
  annotateStaticElements([
    "#startTodayBtn",
    "#startTodayQuizBtn",
    "#drillPanelHeading",
    "#drillCountNote",
    ".drill-row-text strong",
    ".drill-row-text small",
    ".section-heading h2",
    ".back-btn",
    ".speak-pill",
    ".card-head h2",
    ".hint-tag",
    ".step-tab strong",
    ".step-tab small",
    ".fc-front-hint",
    ".fc-speak-btn",
    ".answer-btn",
    "#completeSummaryBtn",
    "#goQuizBtn",
    "#fcFilterBtn",
    "#fcShuffleBtn",
    ".site-footer p"
  ]);
  updateTimerDisplay();
  renderHome();
})();
