// What each pen barrel button does on Android: MMB (pan, shade windows) or RMB (zoom).
// Button 1 is the one nearest the nib, button 2 the one farther away.
const KEY = 'brute_pen_buttons_v1';
let choice = { 1: 'mmb', 2: 'rmb' };
try { choice = { ...choice, ...JSON.parse(localStorage.getItem(KEY) || '{}') }; } catch (_) {}

// Web-style button mask: 4 = middle, 2 = right.
export const buttonMask = (n) => (choice[n] === 'rmb' ? 2 : 4);

// Android MotionEvent button state -> web mask.
export function nativeMask(state) {
  if (state & (32 | 4)) return buttonMask(1); // stylus primary / tertiary
  if (state & (64 | 2)) return buttonMask(2); // stylus secondary / secondary
  return 0;
}

export function installPenButtonSettings() {
  const tab = document.getElementById('tab-general');
  if (!tab) return;
  const group = document.createElement('div');
  group.className = 'settings-group';
  group.innerHTML = '<label class="settings-label">PEN BUTTONS</label>';
  [[1, '1ST BUTTON (BY NIB)'], [2, '2ND BUTTON']].forEach(([n, label]) => {
    const row = document.createElement('label');
    row.className = 'gp-row';
    row.textContent = label;
    const select = document.createElement('select');
    select.innerHTML = '<option value="mmb">MMB (PAN / SHADE)</option><option value="rmb">RMB (ZOOM)</option>';
    select.value = choice[n];
    select.onchange = () => {
      choice[n] = select.value;
      try { localStorage.setItem(KEY, JSON.stringify(choice)); } catch (_) {}
    };
    row.appendChild(select);
    group.appendChild(row);
  });
  tab.insertBefore(group, tab.children[1] || null);
}
