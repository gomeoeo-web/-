/* A single sliding selection surface for each capsule button group. */
(() => {
  const pillSelector = '.home-filter-btn,.mode-pill,.nlp-mode-pill,.category-chip,.subcat-pill,.nlp-time-pill,.pill-segment,.nlp-day-pill,.trips-day-pill,.trips-mode-btn,.trips-subtab-btn';
  const states = new Map();
  const clickBoundGroups = new WeakSet();
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;

  function computeGroupKind(buttons) {
    let isTripsDay = false, isTripsMode = false, isTripsSubtab = false, isHomeOrCat = false;
    for (const el of buttons) {
      const cl = el.classList;
      if (cl.contains('trips-day-pill')) isTripsDay = true;
      else if (cl.contains('trips-mode-btn')) isTripsMode = true;
      else if (cl.contains('trips-subtab-btn')) isTripsSubtab = true;
      else if (cl.contains('home-filter-btn') || cl.contains('category-chip')) isHomeOrCat = true;
    }
    return { isTripsDay, isTripsMode, isTripsSubtab, isHomeOrCat };
  }

  function measureState(state, isLight) {
    const {group, indicator, kind} = state;
    const active = state.buttons.find(el => el.classList.contains('active'))
      || [...group.children].find(el => el.matches?.(pillSelector) && el.classList.contains('active'));
    if (!active || !active.offsetWidth || !group.offsetWidth) {
      return { state, hidden: true };
    }
    const geometry = [active.offsetLeft, active.offsetTop, active.offsetWidth, active.offsetHeight];
    const borderRadius = getComputedStyle(active).borderRadius;
    const color = kind.isTripsDay
      ? (isLight ? '#355c50' : '#2b6b4f')
      : (kind.isTripsMode || kind.isTripsSubtab)
        ? (isLight ? '#3f5b4b' : '#3c3c44')
        : (kind.isHomeOrCat && isLight ? '#3f5b4b' : '#38383c');
    const key = [...geometry, borderRadius, color].join('|');
    return { state, hidden: false, geometry, borderRadius, color, key };
  }

  function applyMeasurement(m, animate = true) {
    const { state } = m;
    const { indicator } = state;
    if (m.hidden) {
      indicator.hidden = true;
      return;
    }
    indicator.hidden = false;
    if (m.key === state.key) return;
    const snap = !state.key || !animate || reducedMotion.matches;
    if (snap) indicator.style.transition = 'none';
    indicator.style.width = m.geometry[2] + 'px';
    indicator.style.height = m.geometry[3] + 'px';
    indicator.style.transform = `translate(${m.geometry[0]}px,${m.geometry[1]}px)`;
    indicator.style.borderRadius = m.borderRadius;
    indicator.style.backgroundColor = m.color;
    state.key = m.key;
    if (snap) requestAnimationFrame(() => indicator.style.removeProperty('transition'));
  }

  function update(state, animate = true) {
    const isLight = document.documentElement.dataset.theme === 'light';
    applyMeasurement(measureState(state, isLight), animate);
  }

  const sizes = new ResizeObserver(entries => {
    const affected = new Set();
    for (const entry of entries) {
      const state = states.get(entry.target) || states.get(entry.target.parentElement);
      if (state) affected.add(state);
    }
    if (!affected.size) return;
    const isLight = document.documentElement.dataset.theme === 'light';
    const measurements = [...affected].map(st => measureState(st, isLight));
    for (const m of measurements) applyMeasurement(m, false);
  });

  function refresh() {
    frame = 0;
    for (const [group, state] of states) {
      if (!group.isConnected) {
        sizes.unobserve(group);
        state.buttons.forEach(button => sizes.unobserve(button));
        states.delete(group);
      }
    }
    const groups = new Set([...document.querySelectorAll(pillSelector)].map(button => button.parentElement));
    const toUpdate = [];
    for (const group of groups) {
      if (!group) continue;
      const buttons = [...group.children].filter(el => el.matches?.(pillSelector));
      if (buttons.length < 2) {
        const stale = states.get(group);
        if (stale) {
          sizes.unobserve(group);
          stale.buttons.forEach(button => sizes.unobserve(button));
          stale.indicator.remove();
          states.delete(group);
        }
        group.classList.remove('pill-motion-ready');
        continue;
      }
      let state = states.get(group);
      if (!state) {
        const indicator = document.createElement('span');
        indicator.className = 'pill-motion-indicator';
        indicator.setAttribute('aria-hidden', 'true');
        group.prepend(indicator);
        group.classList.add('pill-motion-ready');
        state = {group, indicator, buttons: [], key: '', kind: computeGroupKind(buttons)};
        states.set(group, state);
        sizes.observe(group);
        if (!clickBoundGroups.has(group)) {
          clickBoundGroups.add(group);
          group.addEventListener('click', event => {
            const curState = states.get(group);
            if (!curState) return;
            const button = event.target.closest('.nlp-day-pill');
            if (button && button.parentElement === group) {
              curState.buttons.forEach(el => el.classList.toggle('active', el === button));
            }
            schedule();
          });
        }
      }
      // Dynamic category/time options may replace their entire button list.
      if (!state.indicator.isConnected) group.prepend(state.indicator);
      state.buttons.filter(button => !buttons.includes(button)).forEach(button => sizes.unobserve(button));
      buttons.filter(button => !state.buttons.includes(button)).forEach(button => sizes.observe(button));
      state.buttons = buttons;
      state.kind = computeGroupKind(buttons);
      toUpdate.push(state);
    }
    const isLight = document.documentElement.dataset.theme === 'light';
    const measurements = toUpdate.map(st => measureState(st, isLight));
    for (const m of measurements) applyMeasurement(m, true);
  }

  function schedule() {
    if (!frame) frame = requestAnimationFrame(refresh);
  }

  const observer = new MutationObserver(records => {
    if (records.some(record => {
      const target = record.target;
      if (target.nodeType !== 1 || target.closest?.('.pill-motion-indicator')) return false;
      if (record.type === 'childList') {
        if (states.has(target)) return true;
        for (const node of record.addedNodes) {
          if (node.nodeType === 1 && !node.classList.contains('pill-motion-indicator') && (node.matches(pillSelector) || node.querySelector(pillSelector))) return true;
        }
        for (const node of record.removedNodes) {
          if (node.nodeType === 1 && !node.classList.contains('pill-motion-indicator') && (node.matches(pillSelector) || node.querySelector(pillSelector))) return true;
        }
        return false;
      }
      if (record.attributeName === 'data-theme') return target === document.documentElement;
      if (record.attributeName === 'style') return target.matches('#itemModal,#nlpConfirmModal,.view-panel,#tripsDetailView,#tripsListView');
      return target.matches(pillSelector) || states.has(target);
    })) schedule();
  });
  observer.observe(document.documentElement, {subtree: true, childList: true, attributes: true, attributeFilter: ['class','aria-pressed','hidden','data-theme','style']});
  document.addEventListener('click', event => {
    if (event.target.closest?.(pillSelector)) schedule();
  }, true);
  reducedMotion.addEventListener('change', () => states.forEach(state => update(state, false)));
  window.addEventListener('resize', schedule, { passive: true });
  window.addEventListener('orientationchange', schedule, { passive: true });
  document.fonts?.ready?.then(schedule);
  schedule();
})();
