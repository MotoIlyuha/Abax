// Вставьте этот скрипт целиком в консоль браузера на открытой доске Abax.
(() => {
  const canvas = document.querySelector('canvas#board');
  const state = window.__doska?.state;
  if (!canvas || state?.view !== 'board' || !canvas.getClientRects().length) {
    console.warn('Откройте редактируемую доску Abax и запустите запись снова.');
    return;
  }
  if (window.abaxPenTrace) {
    console.warn('Запись уже идёт. Чтобы сохранить её, выполните abaxPenTrace.stop().');
    return;
  }

  const controller = new AbortController();
  const options = { passive: true, signal: controller.signal };
  const started = performance.now();
  const capacity = 24_000;
  const rows = new Array(capacity);
  const active = new Map();
  const released = new Map();
  const pending = new WeakMap();
  let written = 0;
  let strokeNumber = 0;
  let suspectStroke = null;
  let frame = 0;
  let previousFrame = null;
  let observer;

  const rounded = value => Math.round(value * 100) / 100;
  const relativeTime = time => rounded(time - started);
  const append = row => { rows[written++ % capacity] = row; };
  const point = event => [relativeTime(event.timeStamp), rounded(event.clientX), rounded(event.clientY), rounded(event.pressure)];
  const scenePoint = pt => [rounded(pt.x), rounded(pt.y), rounded(pt.p)];
  const lastUnpinned = elements => elements.findLast(element => element.layerPin !== 'top' && element.layerPin !== 'bottom');

  function snapshot(contact) {
    const live = state.liveStroke;
    const elements = state.board.elements;
    const last = contact && elements !== contact.elements ? lastUnpinned(elements) : null;
    const tail = live?.pts.at(-1);
    return {
      tool: state.tool,
      camera: [state.camera.x, state.camera.y, state.camera.zoom],
      elements: elements.length,
      onPlane: Boolean(live?.planeId),
      livePoints: live?.pts.length ?? null,
      liveTail: tail ? scenePoint(tail) : null,
      newLastElement: last && last !== contact.lastElement ? {
        type: last.type,
        shape: last.shape,
        points: last.pts?.length,
      } : null,
    };
  }

  function onFrame(timestamp) {
    if (!active.size) {
      frame = 0;
      previousFrame = null;
      return;
    }
    append({ type: 'frame', at: relativeTime(timestamp),
      gapMs: previousFrame === null ? null : rounded(timestamp - previousFrame),
      contacts: Array.from(active.values(), contact => ({ stroke: contact.number, state: snapshot(contact) })),
    });
    previousFrame = timestamp;
    frame = requestAnimationFrame(onFrame);
  }

  function beforeEvent(event) {
    const { type, pointerId, pointerType } = event;
    if (type === 'pointerdown' && event.target === canvas && event.button === 0 &&
        (pointerType === 'pen' || pointerType === 'mouse')) {
      released.delete(pointerId);
      const elements = state.board.elements;
      active.set(pointerId, { number: ++strokeNumber, elements, lastElement: lastUnpinned(elements) });
      if (!frame) frame = requestAnimationFrame(onFrame);
    }
    const contact = active.get(pointerId) ?? (type === 'lostpointercapture' ? released.get(pointerId) : undefined);
    const otherPointer = !contact && active.size > 0 && type !== 'pointermove';
    if (!contact && !otherPointer) return;

    const at = performance.now();
    const row = {
      type, stroke: contact?.number ?? null, pointerId, pointerType,
      at: relativeTime(at), sample: point(event), buttons: event.buttons, trusted: event.isTrusted,
      deliveryMs: rounded(at - event.timeStamp),
      onCanvas: event.target === canvas,
      captured: canvas.hasPointerCapture(pointerId),
      before: snapshot(contact),
      after: null,
    };
    if (type === 'pointerdown' && contact) {
      const { left, top } = canvas.getBoundingClientRect();
      row.canvasOrigin = [left, top];
    }
    if (type === 'pointermove') row.coalesced = event.getCoalescedEvents?.().map(point) ?? [];
    pending.set(event, { row, contact, liveBefore: state.liveStroke, at: performance.now() });
    append(row);

    if (contact && (type === 'pointerup' || type === 'pointercancel')) {
      if (row.captured) released.set(pointerId, contact);
      active.delete(pointerId);
    }
    // У некоторых браузеров потеря захвата видна раньше отпускания пера.
    if (type === 'lostpointercapture') {
      released.delete(pointerId);
      if (event.buttons === 0) active.delete(pointerId);
    }
  }

  function afterEvent(event) {
    const entry = pending.get(event);
    if (!entry) return;
    const { row, contact, liveBefore, at } = entry;
    row.dispatchToCanvasMs = rounded(performance.now() - at);
    row.after = snapshot(contact);
    const live = event.type === 'pointerup' ? liveBefore : state.liveStroke;
    if (contact && live && (event.type === 'pointerdown' || event.type === 'pointermove' || event.type === 'pointerup')) {
      // При добавлении точки сглаживается и предыдущая точка штриха.
      const from = Math.max(0, (row.before.livePoints ?? 0) - 1);
      row.inkFrom = from;
      row.ink = live.pts.slice(from).map(scenePoint);
    }
  }

  const eventTypes = ['pointerdown', 'pointermove', 'pointerup', 'pointercancel', 'gotpointercapture', 'lostpointercapture', 'pointerout', 'pointerleave'];
  for (const type of eventTypes) {
    window.addEventListener(type, beforeEvent, { ...options, capture: true });
    canvas.addEventListener(type, afterEvent, options);
  }
  window.addEventListener('blur', () => append({ type: 'blur', at: relativeTime(performance.now()) }), options);
  document.addEventListener('visibilitychange', () => {
    append({ type: 'visibility', at: relativeTime(performance.now()), visibility: document.visibilityState });
    if (document.hidden) previousFrame = null;
  }, options);

  function recordTimings(entries) {
    for (const entry of entries) {
      if (entry.startTime < started) continue;
      const row = { type: entry.entryType, at: relativeTime(entry.startTime), durationMs: rounded(entry.duration) };
      if (entry.entryType === 'long-animation-frame') {
        row.blockingMs = rounded(entry.blockingDuration);
        row.renderAt = entry.renderStart ? relativeTime(entry.renderStart) : null;
        row.styleAndLayoutAt = entry.styleAndLayoutStart ? relativeTime(entry.styleAndLayoutStart) : null;
      }
      append(row);
    }
  }
  const supportedTimings = window.PerformanceObserver?.supportedEntryTypes ?? [];
  const observedTimings = ['longtask', 'long-animation-frame'].filter(type => supportedTimings.includes(type));
  if (observedTimings.length) {
    observer = new PerformanceObserver(list => recordTimings(list.getEntries()));
    for (const type of observedTimings) observer.observe({ type });
  }

  function mark() {
    if (!strokeNumber) {
      console.warn('Пока нет штрихов. Сделайте штрих на холсте.');
      return;
    }
    suspectStroke = strokeNumber;
    append({ type: 'mark', at: relativeTime(performance.now()), stroke: suspectStroke });
    console.info(`Отмечен штрих №${suspectStroke}.`);
  }

  function stop({ markLast = false } = {}) {
    if (markLast && strokeNumber) mark();
    controller.abort();
    cancelAnimationFrame(frame);
    if (observer) {
      recordTimings(observer.takeRecords());
      observer.disconnect();
    }
    const total = Math.min(written, capacity);
    const report = {
      schema: 2,
      durationMs: relativeTime(performance.now()),
      browser: navigator.userAgent,
      secureContext: window.isSecureContext,
      coalescedSupported: Boolean(window.PointerEvent?.prototype.getCoalescedEvents),
      observedTimings,
      strokes: strokeNumber,
      suspectStroke,
      discardedRows: written - total,
      columns: {
        sample: ['eventTimeMs', 'clientX', 'clientY', 'pressure'],
        ink: ['sceneX', 'sceneY', 'pressure'],
        camera: ['sceneX', 'sceneY', 'zoom'],
      },
      rows: Array.from({ length: total }, (_, offset) => rows[(written - total + offset) % capacity]),
    };
    delete window.abaxPenTrace;

    const url = URL.createObjectURL(new Blob([JSON.stringify(report)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'abax-pen-trace.json';
    link.click();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return `Запись завершена. Штрихов: ${strokeNumber}. Строк: ${total}.`;
  }

  window.abaxPenTrace = { mark, stop };
  console.info('Запись пера началась. Закройте инструменты разработчика. Сразу после сбоя снова откройте консоль и выполните abaxPenTrace.stop({ markLast: true }).');
})();
