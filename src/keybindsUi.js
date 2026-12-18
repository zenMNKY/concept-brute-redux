import {
  CATEGORY_ORDER,
  SCOPE_META,
  CORE_BROWSER_IGNORES,
  ACTION_BY_ID,
  analyzeConflicts,
  cloneDescriptor,
  descriptorsEqual,
  formatDescriptor,
  isModifierKeyName,
  isReservedSafeKey,
  normalizeKeyFromEvent
} from './keybinds.js';

export class KeybindsModalController {
  constructor(app, keybindsManager) {
    this.app = app;
    this.kb = keybindsManager;
    this.isOpen = false;
    this._initialized = false;

    this.activeSubView = 'binds'; // 'binds' | 'ignore'
    this.activeCategory = 'all';
    this.searchQuery = '';
    this.draft = null;
    this.isDirty = false;
    this.lastConflictReport = null;
    this.showConflictPanel = false;

    // Recording state: { mode: 'slot' | 'ignore', actionId?: string, slot?: number, pendingGesture?: string, keyHeld?: object, dragTriggered?: boolean }
    this.recording = null;
    this._dragStart = null;
  }

  init() {
    if (this._initialized) return;
    this._initialized = true;

    this.modal = document.getElementById('modal-keybinds');
    this.handle = document.getElementById('handle-keybinds');
    this.btnOpenFromTab = document.getElementById('btn-open-keybinds-modal');
    this.btnClose = document.getElementById('btn-close-keybinds');
    this.btnCancel = document.getElementById('btn-kb-cancel');
    this.btnSave = document.getElementById('btn-kb-save');
    this.btnResetAll = document.getElementById('btn-kb-reset-all');
    this.btnCheckConflicts = document.getElementById('btn-kb-check-conflicts');
    this.unsavedBadge = document.getElementById('kb-unsaved-badge');

    this.btnTabBinds = document.getElementById('btn-kb-tab-binds');
    this.btnTabIgnore = document.getElementById('btn-kb-tab-ignore');
    this.viewBinds = document.getElementById('kb-view-binds');
    this.viewIgnore = document.getElementById('kb-view-ignore');

    this.filterBar = document.getElementById('kb-filter-bar');
    this.catBar = document.getElementById('kb-category-pills');
    this.searchInput = document.getElementById('kb-search-input');

    this.conflictBanner = document.getElementById('kb-conflict-banner');
    this.bindsBody = document.getElementById('kb-binds-body');

    this.captureDock = document.getElementById('kb-capture-dock');
    this.captureTitle = document.getElementById('kb-capture-title');
    this.capturePreview = document.getElementById('kb-capture-preview');
    this.captureDragPad = document.getElementById('kb-drag-pad');
    this.captureGestureBar = document.getElementById('kb-gesture-chips');
    this.btnCaptureClear = document.getElementById('btn-kb-capture-clear');
    this.btnCaptureEsc = document.getElementById('btn-kb-capture-esc');
    this.btnCaptureCancel = document.getElementById('btn-kb-capture-cancel');

    // Ignore view elements
    this.chkAutoIgnore = document.getElementById('kb-auto-ignore-custom');
    this.btnAddIgnore = document.getElementById('btn-kb-add-ignore');
    this.btnClearUserIgnores = document.getElementById('btn-kb-clear-ignores');
    this.autoIgnorePreview = document.getElementById('kb-auto-ignore-preview');
    this.userIgnoreList = document.getElementById('kb-user-ignore-list');
    this.coreIgnoreList = document.getElementById('kb-core-ignore-list');

    this.footerSummary = document.getElementById('kb-footer-summary');

    if (this.modal && this.handle && typeof this.app?._makeDraggable === 'function') {
      this.app._makeDraggable(this.modal, this.handle);
    }

    this._bindEvents();
    this.renderSummaryTab();
  }

