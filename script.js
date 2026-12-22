/* Интерактивность сайта «Ну ты и РАК!»:
   1) Переворот карточек-пентаграмм
   2) Процедурный звук переворота (Web Audio API) + кнопка отключения звука
   3) Генерация органичного фона методом Poisson-disc sampling (без линий и пересечений) */

(function () {
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const STORAGE_MUTE_KEY = 'ntir_sound_muted';

  const SYMBOL_IDS = [
    'sym-stairs',
    'sym-sparkle',
    'sym-circle',
    'sym-star5',
    'sym-semicircle',
    'sym-diamond',
    'sym-hexagon',
    'sym-quatrefoil',
    'sym-arch',
    'sym-star12',
    'sym-triangle',
    'sym-crescent',
  ];

  const BG_COLORS = ['#FDDC1A', '#B078FB', '#FB4FA5'];

  // ===== 1. ЗВУКОВОЙ ДВИЖОК (Web Audio API) =====
  let audioCtx = null;
  let isMuted = false;

  try {
    isMuted = window.localStorage.getItem(STORAGE_MUTE_KEY) === '1';
  } catch (e) {
    isMuted = false;
  }

  /** Ленивая инициализация AudioContext по первому действию пользователя */
  function getAudioContext() {
    if (isMuted) {
      return null;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) {
      return null;
    }
    if (!audioCtx) {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  }

  /** Мягкий звук переворота карточки (opening = true при открытии, false при закрытии) */
  function playFlipSound(opening, pitchShift) {
    const ctx = getAudioContext();
    if (!ctx) {
      return;
    }

    const now = ctx.currentTime;
    const shift = typeof pitchShift === 'number' ? pitchShift : 0;

    // 1) Короткий «бумажный» щелчок (фильтрованный шум)
    const bufferSize = Math.floor(ctx.sampleRate * 0.045);
    const noiseBuffer = ctx.createBuffer(1, bufferSize, ctx.sampleRate);
    const data = noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i += 1) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }

    const noise = ctx.createBufferSource();
    noise.buffer = noiseBuffer;

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(opening ? 1900 : 1200, now);
    filter.Q.setValueAtTime(1.4, now);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.08, now);
    noiseGain.gain.exponentialRampToValueAtTime(0.001, now + 0.045);

    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(ctx.destination);
    noise.start(now);

    // 2) Лёгкий космический тон (треугольный отклик)
    const osc = ctx.createOscillator();
    const toneGain = ctx.createGain();
    osc.type = 'triangle';

    const baseFreq = (opening ? 520 : 390) + shift;
    const endFreq = (opening ? 760 : 280) + shift;

    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(endFreq, now + 0.09);

    toneGain.gain.setValueAtTime(0.001, now);
    toneGain.gain.linearRampToValueAtTime(0.065, now + 0.012);
    toneGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.14);

    osc.connect(toneGain);
    toneGain.connect(ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }

  /** Весёлый звук-перезвон для карточек номинаций (мажорное арпеджио) */
  function playHappySound(cardIndex) {
    const ctx = getAudioContext();
    if (!ctx) {
      return;
    }

    const now = ctx.currentTime;
    const baseOffsets = [0, 35, 70, -25, 110];
    const offset = baseOffsets[cardIndex % baseOffsets.length] || 0;
    const notes = [523.25 + offset, 659.25 + offset, 783.99 + offset]; // До–Ми–Соль

    notes.forEach((freq, i) => {
      const start = now + i * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.type = i === 2 ? 'sine' : 'triangle';
      osc.frequency.setValueAtTime(freq, start);
      osc.frequency.exponentialRampToValueAtTime(freq * 1.03, start + 0.14);

      gain.gain.setValueAtTime(0.001, start);
      gain.gain.linearRampToValueAtTime(0.075, start + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0008, start + 0.22);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(start);
      osc.stop(start + 0.23);
    });
  }

  // ===== 2. КНОПКА ОТКЛЮЧЕНИЯ ЗВУКА =====
  const soundToggleBtn = document.getElementById('soundToggleBtn');

  function syncSoundButton() {
    if (!soundToggleBtn) {
      return;
    }
    soundToggleBtn.classList.toggle('is-muted', isMuted);
    soundToggleBtn.setAttribute('aria-pressed', String(isMuted));
    const label = isMuted ? 'Включить звук' : 'Отключить звук';
    soundToggleBtn.setAttribute('aria-label', label);
    soundToggleBtn.setAttribute('title', label);
  }

  if (soundToggleBtn) {
    syncSoundButton();
    soundToggleBtn.addEventListener('click', () => {
      isMuted = !isMuted;
      try {
        window.localStorage.setItem(STORAGE_MUTE_KEY, isMuted ? '1' : '0');
      } catch (e) {
        // Игнорируем ограничения приватного режима
      }
      syncSoundButton();
      if (!isMuted) {
        playFlipSound(true, 110);
      }
    });
  }

  // ===== 3. ПЕРЕВОРОТ КАРТОЧЕК (КЛИК + МЫШЬ С ЗАЖАТОЙ ЛКМ + ГОРИЗОНТАЛЬНЫЙ ТАЧ-СВАЙП) =====
  const signsGrid = document.getElementById('signsGrid');
  const cards = Array.from(document.querySelectorAll('.sign-card'));
  const toggleAllBtn = document.getElementById('toggleAllBtn');

  function syncToggleAllButton() {
    if (!toggleAllBtn) {
      return;
    }
    const allFlipped = cards.every((card) => card.classList.contains('is-flipped'));
    toggleAllBtn.setAttribute('aria-pressed', String(allFlipped));
    toggleAllBtn.textContent = allFlipped ? 'Скрыть все' : 'Открыть все';
  }

  function setCardFlipped(card, flipped) {
    card.classList.toggle('is-flipped', flipped);
    card.setAttribute('aria-pressed', String(flipped));
  }

  let isPainting = false;
  let lastHoveredCard = null;
  let suppressClickOnce = false;

  /** Переворачивает карточку на противоположную сторону при каждом новом заходе курсора */
  function toggleCardOnEnter(card, indexHint) {
    if (!card || card === lastHoveredCard) {
      return;
    }
    lastHoveredCard = card;
    const nextState = !card.classList.contains('is-flipped');
    setCardFlipped(card, nextState);
    const idx = typeof indexHint === 'number' ? indexHint : cards.indexOf(card);
    playFlipSound(nextState, (idx % 4) * 35);
    syncToggleAllButton();
  }

  cards.forEach((card, index) => {
    card.addEventListener('pointerdown', (e) => {
      // Бесконечная протяжка включается для левой кнопки мыши
      if (e.pointerType !== 'mouse' || e.button !== 0) {
        return;
      }
      e.preventDefault();
      isPainting = true;
      suppressClickOnce = true;
      lastHoveredCard = null;
      toggleCardOnEnter(card, index);
    });

    card.addEventListener('click', (e) => {
      // Если карточка уже перевернулась по pointerdown мыши — не делаем двойной переворот
      if (suppressClickOnce && e.detail !== 0) {
        suppressClickOnce = false;
        return;
      }
      const nextState = !card.classList.contains('is-flipped');
      setCardFlipped(card, nextState);
      playFlipSound(nextState, (index % 4) * 35);
      syncToggleAllButton();
    });
  });

  window.addEventListener('pointermove', (e) => {
    if (!isPainting) {
      return;
    }
    const el = document.elementFromPoint(e.clientX, e.clientY);
    const card = el ? el.closest('.sign-card') : null;
    if (card) {
      toggleCardOnEnter(card);
    } else {
      // Вышли за край карточки — при повторном заходе она снова перевернётся
      lastHoveredCard = null;
    }
  });

  function stopPainting() {
    if (!isPainting) {
      return;
    }
    isPainting = false;
    lastHoveredCard = null;
    window.setTimeout(() => {
      suppressClickOnce = false;
    }, 0);
  }

  window.addEventListener('pointerup', stopPainting);
  window.addEventListener('pointercancel', stopPainting);
  window.addEventListener('blur', stopPainting);

  // Горизонтальная протяжка пальцем по карточкам (вертикальный свайп остаётся для скролла страницы)
  if (signsGrid) {
    let touchId = null;
    let touchStartX = 0;
    let touchStartY = 0;
    let touchAxis = null; // null | 'horizontal' | 'vertical'
    let touchStartCard = null;
    const LOCK_THRESHOLD = 8;

    function findTouchById(touchList, id) {
      for (let i = 0; i < touchList.length; i += 1) {
        if (touchList[i].identifier === id) {
          return touchList[i];
        }
      }
      return null;
    }

    signsGrid.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1) {
        touchId = null;
        touchAxis = null;
        return;
      }
      const touch = e.touches[0];
      touchId = touch.identifier;
      touchStartX = touch.clientX;
      touchStartY = touch.clientY;
      touchAxis = null;
      touchStartCard = e.target.closest('.sign-card');
    }, { passive: true });

    signsGrid.addEventListener('touchmove', (e) => {
      if (touchId === null) {
        return;
      }
      const touch = findTouchById(e.touches, touchId);
      if (!touch) {
        return;
      }

      const dx = touch.clientX - touchStartX;
      const dy = touch.clientY - touchStartY;

      if (touchAxis === null) {
        const absX = Math.abs(dx);
        const absY = Math.abs(dy);
        if (absX < LOCK_THRESHOLD && absY < LOCK_THRESHOLD) {
          return;
        }
        // Переворачиваем только если движение началось строго горизонтально
        if (absX > absY * 1.15) {
          touchAxis = 'horizontal';
          lastHoveredCard = null;
          suppressClickOnce = true;
          if (touchStartCard) {
            toggleCardOnEnter(touchStartCard);
          }
        } else {
          // Вертикальный жест — не мешаем пользователю листать страницу
          touchAxis = 'vertical';
          return;
        }
      }

      if (touchAxis !== 'horizontal') {
        return;
      }

      if (e.cancelable) {
        e.preventDefault();
      }

      const el = document.elementFromPoint(touch.clientX, touch.clientY);
      const card = el ? el.closest('.sign-card') : null;
      if (card) {
        toggleCardOnEnter(card);
      } else {
        lastHoveredCard = null;
      }
    }, { passive: false });

    function finishTouchSwipe() {
      const wasHorizontal = touchAxis === 'horizontal';
      touchId = null;
      touchAxis = null;
      touchStartCard = null;
      lastHoveredCard = null;
      if (wasHorizontal) {
        window.setTimeout(() => {
          suppressClickOnce = false;
        }, 50);
      }
    }

    signsGrid.addEventListener('touchend', finishTouchSwipe, { passive: true });
    signsGrid.addEventListener('touchcancel', finishTouchSwipe, { passive: true });
  }

  if (toggleAllBtn) {
    toggleAllBtn.addEventListener('click', () => {
      const shouldOpen = !cards.every((card) => card.classList.contains('is-flipped'));
      cards.forEach((card, index) => {
        window.setTimeout(() => {
          setCardFlipped(card, shouldOpen);
          if (index % 2 === 0) {
            playFlipSound(shouldOpen, index * 22);
          }
          if (index === cards.length - 1) {
            syncToggleAllButton();
          }
        }, index * 28);
      });
    });
  }

  // ===== 3.1. 3D-КОЛЬЦО НОМИНАЦИЙ (ВСЕ 5 КАРТ ВИДНЫ СРАЗУ С ГЛУБИНОЙ) =====
  const nomViewport = document.getElementById('nomViewport');
  const nomTrack = document.getElementById('nomTrack');
  const nomCards = Array.from(document.querySelectorAll('.nom-card'));
  const nomPrevBtn = document.getElementById('nomPrevBtn');
  const nomNextBtn = document.getElementById('nomNextBtn');
  const nomDots = Array.from(document.querySelectorAll('.nom-dot'));

  if (nomViewport && nomTrack && nomCards.length === 5) {
    const total = nomCards.length;
    let activeIndex = 0;
    let pointerDown = false;
    let startX = 0;
    let deltaX = 0;
    let dragged = false;

    /** Возвращает относительный слот карточки в кольце: -2, -1, 0, +1, +2 */
    function getRingSlot(cardIndex, centerIndex) {
      let diff = (cardIndex - centerIndex) % total;
      if (diff > 2) {
        diff -= total;
      } else if (diff < -2) {
        diff += total;
      }
      return diff;
    }

    /** Параметры ступенчатой глубины под текущую ширину экрана */
    function getSlotParams() {
      const vw = nomViewport.clientWidth;
      const isDesktop = window.innerWidth >= 640;
      if (isDesktop) {
        return {
          x1: Math.min(138, vw * 0.16),
          x2: Math.min(242, vw * 0.28),
          s0: 1,
          s1: 0.80,
          s2: 0.62,
        };
      }
      // На мобилке все 5 карт аккуратно вписываются внутри контейнера
      return {
        x1: Math.min(72, vw * 0.205),
        x2: Math.min(116, vw * 0.33),
        s0: 1,
        s1: 0.78,
        s2: 0.56,
      };
    }

    /** Обновляет координаты, масштаб, z-index и точки для всех 5 карт кольца */
    function updateRing() {
      const params = getSlotParams();

      nomCards.forEach((card, i) => {
        const slot = getRingSlot(i, activeIndex);
        let x = 0;
        let scale = params.s0;

        if (slot === -1) {
          x = -params.x1;
          scale = params.s1;
        } else if (slot === 1) {
          x = params.x1;
          scale = params.s1;
        } else if (slot === -2) {
          x = -params.x2;
          scale = params.s2;
        } else if (slot === 2) {
          x = params.x2;
          scale = params.s2;
        }

        card.dataset.slot = String(slot);
        card.classList.toggle('is-active', slot === 0);
        card.style.transform = `translate3d(${x.toFixed(1)}px, 0, 0) scale(${scale.toFixed(3)})`;
      });

      nomDots.forEach((dot, i) => {
        const active = i === activeIndex;
        dot.classList.toggle('is-active', active);
        dot.setAttribute('aria-selected', String(active));
      });
    }

    /** Вращает кольцо к выбранной карточке */
    function goToIndex(nextIndex) {
      const normalized = ((nextIndex % total) + total) % total;
      if (normalized !== activeIndex) {
        activeIndex = normalized;
        playFlipSound(true, (activeIndex - 2) * 24);
      }
      updateRing(0);
    }

    /** Радостное шатание и весёлый звук у передней карточки */
    function celebrateCard(card, index) {
      playHappySound(index);
      card.classList.remove('is-celebrating');
      void card.offsetWidth;
      card.classList.add('is-celebrating');
    }

    if (nomPrevBtn) {
      nomPrevBtn.disabled = false;
      nomPrevBtn.addEventListener('click', () => goToIndex(activeIndex - 1));
    }
    if (nomNextBtn) {
      nomNextBtn.disabled = false;
      nomNextBtn.addEventListener('click', () => goToIndex(activeIndex + 1));
    }

    nomDots.forEach((dot, i) => {
      dot.addEventListener('click', () => goToIndex(i));
    });

    nomCards.forEach((card, index) => {
      card.addEventListener('click', () => {
        if (dragged) {
          return;
        }
        const slot = getRingSlot(index, activeIndex);
        if (slot === 0) {
          celebrateCard(card, index);
        } else if (slot > 0) {
          goToIndex(activeIndex + 1);
        } else {
          goToIndex(activeIndex - 1);
        }
      });

      card.addEventListener('animationend', () => {
        card.classList.remove('is-celebrating');
      });
    });

    // Свайп без смещения всей карусели: просто переключает на следующую/предыдущую карточку
    nomViewport.addEventListener('pointerdown', (e) => {
      pointerDown = true;
      dragged = false;
      startX = e.clientX;
      deltaX = 0;
    });

    window.addEventListener('pointermove', (e) => {
      if (!pointerDown) {
        return;
      }
      deltaX = e.clientX - startX;
      if (Math.abs(deltaX) > 10) {
        dragged = true;
      }
    });

    function finishDrag() {
      if (!pointerDown) {
        return;
      }
      pointerDown = false;

      const threshold = 32;
      if (deltaX < -threshold) {
        goToIndex(activeIndex + 1);
      } else if (deltaX > threshold) {
        goToIndex(activeIndex - 1);
      }

      window.setTimeout(() => {
        dragged = false;
      }, 0);
    }

    window.addEventListener('pointerup', finishDrag);
    window.addEventListener('pointercancel', finishDrag);
    window.addEventListener('resize', () => updateRing(0));

    updateRing(0);
  }

  // ===== 4. ПЛОТНЫЙ СТАТИЧНЫЙ ФОН-«СКАТЕРТЬ» (ДЕТЕРМИНИРОВАННЫЙ SEED, БЕЗ КАСАНИЙ) =====
  const bgSvg = document.getElementById('bgPattern');
  const bgClip = document.getElementById('bgPatternClip');

  /** Детерминированный ГСЧ (Mulberry32) — каждый значок всегда на одном и том же месте */
  function createSeededRandom(seed) {
    let t = seed >>> 0;
    return function nextRandom() {
      t += 0x6D2B79F5;
      let r = Math.imul(t ^ (t >>> 15), 1 | t);
      r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** Перемешивает копию массива (Фишер — Йетс) с переданным ГСЧ */
  function shuffle(list, rng) {
    const arr = list.slice();
    for (let i = arr.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  /** Собирает точные прямоугольники объектов страницы (без пустых flex-распорок) */
  function collectObstacles() {
    const selectors = [
      '.hero__logo',
      '.hero__tagline-top',
      '.hero__tagline-sub',
      '.hero__controls',
      '.nav-pill',
      '.section-banner',
      '.symbols-toolbar__hint',
      '.toggle-all-btn',
      '.sign-card',
      '.section-subtitle',
      '.nom-nav-btn',
      '.nom-dots',
      '.nom-card',
      '.footer',
    ];
    const scrollX = window.scrollX || 0;
    const scrollY = window.scrollY || 0;
    const obstacles = [];

    document.querySelectorAll(selectors.join(', ')).forEach((el) => {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) {
        return;
      }
      obstacles.push({
        left: r.left + scrollX,
        top: r.top + scrollY,
        right: r.right + scrollX,
        bottom: r.bottom + scrollY,
      });
    });

    return obstacles;
  }

  /** Проверяет, не пересекает ли круг (cx, cy, radius) прямоугольник с отступом pad */
  function hitsAnyObstacle(cx, cy, radius, obstacles, pad) {
    for (let i = 0; i < obstacles.length; i += 1) {
      const o = obstacles[i];
      const nearestX = Math.max(o.left - pad, Math.min(cx, o.right + pad));
      const nearestY = Math.max(o.top - pad, Math.min(cy, o.bottom + pad));
      const dx = cx - nearestX;
      const dy = cy - nearestY;
      if (dx * dx + dy * dy < radius * radius) {
        return true;
      }
    }
    return false;
  }

  /** Проверяет, не касается ли новый символ уже размещённых символов */
  function hitsAnyPlaced(cx, cy, radius, placed, gap) {
    for (let i = 0; i < placed.length; i += 1) {
      const p = placed[i];
      const minDist = radius + p.radius + gap;
      const dx = cx - p.x;
      const dy = cy - p.y;
      if (dx * dx + dy * dy < minDist * minDist) {
        return true;
      }
    }
    return false;
  }

  /**
   * Рисует статичную россыпь символов на фиксированном «печатном листе»,
   * отцентрованном по оси страницы:
   * - не перегенерируется при приближении/отдалении (zoom)
   * - постоянное место для каждого значка (фиксированный seed)
   * - более крупные значки и чуть более спокойная плотность
   * - не касается ни друг друга, ни объектов страницы
   */
  let renderedMode = null;

  function renderBackgroundPattern(force) {
    if (!bgSvg) {
      return;
    }

    const viewportWidth = document.documentElement.clientWidth || window.innerWidth;
    const isMobile = viewportWidth < 640;
    const mode = isMobile ? 'mobile' : 'desktop';

    // При зуме (пока не сменился брейкпоинт мобилка/десктоп) фон НЕ перерисовываем —
    // страница ощущается как реальный печатный лист бумаги
    if (!force && renderedMode === mode) {
      return;
    }
    renderedMode = mode;

    // Фиксированная ширина «печатного листа» (с запасом под отдаление камеры до 50%)
    // Высоту считаем строго до начала подвала (.page), чтобы фон НЕ создавал лишнюю прокрутку вниз
    const pageEl = document.querySelector('.page');
    const sheetWidth = isMobile ? 900 : 2600;
    const height = pageEl ? Math.ceil(pageEl.offsetTop + pageEl.offsetHeight) : window.innerHeight;
    const offsetX = (sheetWidth - viewportWidth) / 2;

    const rng = createSeededRandom(isMobile ? 20261224 : 20261225);

    // Значки крупнее, плотность чуть ниже (больше воздуха между ними)
    const minSize = isMobile ? 16 : 24;
    const maxSize = isMobile ? 29 : 44;
    const targetStrokePx = isMobile ? 1.9 : 2.25;
    const obstaclePad = isMobile ? 5 : 8;
    const symGap = isMobile ? 14 : 22;
    const edgePad = 14;

    // Переводим координаты препятствий в систему координат центрированного листа
    const obstacles = collectObstacles().map((o) => ({
      left: o.left + offsetX,
      top: o.top,
      right: o.right + offsetX,
      bottom: o.bottom,
    }));

    const placed = [];
    const step = isMobile ? 26 : 38;
    const cols = Math.floor((sheetWidth - edgePad * 2) / step);
    const rows = Math.floor((height - edgePad * 2) / step);
    const candidates = [];

    for (let r = 0; r <= rows; r += 1) {
      for (let c = 0; c <= cols; c += 1) {
        const jx = (rng() - 0.5) * step * 0.9;
        const jy = (rng() - 0.5) * step * 0.9;
        const x = edgePad + c * step + step * 0.5 + jx;
        const y = edgePad + r * step + step * 0.5 + jy;
        if (x > edgePad && x < sheetWidth - edgePad && y > edgePad && y < height - edgePad) {
          candidates.push({ x, y });
        }
      }
    }

    const ordered = shuffle(candidates, rng);

    bgSvg.setAttribute('viewBox', `0 0 ${sheetWidth} ${height}`);
    bgSvg.style.width = `${sheetWidth}px`;
    bgSvg.style.height = `${height}px`;
    if (bgClip) {
      bgClip.style.height = `${height}px`;
    }
    bgSvg.textContent = '';

    const fragment = document.createDocumentFragment();
    let symBag = shuffle(SYMBOL_IDS, rng);
    let bagIndex = 0;

    ordered.forEach((pt, idx) => {
      const preferredSize = minSize + rng() * (maxSize - minSize);
      let chosenSize = 0;

      for (const trySize of [preferredSize, preferredSize * 0.8, minSize]) {
        const radius = (trySize * 1.42) / 2;
        if (
          pt.x - radius < edgePad ||
          pt.x + radius > sheetWidth - edgePad ||
          pt.y - radius < edgePad ||
          pt.y + radius > height - edgePad
        ) {
          continue;
        }
        if (
          !hitsAnyObstacle(pt.x, pt.y, radius, obstacles, obstaclePad) &&
          !hitsAnyPlaced(pt.x, pt.y, radius, placed, symGap)
        ) {
          chosenSize = trySize;
          break;
        }
      }

      if (!chosenSize) {
        return;
      }

      const radius = (chosenSize * 1.42) / 2;
      placed.push({ x: pt.x, y: pt.y, radius });

      if (bagIndex >= symBag.length) {
        symBag = shuffle(SYMBOL_IDS, rng);
        bagIndex = 0;
      }
      const symId = symBag[bagIndex];
      bagIndex += 1;

      const angle = Math.round(rng() * 360);
      const scale = chosenSize / 100;
      const compensatedStroke = targetStrokePx / scale;
      const color = BG_COLORS[(idx + Math.floor(rng() * 3)) % BG_COLORS.length];

      const useEl = document.createElementNS(SVG_NS, 'use');
      useEl.setAttribute('href', `#${symId}`);
      useEl.setAttribute('class', 'bg-pattern__item');
      useEl.setAttribute('stroke', color);
      useEl.setAttribute('stroke-width', compensatedStroke.toFixed(2));
      useEl.setAttribute(
        'transform',
        `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) rotate(${angle}) scale(${scale.toFixed(3)}) translate(-50, -50)`
      );
      fragment.appendChild(useEl);
    });

    bgSvg.appendChild(fragment);
  }

  // Первичная отрисовка + одна точная подстройка после загрузки шрифтов/логотипа
  renderBackgroundPattern(true);
  window.addEventListener('load', () => renderBackgroundPattern(true));
  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => renderBackgroundPattern(true)).catch(() => {});
  }

  // Перерисовываем только при смене макета (мобилка <-> десктоп), НЕ при приближении/отдалении
  let resizeTimer = null;
  window.addEventListener('resize', () => {
    window.clearTimeout(resizeTimer);
    resizeTimer = window.setTimeout(() => {
      renderBackgroundPattern(false);
    }, 220);
  });
})();
