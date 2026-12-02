export function dayKey(date = new Date()) {
  return [
    date.getFullYear(), String(date.getMonth() + 1).padStart(2, '0'), String(date.getDate()).padStart(2, '0'),
  ].join('-');
}

const weekdayNames = ['日', '月', '火', '水', '木', '金', '土'];

export function createCalendar({ onSelect, weekStart = 0 }) {
  const today = new Date();
  const todayKey = dayKey(today);
  let selected = todayKey;
  let month = new Date(today.getFullYear(), today.getMonth(), 1, 12);
  let counts = new Map();
  let firstWeekday = weekStart;
  const element = document.createElement('div');
  element.className = 'memo-calendar';

  function select(date, moveMonth = false) {
    selected = dayKey(date);
    if (moveMonth) month = new Date(date.getFullYear(), date.getMonth(), 1, 12);
    render();
    onSelect(selected);
  }

  function render() {
    const { activeElement } = document;
    const focusDay = element.contains(activeElement) ? activeElement.dataset.day : null;
    const focusAction = element.contains(activeElement) ? activeElement.dataset.action : null;
    const year = month.getFullYear(), index = month.getMonth();
    const last = new Date(year, index + 1, 0, 12).getDate();
    const offset = (month.getDay() - firstWeekday + 7) % 7;
    const head = document.createElement('div');
    head.className = 'calendar-head';
    const title = document.createElement('strong');
    title.textContent = year + '年' + (index + 1) + '月';
    title.setAttribute('aria-live', 'polite');
    function control(label, content, action, run) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = content;
      button.setAttribute('aria-label', label);
      button.dataset.action = action;
      button.addEventListener('click', run);
      return button;
    }
    function step(delta) {
      const next = new Date(year, index + delta, 1, 12);
      const prefix = dayKey(next).slice(0, 7);
      const latest = [...counts.keys()].filter(day => day.startsWith(prefix)).sort().at(-1);
      if (latest) next.setDate(Number(latest.slice(-2)));
      select(next, true);
    }
    head.append(control('前の月', '‹', 'prev', () => step(-1)), title,
      control('次の月', '›', 'next', () => step(1)),
      control('今日に戻る', '今日', 'today', () => select(today, true)));
    const days = document.createElement('table');
    days.setAttribute('aria-label', title.textContent + 'のメモ');
    const week = days.createTHead().insertRow();
    for (let i = 0; i < 7; i++) {
      const heading = document.createElement('th');
      heading.scope = 'col';
      heading.textContent = weekdayNames[(i + firstWeekday) % 7];
      week.append(heading);
    }
    const body = days.createTBody();
    for (let i = 0; i < Math.ceil((offset + last) / 7) * 7; i++) {
      const row = i % 7 === 0 ? body.insertRow() : body.rows[body.rows.length - 1];
      const cell = row.insertCell();
      const day = i - offset + 1;
      if (day < 1 || day > last) continue;
      const date = new Date(year, index, day, 12);
      const key = dayKey(date), count = counts.get(key) ?? 0;
      const button = document.createElement('button');
      button.type = 'button';
      button.dataset.day = key;
      button.setAttribute('aria-label', (index + 1) + '月' + day + '日、メモ' + count + '件');
      button.setAttribute('aria-pressed', String(key === selected));
      if (key === todayKey) button.setAttribute('aria-current', 'date');
      button.tabIndex = key === selected ? 0 : -1;
      button.textContent = String(day);
      if (count) {
        const marker = document.createElement('span');
        marker.setAttribute('aria-hidden', 'true');
        marker.textContent = count > 9 ? '9+' : String(count);
        button.append(marker);
      }
      button.addEventListener('click', () => select(date));
      button.addEventListener('keydown', event => {
        const delta = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
        if (!delta) return;
        event.preventDefault();
        select(new Date(year, index, day + delta, 12), true);
        element.querySelector('[aria-pressed="true"]')?.focus({ preventScroll: true });
      });
      cell.append(button);
    }
    element.replaceChildren(head, days);
    if (focusDay) element.querySelector('[data-day="' + focusDay + '"]')?.focus({ preventScroll: true });
    else if (focusAction) element.querySelector('[data-action="' + focusAction + '"]')?.focus({ preventScroll: true });
  }

  return {
    element,
    get selected() { return selected; },
    update(dates, start = firstWeekday) {
      firstWeekday = start;
      counts = new Map();
      for (const date of dates) if (date) counts.set(date, (counts.get(date) ?? 0) + 1);
      render();
    },
  };
}