  _bindEvents() {
    this.btnOpenFromTab?.addEventListener('click', () => this.openModal());
    this.btnClose?.addEventListener('click', () => this.closeModal(true));
    this.btnCancel?.addEventListener('click', () => this.closeModal(true));

    this.btnSave?.addEventListener('click', () => this.saveDraft());
    this.btnCheckConflicts?.addEventListener('click', () => this.runConflictCheck(true));

    this.btnResetAll?.addEventListener('click', () => {
      if (!this.draft) return;
      this.stopRecording();
      for (const act of this.kb.actions) {
        this.draft.bindings[act.id] = [cloneDescriptor(act.defaults[0]), cloneDescriptor(act.defaults[1])];
      }
      if (this.activeSubView === 'ignore') {
        this.draft.autoIgnoreCustom = true;
        this.draft.customIgnores = [];
      }
      this.isDirty = true;
      this.lastConflictReport = analyzeConflicts(this.draft.bindings, this.kb.actions);
      this.renderModal();
      this.app?._status?.('DRAFT RESET TO DEFAULTS (PRESS SAVE TO APPLY)');
    });

    this.btnTabBinds?.addEventListener('click', () => {
      this.stopRecording();
      this.activeSubView = 'binds';
      this.renderModal();
    });

    this.btnTabIgnore?.addEventListener('click', () => {
      this.stopRecording();
      this.activeSubView = 'ignore';
      this.renderModal();
    });

    this.searchInput?.addEventListener('input', (e) => {
      this.searchQuery = String(e.target.value || '').trim().toLowerCase();
      this._renderBindsBody();
    });

    this.chkAutoIgnore?.addEventListener('change', (e) => {
      if (!this.draft) return;
      this.draft.autoIgnoreCustom = Boolean(e.target.checked);
      this.isDirty = true;
      this._renderIgnoreView();
      this._updateDirtyUI();
    });

    this.btnAddIgnore?.addEventListener('click', () => {
      this.startIgnoreRecording();
    });

    this.btnClearUserIgnores?.addEventListener('click', () => {
      if (!this.draft) return;
      this.draft.customIgnores = [];
      this.isDirty = true;
      this._renderIgnoreView();
      this._updateDirtyUI();
    });

    this.btnCaptureClear?.addEventListener('click', () => {
      if (!this.recording || this.recording.mode !== 'slot' || !this.draft) return;
      const { actionId, slot } = this.recording;
      const pair = this.draft.bindings[actionId];
      if (pair) {
        pair[slot] = null;
        this.isDirty = true;
      }
      this.stopRecording();
      this.lastConflictReport = analyzeConflicts(this.draft.bindings, this.kb.actions);
      this.renderModal();
    });

    this.btnCaptureEsc?.addEventListener('click', () => {
      if (!this.recording || !this.draft) return;
      this._commitCapturedDescriptor({
        key: 'escape',
        code: 'Escape',
        ctrl: false,
        shift: false,
        alt: false,
        gesture: this.recording.pendingGesture || 'press'
      });
    });

    this.btnCaptureCancel?.addEventListener('click', () => {
      this.stopRecording();
      this.renderModal();
    });

    this.captureGestureBar?.addEventListener('click', (e) => {
      const btn = e.target.closest('button[data-gesture]');
      if (!btn || !this.recording) return;
      this.recording.pendingGesture = btn.dataset.gesture;
      this._renderCaptureDock();
    });

    // Global capture-phase keydown/keyup & pointer drag listener for recording
    window.addEventListener('keydown', (e) => this._onRecordKeyDown(e), { capture: true });
    window.addEventListener('keyup', (e) => this._onRecordKeyUp(e), { capture: true });
    window.addEventListener('wheel', (e) => this._onRecordWheel(e), { capture: true, passive: false });

    const onPadPointerDown = (e) => {
      if (!this.isOpen || !this.recording) return;
      if (e.target.closest('button, input, select')) return;
      this._dragStart = { x: e.clientX, y: e.clientY };
    };
    const onPadPointerMove = (e) => {
      if (!this.isOpen || !this.recording || !this._dragStart) return;
      const dist = Math.hypot(e.clientX - this._dragStart.x, e.clientY - this._dragStart.y);
      if (dist >= 6 && this.recording.keyHeld) {
        const held = this.recording.keyHeld;
        this._dragStart = null;
        this._commitCapturedDescriptor({
          key: held.key,
          code: held.code,
          ctrl: held.ctrl,
          shift: held.shift,
          alt: held.alt,
          gesture: 'drag'
        });
      }
    };
    const onPadPointerUp = () => {
      this._dragStart = null;
    };

    this.modal?.addEventListener('pointerdown', onPadPointerDown, { capture: true });
    window.addEventListener('pointermove', onPadPointerMove, { capture: true });
    window.addEventListener('pointerup', onPadPointerUp, { capture: true });

    // Scroll wheel over capture pad captures +WHEEL even without pre-toggling gesture
    this.captureDragPad?.addEventListener('wheel', (e) => {
      if (!this.isOpen || !this.recording) return;
      e.preventDefault();
      e.stopPropagation();
      const ctrl = Boolean(e.ctrlKey || e.metaKey);
      const shift = Boolean(e.shiftKey);
      const alt = Boolean(e.altKey);
      const held = this.recording.keyHeld;
      if (held && !isModifierKeyName(held.key)) {
        this._commitCapturedDescriptor({
          key: held.key,
          code: held.code,
          ctrl: held.ctrl,
          shift: held.shift,
          alt: held.alt,
          gesture: 'wheel'
        });
      } else if (ctrl || shift || alt) {
        const modKey = ctrl ? 'control' : (shift ? 'shift' : 'alt');
        this._commitCapturedDescriptor({
          key: modKey,
          code: '',
          ctrl,
          shift,
          alt,
          gesture: 'wheel'
        });
      }
    }, { passive: false });
  }

  openModal() {
    if (!this.modal) return;
    this.isOpen = true;
    this.activeSubView = 'binds';
    this.activeCategory = 'all';
    this.searchQuery = '';
    if (this.searchInput) this.searchInput.value = '';
    this.draft = this.kb.createDraft();
    this.isDirty = false;
    this.showConflictPanel = false;
    this.lastConflictReport = analyzeConflicts(this.draft.bindings, this.kb.actions);
    this.stopRecording();

    // Reset center position cleanly on open
    this.modal.style.left = '50%';
    this.modal.style.top = '50%';
    this.modal.style.transform = 'translate(-50%, -50%)';
    this.modal.style.right = 'auto';
    this.modal.style.bottom = 'auto';

    // Reset held engine keys so nothing gets stuck while modal is open
    this.app?.engine?._resetInteractionState?.({ cancelActive: false });

    this.modal.classList.remove('hidden');
    this.renderModal();
  }

  closeModal(force = false) {
    if (!this.modal) return;
    if (this.recording && !force) {
      this.stopRecording();
      this.renderModal();
      return;
    }
    this.stopRecording();
    this.isOpen = false;
    this.kb.isRecordingModal = false;
    this.draft = null;
    this.isDirty = false;
    this.modal.classList.add('hidden');
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    window.focus();
  }

  saveDraft() {
    if (!this.draft) return;
    this.stopRecording();
    this.lastConflictReport = analyzeConflicts(this.draft.bindings, this.kb.actions);
    this.kb.commitDraft(this.draft);
    this.draft = this.kb.createDraft();
    this.isDirty = false;
    this.renderSummaryTab();
    this.renderModal();

    if (this.btnSave) {
      const orig = 'SAVE';
      this.btnSave.textContent = 'SAVED!';
      this.btnSave.classList.add('is-saved-flash');
      setTimeout(() => {
        if (this.btnSave) {
          this.btnSave.classList.remove('is-saved-flash');
          this.btnSave.textContent = orig;
        }
      }, 900);
    }

    const hc = this.lastConflictReport.hardConflicts.length;
    this.app?._status?.(hc > 0 ? `KEYBINDS SAVED (${hc} CONFLICTS)` : 'KEYBINDS SAVED');
  }

  runConflictCheck(openPanel = true) {
    if (!this.draft) return;
    this.lastConflictReport = analyzeConflicts(this.draft.bindings, this.kb.actions);
    if (openPanel) this.showConflictPanel = true;
    this.renderModal();
    const { hardConflicts, warnings, decoupledShares } = this.lastConflictReport;
    this.app?._status?.(
      `CONFLICT CHECK: ${hardConflicts.length} CONFLICTS · ${warnings.length} WARNINGS · ${decoupledShares.length} DECOUPLED`
    );
  }

  startSlotRecording(actionId, slot) {
    const act = ACTION_BY_ID[actionId];
    if (!act) return;
    const defaultGesture = act.type === 'hold' ? 'hold' : (act.type === 'drag' ? 'drag' : (act.type === 'wheel' ? 'wheel' : (act.type === 'double' ? 'double' : 'press')));
    this.recording = {
      mode: 'slot',
      actionId,
      slot,
      pendingGesture: defaultGesture,
      keyHeld: null
    };
    this.kb.isRecordingModal = true;
    this._dragStart = null;
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    this.renderModal();
  }

  startIgnoreRecording() {
    this.recording = {
      mode: 'ignore',
      pendingGesture: 'press',
      keyHeld: null
    };
    this.kb.isRecordingModal = true;
    this._dragStart = null;
    if (document.activeElement && document.activeElement !== document.body) {
      document.activeElement.blur();
    }
    this.renderModal();
  }

  stopRecording() {
    this.recording = null;
    this._dragStart = null;
    this.kb.isRecordingModal = false;
  }

  _commitCapturedDescriptor(rawDesc) {
    if (!this.recording || !this.draft) return;
    const desc = cloneDescriptor(rawDesc);
    if (!desc) return;

    if (this.recording.mode === 'ignore') {
      if (isReservedSafeKey(desc)) {
        this.app?._status?.('DEVTOOLS / SYSTEM SHORTCUT CANNOT BE BLOCKED');
        this.stopRecording();
        this.renderModal();
        return;
      }
      const exists = this.draft.customIgnores.some((it) => descriptorsEqual(it.binding, desc));
      if (!exists) {
        this.draft.customIgnores.push({
          id: `ign_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          label: formatDescriptor(desc),
          reason: 'Manual Ignore Rule',
          binding: desc
        });
        this.isDirty = true;
      }
      this.stopRecording();
      this.renderModal();
      return;
    }

    const { actionId, slot } = this.recording;
    if (!this.draft.bindings[actionId]) {
      const act = ACTION_BY_ID[actionId];
      this.draft.bindings[actionId] = act ? [cloneDescriptor(act.defaults[0]), cloneDescriptor(act.defaults[1])] : [null, null];
    }
    this.draft.bindings[actionId][slot] = desc;
    this.isDirty = true;
    this.stopRecording();
    this.lastConflictReport = analyzeConflicts(this.draft.bindings, this.kb.actions);
    this.renderModal();
  }

  _onRecordKeyDown(e) {
    if (!this.isOpen) return;

    // Close modal cleanly with Escape when not actively recording
    if (!this.recording) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        this.closeModal(false);
      }
      return;
    }

    // While recording a slot or ignore rule:
    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      this.stopRecording();
      this.renderModal();
      return;
    }

    e.preventDefault();
    e.stopPropagation();

    const lowKey = normalizeKeyFromEvent(e);
    if (!lowKey) return;

    const heldObj = {
      key: lowKey,
      code: e.code || '',
      ctrl: lowKey === 'control' ? true : Boolean(e.ctrlKey || e.metaKey),
      shift: lowKey === 'shift' ? true : Boolean(e.shiftKey),
      alt: lowKey === 'alt' ? true : Boolean(e.altKey)
    };
    this.recording.keyHeld = heldObj;
    this._renderCaptureDock();
  }

  _onRecordKeyUp(e) {
    if (!this.isOpen || !this.recording) return;
    e.preventDefault();
    e.stopPropagation();

    const held = this.recording.keyHeld;
    if (!held) return;

    const upKey = normalizeKeyFromEvent(e);
    const g = this.recording.pendingGesture || 'press';

    // If user released a standalone modifier (Alt / Shift / Ctrl) on a hold/drag/wheel action without pressing another key:
    if (isModifierKeyName(held.key)) {
      if (upKey !== held.key) return;
      if (g === 'hold' || g === 'drag' || g === 'wheel' || this.recording.mode === 'ignore') {
        this._commitCapturedDescriptor({
          key: held.key,
          code: held.code,
          ctrl: held.key === 'control',
          shift: held.key === 'shift',
          alt: held.key === 'alt',
          gesture: g
        });
        return;
      }
      // Modifier released without companion key on a 'press' action -> reset preview
      this.recording.keyHeld = null;
      this._renderCaptureDock();
      return;
    }

    // Commit captured non-modifier key (e.g. Ctrl+Z, Shift+1, Ctrl+Shift+S, or Z+Drag if dragged first)
    if (upKey === held.key || isModifierKeyName(upKey)) {
      this._commitCapturedDescriptor({
        key: held.key,
        code: held.code,
        ctrl: held.ctrl,
        shift: held.shift,
        alt: held.alt,
        gesture: g
      });
    }
  }

  _onRecordWheel(e) {
    if (!this.isOpen || !this.recording) return;
    if (this.recording.pendingGesture !== 'wheel') return;
    e.preventDefault();
    e.stopPropagation();
    const ctrl = Boolean(e.ctrlKey || e.metaKey);
    const shift = Boolean(e.shiftKey);
    const alt = Boolean(e.altKey);
    const held = this.recording.keyHeld;
    if (held && !isModifierKeyName(held.key)) {
      this._commitCapturedDescriptor({
        key: held.key,
        code: held.code,
        ctrl: held.ctrl,
        shift: held.shift,
        alt: held.alt,
        gesture: 'wheel'
      });
    } else if (ctrl || shift || alt) {
      const modKey = ctrl ? 'control' : (shift ? 'shift' : 'alt');
      this._commitCapturedDescriptor({
        key: modKey,
        code: '',
        ctrl,
        shift,
        alt,
        gesture: 'wheel'
      });
    }
  }

  renderModal() {
    if (!this.modal || !this.draft) return;

    this._updateDirtyUI();

    // Subtabs
    const customIgnoreCount = this.draft.customIgnores.length;
    if (this.btnTabBinds) {
      this.btnTabBinds.classList.toggle('active', this.activeSubView === 'binds');
    }
    if (this.btnTabIgnore) {
      this.btnTabIgnore.classList.toggle('active', this.activeSubView === 'ignore');
      this.btnTabIgnore.textContent = customIgnoreCount > 0 ? `IGNORE LIST (${customIgnoreCount})` : 'IGNORE LIST';
    }

    if (this.viewBinds) this.viewBinds.classList.toggle('hidden', this.activeSubView !== 'binds');
    if (this.viewIgnore) this.viewIgnore.classList.toggle('hidden', this.activeSubView !== 'ignore');
    if (this.filterBar) this.filterBar.classList.toggle('hidden', this.activeSubView !== 'binds');

    this._renderCategoryPills();
    this._renderCaptureDock();
    this._renderConflictBanner();

    if (this.activeSubView === 'binds') {
      this._renderBindsBody();
    } else {
      this._renderIgnoreView();
    }

    if (this.footerSummary) {
      const modCount = this.kb.countModified(this.draft.bindings);
      const hc = this.lastConflictReport?.hardConflicts?.length || 0;
      const dc = this.lastConflictReport?.decoupledShares?.length || 0;
      this.footerSummary.textContent = `${this.kb.actions.length} ACTIONS · ${modCount} MODIFIED · ${hc} CONFLICTS · ${dc} DECOUPLED`;
    }
  }

  _updateDirtyUI() {
    if (this.unsavedBadge) {
      this.unsavedBadge.classList.toggle('hidden', !this.isDirty);
    }
    if (this.btnSave) {
      this.btnSave.classList.toggle('is-dirty', this.isDirty);
      if (!this.btnSave.classList.contains('is-saved-flash')) {
        this.btnSave.textContent = this.isDirty ? 'SAVE *' : 'SAVE';
      }
    }
  }

  _renderCategoryPills() {
    if (!this.catBar) return;
    this.catBar.innerHTML = '';
    const cats = [{ id: 'all', label: 'ALL' }, ...CATEGORY_ORDER.map((c) => ({
      id: c.id,
      label: c.id === 'edit_file' ? 'EDIT / FILE' : (c.id === 'subtools' ? 'SUBTOOLS / TIPS' : c.id.toUpperCase())
    }))];

    cats.forEach((c) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'kb-cat-pill';
      if (this.activeCategory === c.id) btn.classList.add('active');
      btn.textContent = c.label;
      btn.onclick = () => {
        this.activeCategory = c.id;
        this._renderCategoryPills();
        this._renderBindsBody();
      };
      this.catBar.appendChild(btn);
    });
  }

  _renderCaptureDock() {
    if (!this.captureDock) return;
    if (!this.recording) {
      this.captureDock.classList.add('hidden');
      return;
    }
    this.captureDock.classList.remove('hidden');

    if (this.recording.mode === 'ignore') {
      if (this.captureTitle) {
        this.captureTitle.textContent = 'RECORDING: ADD BROWSER IGNORE RULE';
      }
      if (this.captureGestureBar) this.captureGestureBar.classList.add('hidden');
      if (this.btnCaptureClear) this.btnCaptureClear.classList.add('hidden');
      if (this.btnCaptureEsc) this.btnCaptureEsc.classList.add('hidden');
    } else {
      const act = ACTION_BY_ID[this.recording.actionId];
      if (this.captureTitle) {
        this.captureTitle.textContent = `LISTENING: ${act?.label?.toUpperCase() || this.recording.actionId} · SLOT ${this.recording.slot + 1}`;
      }
      if (this.captureGestureBar) {
        this.captureGestureBar.classList.remove('hidden');
        this.captureGestureBar.querySelectorAll('button[data-gesture]').forEach((btn) => {
          btn.classList.toggle('active', btn.dataset.gesture === this.recording.pendingGesture);
        });
      }
      if (this.btnCaptureClear) this.btnCaptureClear.classList.remove('hidden');
      if (this.btnCaptureEsc) {
        this.btnCaptureEsc.classList.remove('hidden');
      }
    }

    if (this.capturePreview) {
      if (this.recording.keyHeld) {
        const h = this.recording.keyHeld;
        const previewDesc = {
          key: h.key,
          code: h.code,
          ctrl: h.ctrl,
          shift: h.shift,
          alt: h.alt,
          gesture: this.recording.pendingGesture || 'press'
        };
        this.capturePreview.textContent = `HELD: ${formatDescriptor(previewDesc)} (RELEASE OR DRAG PAD)`;
      } else {
        this.capturePreview.textContent = 'PRESS KEY OR COMBO (CTRL+Z, SHIFT+1, CTRL+SHIFT+S)... OR HOLD KEY + DRAG PAD';
      }
    }
  }

  _renderConflictBanner() {
    if (!this.conflictBanner) return;
    const rep = this.lastConflictReport;
    if (!rep) {
      this.conflictBanner.classList.add('hidden');
      return;
    }

    const hasSevere = rep.hardConflicts.length > 0 || rep.warnings.length > 0;
    if (!this.showConflictPanel && !hasSevere) {
      this.conflictBanner.classList.add('hidden');
      return;
    }

    this.conflictBanner.classList.remove('hidden');
    this.conflictBanner.classList.toggle('is-clean', rep.hardConflicts.length === 0 && rep.warnings.length === 0);
    this.conflictBanner.classList.toggle('has-hard-conflict', rep.hardConflicts.length > 0);

    const headerHtml = `
      <div class="kb-conflict-head">
        <div class="kb-conflict-summary">
          <span class="kb-cbadge kb-cbadge-red">${rep.hardConflicts.length} CONFLICTS</span>
          <span class="kb-cbadge kb-cbadge-amber">${rep.warnings.length} WARNINGS</span>
          <span class="kb-cbadge kb-cbadge-safe">${rep.decoupledShares.length} DECOUPLED (SAFE)</span>
        </div>
        <button type="button" id="btn-kb-close-conflict-banner" class="mini-btn" style="font-size:8px;padding:1px 6px;">HIDE</button>
      </div>
    `;

    let listHtml = '';
    if (rep.hardConflicts.length === 0 && rep.warnings.length === 0) {
      listHtml += `<div class="kb-conflict-line is-safe">ALL ACTIVE KEYBINDS ARE VALID — ZERO OVERLAPPING CONFLICTS.</div>`;
    }
    rep.hardConflicts.forEach((c) => {
      listHtml += `<div class="kb-conflict-line is-hard" data-jump-action="${c.a.act.id}"><b>CONFLICT:</b> ${this._esc(c.message)} <span class="kb-jump-hint">[JUMP]</span></div>`;
    });
    rep.warnings.forEach((w) => {
      listHtml += `<div class="kb-conflict-line is-warn" data-jump-action="${w.a.act.id}"><b>WARN:</b> ${this._esc(w.message)} <span class="kb-jump-hint">[JUMP]</span></div>`;
    });
    if (this.showConflictPanel && rep.decoupledShares.length > 0) {
      rep.decoupledShares.forEach((d) => {
        listHtml += `<div class="kb-conflict-line is-safe" data-jump-action="${d.a.act.id}"><b>DECOUPLED:</b> ${this._esc(d.message)}</div>`;
      });
    }

    this.conflictBanner.innerHTML = `${headerHtml}<div class="kb-conflict-list">${listHtml}</div>`;
    document.getElementById('btn-kb-close-conflict-banner')?.addEventListener('click', () => {
      this.showConflictPanel = false;
      this._renderConflictBanner();
    });

    this.conflictBanner.querySelectorAll('[data-jump-action]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.dataset.jumpAction;
        this.activeSubView = 'binds';
        this.activeCategory = 'all';
        this.searchQuery = '';
        if (this.searchInput) this.searchInput.value = '';
        this.renderModal();
        const row = this.bindsBody?.querySelector(`[data-action-id="${id}"]`);
        if (row) {
          row.scrollIntoView({ behavior: 'smooth', block: 'center' });
          row.classList.add('kb-row-flash');
          setTimeout(() => row.classList.remove('kb-row-flash'), 1200);
        }
      });
    });
  }

  _renderBindsBody() {
    if (!this.bindsBody || !this.draft) return;
    this.bindsBody.innerHTML = '';

    const rep = this.lastConflictReport || analyzeConflicts(this.draft.bindings, this.kb.actions);
    const query = this.searchQuery;

    let renderedAny = false;
    CATEGORY_ORDER.forEach((cat) => {
      if (this.activeCategory !== 'all' && this.activeCategory !== cat.id) return;

      const items = this.kb.actions.filter((act) => {
        if (act.category !== cat.id) return false;
        if (!query) return true;
        const pair = this.draft.bindings[act.id] || act.defaults;
        const s1 = formatDescriptor(pair[0]).toLowerCase();
        const s2 = formatDescriptor(pair[1]).toLowerCase();
        const scopeLbl = (SCOPE_META[act.scope]?.label || act.scope).toLowerCase();
        return (
          act.label.toLowerCase().includes(query) ||
          act.note.toLowerCase().includes(query) ||
          s1.includes(query) ||
          s2.includes(query) ||
          scopeLbl.includes(query)
        );
      });

      if (items.length === 0) return;
      renderedAny = true;

      const sec = document.createElement('div');
      sec.className = 'kb-category-block';

      const head = document.createElement('div');
      head.className = 'kb-category-title';
      head.textContent = cat.label;
      sec.appendChild(head);

      items.forEach((act) => {
        const pair = this.draft.bindings[act.id] || [null, null];
        const isModified = this.kb.isActionModified(act.id, this.draft.bindings);
        const sev = rep.actionSeverity?.[act.id];
        const scopeInfo = SCOPE_META[act.scope] || { label: act.scope, hint: '' };

        const row = document.createElement('div');
        row.className = 'kb-row';
        row.dataset.actionId = act.id;
        if (isModified) row.classList.add('is-modified');
        if (sev?.level === 'conflict') row.classList.add('is-conflict');
        else if (sev?.level === 'warning') row.classList.add('is-warning');

        // Col 1: Label & note & badges
        const infoCol = document.createElement('div');
        infoCol.className = 'kb-col-action';
        const titleLine = document.createElement('div');
        titleLine.className = 'kb-action-name';
        titleLine.textContent = act.label;

        if (isModified) {
          const modTag = document.createElement('span');
          modTag.className = 'kb-tag kb-tag-mod';
          modTag.textContent = 'MOD';
          titleLine.appendChild(modTag);
        }
        if (sev?.level === 'conflict') {
          const cTag = document.createElement('span');
          cTag.className = 'kb-tag kb-tag-conflict';
          cTag.textContent = 'CONFLICT';
          cTag.title = sev.notes.map((n) => n.text).join('\n');
          titleLine.appendChild(cTag);
        } else if (sev?.level === 'warning') {
          const wTag = document.createElement('span');
          wTag.className = 'kb-tag kb-tag-warn';
          wTag.textContent = 'OVERLAP';
          wTag.title = sev.notes.map((n) => n.text).join('\n');
          titleLine.appendChild(wTag);
        } else if (sev?.level === 'decoupled') {
          const dTag = document.createElement('span');
          dTag.className = 'kb-tag kb-tag-decoupled';
          dTag.textContent = 'DECOUPLED';
          dTag.title = sev.notes.map((n) => n.text).join('\n');
          titleLine.appendChild(dTag);
        }

        const noteLine = document.createElement('div');
        noteLine.className = 'kb-action-note';
        noteLine.textContent = act.note;
        infoCol.appendChild(titleLine);
        infoCol.appendChild(noteLine);

        // Col 2: Context / Scope
        const scopeCol = document.createElement('div');
        scopeCol.className = 'kb-col-scope';
        const scopePill = document.createElement('span');
        scopePill.className = 'kb-scope-badge';
        scopePill.textContent = scopeInfo.label;
        scopePill.title = scopeInfo.hint;
        scopeCol.appendChild(scopePill);

        // Col 3 & 4: Slot 1 & Slot 2 buttons
        const makeSlotCell = (slotIdx) => {
          const wrap = document.createElement('div');
          wrap.className = 'kb-col-slot';

          const desc = pair[slotIdx];
          const isListeningThis =
            this.recording &&
            this.recording.mode === 'slot' &&
            this.recording.actionId === act.id &&
            this.recording.slot === slotIdx;

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.className = 'kb-slot-btn';
          if (!desc) btn.classList.add('is-open');
          if (isListeningThis) btn.classList.add('is-listening');

          btn.textContent = isListeningThis
            ? 'LISTENING...'
            : (desc ? formatDescriptor(desc) : '+ OPEN');
          btn.title = desc
            ? `Click to rebind Slot ${slotIdx + 1} (Default: ${formatDescriptor(act.defaults[slotIdx])})`
            : `Click to assign secondary keybind (Slot 2)`;
          btn.onclick = () => {
            if (isListeningThis) {
              this.stopRecording();
              this.renderModal();
            } else {
              this.startSlotRecording(act.id, slotIdx);
            }
          };
          wrap.appendChild(btn);

          if (desc) {
            const clr = document.createElement('button');
            clr.type = 'button';
            clr.className = 'kb-slot-clear';
            clr.textContent = '×';
            clr.title = `Clear Slot ${slotIdx + 1}`;
            clr.onclick = (ev) => {
              ev.stopPropagation();
              this.stopRecording();
              this.draft.bindings[act.id][slotIdx] = null;
              this.isDirty = true;
              this.lastConflictReport = analyzeConflicts(this.draft.bindings, this.kb.actions);
              this.renderModal();
            };
            wrap.appendChild(clr);
          }

          return wrap;
        };

        // Col 5: Return to Default per row
        const resetCol = document.createElement('div');
        resetCol.className = 'kb-col-reset';
        const btnResetRow = document.createElement('button');
        btnResetRow.type = 'button';
        btnResetRow.className = 'kb-row-reset-btn';
        btnResetRow.textContent = 'DEFAULT';
        btnResetRow.disabled = !isModified;
        btnResetRow.title = `Return "${act.label}" to default: ${formatDescriptor(act.defaults[0])}${act.defaults[1] ? ' / ' + formatDescriptor(act.defaults[1]) : ''}`;
        btnResetRow.onclick = () => {
          this.stopRecording();
          this.draft.bindings[act.id] = [
            cloneDescriptor(act.defaults[0]),
            cloneDescriptor(act.defaults[1])
          ];
          this.isDirty = true;
          this.lastConflictReport = analyzeConflicts(this.draft.bindings, this.kb.actions);
          this.renderModal();
        };
        resetCol.appendChild(btnResetRow);

        row.appendChild(infoCol);
        row.appendChild(scopeCol);
        row.appendChild(makeSlotCell(0));
        row.appendChild(makeSlotCell(1));
        row.appendChild(resetCol);
        sec.appendChild(row);
      });

      this.bindsBody.appendChild(sec);
    });

    if (!renderedAny) {
      const empty = document.createElement('div');
      empty.className = 'kb-empty-state';
      empty.textContent = 'NO MATCHING ACTIONS OR KEYBINDS FOUND.';
      this.bindsBody.appendChild(empty);
    }
  }

  _renderIgnoreView() {
    if (!this.draft) return;

    if (this.chkAutoIgnore) {
      this.chkAutoIgnore.checked = Boolean(this.draft.autoIgnoreCustom);
    }

    if (this.btnAddIgnore) {
      const isRecIgn = this.recording?.mode === 'ignore';
      this.btnAddIgnore.classList.toggle('is-listening', isRecIgn);
      this.btnAddIgnore.textContent = isRecIgn ? 'LISTENING... PRESS KEY/COMBO' : '+ ADD KEY TO IGNORE LIST';
    }

    // Auto-protected custom bindings preview
    if (this.autoIgnorePreview) {
      const customList = this.kb.getCustomBindingsList(this.draft.bindings);
      if (!this.draft.autoIgnoreCustom) {
        this.autoIgnorePreview.innerHTML = '<span class="kb-ignore-empty">AUTO-PROTECTION DISABLED — ONLY MANUAL &amp; CORE RULES APPLY.</span>';
      } else if (customList.length === 0) {
        this.autoIgnorePreview.innerHTML = '<span class="kb-ignore-empty">NO CUSTOM KEYBINDS YET. ANY NEW CUSTOM COMBO YOU ASSIGN IS AUTO-PROTECTED HERE.</span>';
      } else {
        this.autoIgnorePreview.innerHTML = customList
          .map((item) => `<span class="kb-auto-ign-chip" title="${this._esc(item.label)}"><b>${this._esc(formatDescriptor(item.binding))}</b> (${this._esc(item.label)})</span>`)
          .join('');
      }
    }

    // Manual User Ignore entries
    if (this.userIgnoreList) {
      this.userIgnoreList.innerHTML = '';
      if (this.draft.customIgnores.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'kb-ignore-empty';
        empty.textContent = 'NO MANUAL IGNORE ENTRIES ADDED. CLICK "+ ADD KEY TO IGNORE LIST" TO BLOCK A BROWSER SHORTCUT.';
        this.userIgnoreList.appendChild(empty);
      } else {
        this.draft.customIgnores.forEach((entry, idx) => {
          const row = document.createElement('div');
          row.className = 'kb-ignore-row';

          const keySpan = document.createElement('span');
          keySpan.className = 'kb-ignore-key';
          keySpan.textContent = formatDescriptor(entry.binding);

          const descSpan = document.createElement('span');
          descSpan.className = 'kb-ignore-desc';
          descSpan.textContent = entry.reason || 'Browser default suppressed (preventDefault)';

          const rmBtn = document.createElement('button');
          rmBtn.type = 'button';
          rmBtn.className = 'kb-row-reset-btn';
          rmBtn.textContent = 'REMOVE';
          rmBtn.onclick = () => {
            this.draft.customIgnores.splice(idx, 1);
            this.isDirty = true;
            this._renderIgnoreView();
            this._updateDirtyUI();
          };

          row.appendChild(keySpan);
          row.appendChild(descSpan);
          row.appendChild(rmBtn);
          this.userIgnoreList.appendChild(row);
        });
      }
    }

    // Core built-in ignore list
    if (this.coreIgnoreList) {
      this.coreIgnoreList.innerHTML = '';
      CORE_BROWSER_IGNORES.forEach((item) => {
        const row = document.createElement('div');
        row.className = 'kb-ignore-row is-core';
        row.innerHTML = `
          <span class="kb-ignore-key">${this._esc(item.label.toUpperCase())}</span>
          <span class="kb-ignore-desc">${this._esc(item.desc)}</span>
          <span class="kb-tag">CORE</span>
        `;
        this.coreIgnoreList.appendChild(row);
      });
    }
  }

  // Updates the live keybind summary inside Settings -> KEYS tab
  renderSummaryTab() {
    const statusEl = document.getElementById('keys-tab-status-line');
    if (statusEl) {
      const mod = this.kb.countModified();
      const ign = this.kb.customIgnores.length;
      statusEl.textContent = mod === 0 && ign === 0
        ? 'DEFAULT PRESET · 2 SLOTS/ACTION'
        : `${mod} CUSTOM · ${ign} IGNORED`;
    }

    const fmt = (id) => this.kb.formatPairSummary(id);
    const f1 = (id) => {
      const p = this.kb.getPair(id);
      return p[0] ? `[${formatDescriptor(p[0])}]` : (p[1] ? `[${formatDescriptor(p[1])}]` : '[NONE]');
    };

    const toolsListEl = document.getElementById('keys-summary-tools');
    if (toolsListEl) {
      const rows = [
        [`${f1('tool_brush')} / ${f1('tool_wireframe')}`, 'PAINT / WIREFRAME'],
        [fmt('tool_lasso'), 'LASSO SELECT'],
        [fmt('tool_smudge'), 'SMUDGE'],
        [`${fmt('tool_eraser')} (${f1('edit_cut')} CUT)`, 'ERASER'],
        [fmt('tool_liquify'), 'LIQUIFY'],
        [fmt('tool_fluid'), 'FLUID PAINT'],
        [fmt('tool_air'), 'WATERCOLOR'],
        [fmt('tool_sumi'), 'SUMI-E INK'],
        [fmt('tool_dry'), 'DRY MEDIA'],
        [`${f1('subtool_inkdry_1').replace('1', '1..5')}`, 'SUMI / DRY SUBTOOLS'],
        [`${f1('subtool_fluid_1').replace('1', '1..5')}`, 'FLUID / OIL SUBTOOLS'],
        [fmt('subtool_sumi_dry_toggle'), 'SUMI <-> DRY TOGGLE'],
        [`${f1('tip_slot_1').replace('1', '1..6')}`, 'BRUSH TIP TEXTURE'],
        [fmt('toggle_ref_layer'), 'REF LAYER <-> PAINT'],
        [fmt('eyedropper_hold'), 'EYEDROPPER PICK'],
        [`${fmt('brush_size_down')} / ${fmt('brush_size_up')}`, 'BRUSH SIZE - / +'],
        [`${fmt('brush_opacity_down')} / ${fmt('brush_opacity_up')}`, 'OPACITY - / +'],
        [fmt('stroke_axis_lock'), 'AXIS-LOCKED LINES']
      ];
      toolsListEl.innerHTML = rows
        .map(([k, lbl]) => `<div class="hotkey-item"><span>${this._esc(k)}</span> <span>${this._esc(lbl)}</span></div>`)
        .join('');
    }

    const viewListEl = document.getElementById('keys-summary-view');
    if (viewListEl) {
      const rows = [
        [fmt('view_pan_drag'), 'PAN (OR 2-FINGER)'],
        [`${fmt('view_zoom_drag')} / WHEEL`, 'ZOOM (OR PINCH)'],
        [`${fmt('view_rotate_drag')} (${f1('view_rotate_reset')})`, 'ROTATE / RESET'],
        [fmt('view_rotate_step'), 'ROTATE CANVAS +15°'],
        [fmt('view_mirror'), 'MIRROR VIEW / SEL / REF'],
        [fmt('sel_start_transform'), 'TRANSFORM GIZMO'],
        [fmt('sel_stencil_panel'), 'SELECTION / STENCIL PANEL'],
        [fmt('sel_apply_enter'), 'APPLY TRANSFORM'],
        [fmt('sel_deselect_apply'), 'DESELECT / APPLY'],
        [fmt('sel_delete'), 'DELETE SEL / REF'],
        [`${f1('edit_copy')} / ${f1('edit_cut')} / ${f1('edit_paste')}`, 'COPY / CUT / PASTE'],
        [fmt('edit_undo'), 'UNDO'],
        [fmt('edit_redo'), 'REDO'],
        [fmt('file_save'), 'SAVE PROJECT'],
        [fmt('file_export'), 'EXPORT IMAGE'],
        [fmt('cancel_close'), 'CANCEL / CLOSE'],
        [fmt('side_settings'), 'SETTINGS WINDOW'],
        [fmt('side_ref_window'), 'REFERENCE WINDOW'],
        [fmt('side_brush_textures'), 'BRUSH TEXTURES WINDOW'],
        [fmt('side_layers'), 'LAYERS WINDOW'],
        [fmt('side_colour'), 'COLOUR SLIDERS WINDOW'],
        [fmt('side_swatches'), 'SWATCHES WINDOW'],
        [fmt('quick_export'), 'QUICK EXPORT']      ];
      viewListEl.innerHTML = rows
        .map(([k, lbl]) => `<div class="hotkey-item"><span>${this._esc(k)}</span> <span>${this._esc(lbl)}</span></div>`)
        .join('');
    }
  }

  _esc(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }
}
