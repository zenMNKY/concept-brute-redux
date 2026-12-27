// Central Custom Keybinds, Conflict Analyzer & Browser-Ignore Registry

export const KEYBINDS_STORAGE_KEY = 'brute_keybinds_v1';

export const CATEGORY_ORDER = [
  { id: 'tools', label: 'TOOLS (MAIN TOOLBAR)' },
  { id: 'subtools', label: 'SUBTOOLS & BRUSH TIPS' },
  { id: 'brush', label: 'BRUSH & STROKE CONTROLS' },
  { id: 'viewport', label: 'VIEWPORT & NAVIGATION' },
  { id: 'selection', label: 'SELECTION, TRANSFORM & STENCIL' },
  { id: 'edit_file', label: 'CLIPBOARD, HISTORY & FILE' },
  { id: 'interface', label: 'INTERFACE WINDOWS (SIDE TOOLBAR)' }
];

export const SCOPE_META = {
  global_press: { label: 'GLOBAL', hint: 'Always active across workspace' },
  painting_press: { label: 'CANVAS', hint: 'Active when canvas hotkeys listen' },
  canvas_paint: { label: 'PAINT MODE', hint: 'Active while painting (not Lasso / Transform)' },
  viewport_drag: { label: 'VIEW DRAG', hint: 'Hold key + drag anywhere on canvas' },
  viewport_press: { label: 'VIEW TAP', hint: 'Double-tap key on canvas' },
  viewport_wheel: { label: 'VIEW WHEEL', hint: 'Hold modifier + mouse wheel over canvas' },
  selection_press: { label: 'SEL ACTIVE', hint: 'Active when a selection path exists' },
  floating_press: { label: 'FLOATING SEL', hint: 'Active while floating transform is open' },
  floating_or_ref_drag: { label: 'FLOAT / REF DRAG', hint: 'Hold key while dragging floating selection or Ref' },
  selection_or_ref_press: { label: 'SEL OR REF', hint: 'Active with selection path or Ref Move layer' },
  stencil_or_sel_drag: { label: 'SEL / STENCIL DRAG', hint: 'Hold modifier + drag to move path or stencil' },
  lasso_draw: { label: 'LASSO TOOL', hint: 'Active only while drawing with Lasso tool' },
  floating_gizmo: { label: 'TRANSFORM GIZMO', hint: 'Active only while scaling/rotating Transform Gizmo' },
  ref_move_drag: { label: 'REF MOVE TOOL', hint: 'Active only when dragging Reference Image' }
};

export const CORE_BROWSER_IGNORES = [
  { id: 'sys_alt', label: 'Alt (alone)', desc: 'Stops browser menu bar focus steal', binding: { key: 'alt', code: 'AltLeft', ctrl: false, shift: false, alt: true, gesture: 'hold' } },
  { id: 'sys_shift', label: 'Shift (alone)', desc: 'Stops sticky/caret browser triggers', binding: { key: 'shift', code: 'ShiftLeft', ctrl: false, shift: true, alt: false, gesture: 'hold' } },
  { id: 'sys_tab', label: 'Tab / Shift+Tab', desc: 'Stops focus jumping across UI buttons', binding: { key: 'tab', code: 'Tab', ctrl: false, shift: false, alt: false, gesture: 'press' } },
  { id: 'sys_fn_1310', label: 'F1 / F3 / F10', desc: 'Stops browser Help, Find, and Menu Bar', binding: null },
  { id: 'sys_ctrl_nums', label: 'Ctrl+1..5', desc: 'Stops browser tab switching on Fluid/Oil subtools', binding: null },
  { id: 'sys_ctrl_letters', label: 'Ctrl+A/Q/W/E/R/S/D/F/G/T/Z/Y/X/P', desc: 'Stops browser close tab, reload, save page, find, print', binding: null },
  { id: 'sys_shift_combos', label: 'Shift+* & Alt+* Combos', desc: 'Stops quick-find highlighter & browser Alt menus (keeps F11/F12 & DevTools)', binding: null },
  { id: 'sys_backspace', label: 'Backspace', desc: 'Stops browser Back navigation when not typing', binding: { key: 'backspace', code: 'Backspace', ctrl: false, shift: false, alt: false, gesture: 'press' } }
];

function b(key, opts = {}) {
  if (!key && !opts.code) return null;
  const k = typeof key === 'string' ? key.toLowerCase() : '';
  return {
    key: k,
    code: opts.code || inferCodeForKey(k),
    ctrl: Boolean(opts.ctrl),
    shift: Boolean(opts.shift),
    alt: Boolean(opts.alt),
    gesture: opts.gesture || 'press' // 'press' | 'drag' | 'hold' | 'wheel' | 'double'
  };
}

function inferCodeForKey(lowKey) {
  if (!lowKey) return '';
  if (lowKey === ' ') return 'Space';
  if (/^[a-z]$/.test(lowKey)) return `Key${lowKey.toUpperCase()}`;
  if (/^[0-9]$/.test(lowKey)) return `Digit${lowKey}`;
  if (lowKey === '[') return 'BracketLeft';
  if (lowKey === ']') return 'BracketRight';
  if (lowKey === 'delete') return 'Delete';
  if (lowKey === 'backspace') return 'Backspace';
  if (lowKey === 'enter') return 'Enter';
  if (lowKey === 'escape') return 'Escape';
  if (lowKey === 'tab') return 'Tab';
  if (lowKey === 'shift') return 'ShiftLeft';
  if (lowKey === 'alt') return 'AltLeft';
  if (lowKey === 'control' || lowKey === 'meta') return 'ControlLeft';
  if (/^f([1-9]|1[0-2])$/.test(lowKey)) return lowKey.toUpperCase();
  return '';
}

export const DEFAULT_KEYBIND_ACTIONS = [
  // 1. TOOLS
  { id: 'tool_brush', category: 'tools', label: 'Paint Brush', note: 'Switch to standard Brush tool', scope: 'global_press', type: 'press', defaults: [b('1'), null] },
  { id: 'tool_wireframe', category: 'tools', label: 'Wireframe', note: 'Switch to Wireframe polygon brush', scope: 'global_press', type: 'press', defaults: [b('2'), null] },
  { id: 'tool_lasso', category: 'tools', label: 'Lasso / Selection', note: 'Switch to Selection tool', scope: 'global_press', type: 'press', defaults: [b('3'), b('l')] },
  { id: 'tool_smudge', category: 'tools', label: 'Smudge', note: 'Switch to Smudge tool', scope: 'global_press', type: 'press', defaults: [b('4'), null] },
  { id: 'tool_eraser', category: 'tools', label: 'Eraser', note: 'Switch to Eraser tool', scope: 'global_press', type: 'press', defaults: [b('5'), b('x')] },
  { id: 'tool_liquify', category: 'tools', label: 'Liquify', note: 'Switch to Liquify warp tool', scope: 'global_press', type: 'press', defaults: [b('6'), b('g')] },
  { id: 'tool_fluid', category: 'tools', label: 'Fluid / Oil Paint', note: 'Switch to Fluid & Oil Paint suite', scope: 'global_press', type: 'press', defaults: [b('7'), b('f')] },
  { id: 'tool_air', category: 'tools', label: 'Watercolor / Air', note: 'Switch to Air Watercolor tool', scope: 'global_press', type: 'press', defaults: [b('8'), b('a')] },
  { id: 'tool_sumi', category: 'tools', label: 'Sumi-e Ink', note: 'Switch to Sumi-e Ink tool', scope: 'global_press', type: 'press', defaults: [b('9'), b('q')] },
  { id: 'tool_dry', category: 'tools', label: 'Dry Media', note: 'Switch to Dry Media tool', scope: 'global_press', type: 'press', defaults: [b('0'), b('v')] },

  // 2. SUBTOOLS & BRUSH TIPS
  { id: 'subtool_sumi_dry_toggle', category: 'subtools', label: 'Sumi <-> Dry Toggle', note: 'Swap between Sumi-e Ink and Dry Media', scope: 'global_press', type: 'press', defaults: [b('d', { shift: true }), null] },
  { id: 'subtool_sumi_stop_sim', category: 'subtools', label: 'Stop Sumi Simulation', note: 'Freeze active ink diffusion (Full Dry)', scope: 'global_press', type: 'press', defaults: [b('s', { shift: true }), null] },
  { id: 'subtool_fluid_1', category: 'subtools', label: 'Subtool: Fluid Paint', note: 'Activate Fluid mode', scope: 'global_press', type: 'press', defaults: [b('1', { ctrl: true, code: 'Digit1' }), null] },
  { id: 'subtool_fluid_2', category: 'subtools', label: 'Subtool: Oil Bristle', note: 'Activate Oil Bristle mode', scope: 'global_press', type: 'press', defaults: [b('2', { ctrl: true, code: 'Digit2' }), null] },
  { id: 'subtool_fluid_3', category: 'subtools', label: 'Subtool: Spatula Knife', note: 'Activate Spatula Knife mode', scope: 'global_press', type: 'press', defaults: [b('3', { ctrl: true, code: 'Digit3' }), null] },
  { id: 'subtool_fluid_4', category: 'subtools', label: 'Subtool: Paint Blender', note: 'Activate Oil Blender mode', scope: 'global_press', type: 'press', defaults: [b('4', { ctrl: true, code: 'Digit4' }), null] },
  { id: 'subtool_fluid_5', category: 'subtools', label: 'Subtool: Palette Scraper', note: 'Activate Scraper mode', scope: 'global_press', type: 'press', defaults: [b('5', { ctrl: true, code: 'Digit5' }), null] },
  { id: 'subtool_inkdry_1', category: 'subtools', label: 'Sumi Draw / Dry Charcoal', note: 'Subtool 1 for active Ink or Dry mode', scope: 'global_press', type: 'press', defaults: [b('1', { shift: true, code: 'Digit1' }), null] },
  { id: 'subtool_inkdry_2', category: 'subtools', label: 'Sumi Water / Dry Graphite', note: 'Subtool 2 for active Ink or Dry mode', scope: 'global_press', type: 'press', defaults: [b('2', { shift: true, code: 'Digit2' }), null] },
  { id: 'subtool_inkdry_3', category: 'subtools', label: 'Sumi Blow / Dry Wax', note: 'Subtool 3 for active Ink or Dry mode', scope: 'global_press', type: 'press', defaults: [b('3', { shift: true, code: 'Digit3' }), null] },
  { id: 'subtool_inkdry_4', category: 'subtools', label: 'Sumi Dry / Dry Smudge', note: 'Subtool 4 for active Ink or Dry mode', scope: 'global_press', type: 'press', defaults: [b('4', { shift: true, code: 'Digit4' }), null] },
  { id: 'subtool_inkdry_5', category: 'subtools', label: 'Sumi Eraser / Dry Eraser', note: 'Subtool 5 for active Ink or Dry mode', scope: 'global_press', type: 'press', defaults: [b('5', { shift: true, code: 'Digit5' }), null] },
  { id: 'tip_slot_1', category: 'subtools', label: 'Brush Tip Slot 1', note: 'Select main brush tip #1', scope: 'global_press', type: 'press', defaults: [b('1', { alt: true, code: 'Digit1' }), null] },
  { id: 'tip_slot_2', category: 'subtools', label: 'Brush Tip Slot 2', note: 'Select main brush tip #2', scope: 'global_press', type: 'press', defaults: [b('2', { alt: true, code: 'Digit2' }), null] },
  { id: 'tip_slot_3', category: 'subtools', label: 'Brush Tip Slot 3', note: 'Select main brush tip #3', scope: 'global_press', type: 'press', defaults: [b('3', { alt: true, code: 'Digit3' }), null] },
  { id: 'tip_slot_4', category: 'subtools', label: 'Brush Tip Slot 4', note: 'Select main brush tip #4', scope: 'global_press', type: 'press', defaults: [b('4', { alt: true, code: 'Digit4' }), null] },
  { id: 'tip_slot_5', category: 'subtools', label: 'Brush Tip Slot 5', note: 'Select main brush tip #5', scope: 'global_press', type: 'press', defaults: [b('5', { alt: true, code: 'Digit5' }), null] },
  { id: 'tip_slot_6', category: 'subtools', label: 'Brush Tip Slot 6', note: 'Select main brush tip #6', scope: 'global_press', type: 'press', defaults: [b('6', { alt: true, code: 'Digit6' }), null] },

  // 3. BRUSH & STROKE CONTROLS
  { id: 'brush_size_down', category: 'brush', label: 'Brush Size -', note: 'Decrease brush size (W: -8, [: -5)', scope: 'painting_press', type: 'press', defaults: [b('w'), b('[')] },
  { id: 'brush_size_up', category: 'brush', label: 'Brush Size +', note: 'Increase brush size (E: +8, ]: +5)', scope: 'painting_press', type: 'press', defaults: [b('e'), b(']')] },
  { id: 'brush_opacity_down', category: 'brush', label: 'Brush Opacity -', note: 'Decrease active brush opacity (-5%)', scope: 'painting_press', type: 'press', defaults: [b('s'), null] },
  { id: 'brush_opacity_up', category: 'brush', label: 'Brush Opacity +', note: 'Increase active brush opacity (+5%)', scope: 'painting_press', type: 'press', defaults: [b('d'), null] },
  { id: 'eyedropper_hold', category: 'brush', label: 'Eyedropper Pick', note: 'Hold key + click/hover on canvas to sample color', scope: 'canvas_paint', type: 'hold', defaults: [b('alt', { alt: true, gesture: 'hold', code: 'AltLeft' }), null] },
  { id: 'stroke_axis_lock', category: 'brush', label: 'Axis-Locked Lines', note: 'Hold while drawing to snap horizontal/vertical', scope: 'canvas_paint', type: 'drag', defaults: [b('shift', { shift: true, gesture: 'drag', code: 'ShiftLeft' }), null] },

  // 4. VIEWPORT & NAVIGATION
  { id: 'view_pan_drag', category: 'viewport', label: 'Pan View', note: 'Hold key + drag canvas to pan', scope: 'viewport_drag', type: 'drag', defaults: [b(' ', { gesture: 'drag', code: 'Space' }), null] },
  { id: 'view_zoom_drag', category: 'viewport', label: 'Zoom View (Drag)', note: 'Hold key + drag vertically to zoom', scope: 'viewport_drag', type: 'drag', defaults: [b('z', { gesture: 'drag', code: 'KeyZ' }), null] },
  { id: 'view_rotate_drag', category: 'viewport', label: 'Rotate View (Drag)', note: 'Hold key + drag around screen center', scope: 'viewport_drag', type: 'drag', defaults: [b('r', { gesture: 'drag', code: 'KeyR' }), null] },
  { id: 'view_rotate_reset', category: 'viewport', label: 'Reset View Rotation', note: 'Double-tap (or bind single key) to reset 0°', scope: 'viewport_press', type: 'double', defaults: [b('r', { gesture: 'double', code: 'KeyR' }), null] },
  { id: 'view_rotate_step', category: 'viewport', label: 'Rotate Canvas Mode', note: 'Toggle rotate-canvas mode: drag in circles anywhere to rotate (press again to exit)', scope: 'global_press', type: 'press', defaults: [b('r', { alt: true }), null] },
  { id: 'view_pan_y_wheel', category: 'viewport', label: 'Vertical Pan (Wheel)', note: 'Hold modifier + scroll wheel vertically', scope: 'viewport_wheel', type: 'wheel', defaults: [b('control', { ctrl: true, gesture: 'wheel', code: 'ControlLeft' }), null] },
  { id: 'view_mirror', category: 'viewport', label: 'Mirror View / Sel / Ref', note: 'Flips view, floating selection, or selected Ref', scope: 'global_press', type: 'press', defaults: [b('b'), null] },
  { id: 'toggle_ref_layer', category: 'viewport', label: 'Ref Layer <-> Paint Layer', note: 'Toggle between Ref Move layer and last paint layer', scope: 'global_press', type: 'press', defaults: [b('i'), null] },

  // 5. SELECTION, TRANSFORM & STENCIL
  { id: 'sel_start_transform', category: 'selection', label: 'Start Transform Gizmo', note: 'Tap when selection is active to float & transform', scope: 'selection_press', type: 'press', defaults: [b('t'), null] },
  { id: 'sel_drag_opacity', category: 'selection', label: 'Transform / Ref Opacity Drag', note: 'Hold + drag inside Floating Selection or Ref Image', scope: 'floating_or_ref_drag', type: 'drag', defaults: [b('t', { gesture: 'drag', code: 'KeyT' }), null] },
  { id: 'sel_apply_enter', category: 'selection', label: 'Apply Floating Transform', note: 'Commit floating selection transform to layer', scope: 'floating_press', type: 'press', defaults: [b('enter'), null] },
  { id: 'sel_deselect_apply', category: 'selection', label: 'Deselect / Apply Selection', note: 'Apply transform if active, or clear marquee path', scope: 'selection_press', type: 'press', defaults: [b('d', { ctrl: true }), null] },
  { id: 'sel_delete', category: 'selection', label: 'Delete Selection / Ref', note: 'Clear pixels inside selection or remove active Ref', scope: 'selection_or_ref_press', type: 'press', defaults: [b('delete'), b('backspace')] },
  { id: 'sel_stencil_panel', category: 'selection', label: 'Selection & Stencil Panel', note: 'Toggle floating Selection & Stencil drawer', scope: 'global_press', type: 'press', defaults: [b('t', { shift: true }), null] },
  { id: 'sel_move_ctrl_drag', category: 'selection', label: 'Move Selection / Stencil', note: 'Hold + drag to move marquee path or active Stencil', scope: 'stencil_or_sel_drag', type: 'drag', defaults: [b('control', { ctrl: true, gesture: 'drag', code: 'ControlLeft' }), null] },
  { id: 'lasso_add_hold', category: 'selection', label: 'Lasso Add / Shape Snap', note: 'Hold while using Lasso to unite selection', scope: 'lasso_draw', type: 'hold', defaults: [b('shift', { shift: true, gesture: 'hold', code: 'ShiftLeft' }), null] },
  { id: 'lasso_sub_hold', category: 'selection', label: 'Lasso Subtract', note: 'Hold while using Lasso to subtract selection', scope: 'lasso_draw', type: 'hold', defaults: [b('alt', { alt: true, gesture: 'hold', code: 'AltLeft' }), null] },
  { id: 'gizmo_scale_nonuniform', category: 'selection', label: 'Gizmo Non-Uniform Scale', note: 'Hold while dragging Transform Gizmo handles', scope: 'floating_gizmo', type: 'hold', defaults: [b('alt', { alt: true, gesture: 'hold', code: 'AltLeft' }), null] },
  { id: 'gizmo_rotate_snap', category: 'selection', label: 'Gizmo 15° Snap', note: 'Hold while rotating or skewing Transform Gizmo', scope: 'floating_gizmo', type: 'hold', defaults: [b('shift', { shift: true, gesture: 'hold', code: 'ShiftLeft' }), null] },
  { id: 'ref_move_scale_drag', category: 'selection', label: 'Ref Image Scale (Drag)', note: 'Hold + drag Ref image in Ref Move mode', scope: 'ref_move_drag', type: 'drag', defaults: [b('shift', { shift: true, gesture: 'drag', code: 'ShiftLeft' }), null] },
  { id: 'ref_move_rotate_drag', category: 'selection', label: 'Ref Image Rotate (Drag)', note: 'Hold + drag Ref image to rotate in Ref Move mode', scope: 'ref_move_drag', type: 'drag', defaults: [b('alt', { alt: true, gesture: 'drag', code: 'AltLeft' }), b('control', { ctrl: true, gesture: 'drag', code: 'ControlLeft' })] },

  // 6. CLIPBOARD, HISTORY & FILE
  { id: 'edit_copy', category: 'edit_file', label: 'Copy Selection', note: 'Copy pixels inside selection (Ctrl+C preserves OS copy)', scope: 'global_press', type: 'press', defaults: [b('c', { ctrl: true }), null] },
  { id: 'edit_cut', category: 'edit_file', label: 'Cut Selection', note: 'Cut pixels inside selection into clipboard', scope: 'global_press', type: 'press', defaults: [b('x', { ctrl: true }), null] },
  { id: 'edit_paste', category: 'edit_file', label: 'Paste (Selection / Image)', note: 'Paste copied selection or OS clipboard image', scope: 'global_press', type: 'press', defaults: [b('v', { ctrl: true }), null] },
  { id: 'edit_undo', category: 'edit_file', label: 'Undo', note: 'Undo canvas stroke or hovered Tip Editor change', scope: 'global_press', type: 'press', defaults: [b('z', { ctrl: true }), null] },
  { id: 'edit_redo', category: 'edit_file', label: 'Redo', note: 'Redo undone stroke or hovered Tip Editor change', scope: 'global_press', type: 'press', defaults: [b('z', { ctrl: true, shift: true }), b('y', { ctrl: true })] },
  { id: 'file_save', category: 'edit_file', label: 'Save Project', note: 'Force save current project to IndexedDB', scope: 'global_press', type: 'press', defaults: [b('s', { ctrl: true }), null] },
  { id: 'file_export', category: 'edit_file', label: 'Export Image', note: 'Open PNG Export modal / region selector', scope: 'global_press', type: 'press', defaults: [b('s', { ctrl: true, shift: true }), null] },
  { id: 'quick_export', category: 'edit_file', label: 'Quick Export', note: 'Export the whole canvas as PNG / JPEG / PSD (per Settings format)', scope: 'global_press', type: 'press', defaults: [b('e', { ctrl: true, shift: true }), null] },
  { id: 'toggle_crop_frame', category: 'edit_file', label: 'Crop Frame', note: 'Show / hide the Quick Export crop frame', scope: 'global_press', type: 'press', defaults: [b('f', { shift: true }), null] },
  { id: 'cancel_close', category: 'edit_file', label: 'Cancel / Close Modals', note: 'Clear selection, cancel tip capture, close dialogs', scope: 'global_press', type: 'press', defaults: [b('escape'), null] },

  // 7. INTERFACE WINDOWS (vertical side toolbar, right edge)
  { id: 'side_settings', category: 'interface', label: 'Settings Window', note: 'Show/hide Settings panel (side toolbar gear)', scope: 'global_press', type: 'press', defaults: [b(',', { shift: true }), null] },
  { id: 'side_ref_window', category: 'interface', label: 'Reference Window', note: 'Show/hide Reference window (side toolbar)', scope: 'global_press', type: 'press', defaults: [b('r', { shift: true }), null] },
  { id: 'side_brush_textures', category: 'interface', label: 'Brush Textures Window', note: 'Show/hide Brush Textures window (side toolbar)', scope: 'global_press', type: 'press', defaults: [b('b', { shift: true }), null] },
  { id: 'side_layers', category: 'interface', label: 'Layers Window', note: 'Show/hide Layers window (side toolbar)', scope: 'global_press', type: 'press', defaults: [b('l', { shift: true }), null] },
  { id: 'side_colour', category: 'interface', label: 'Colour Sliders Window', note: 'Show/hide Colour sliders window (side toolbar)', scope: 'global_press', type: 'press', defaults: [b('c', { shift: true }), null] },
  { id: 'side_swatches', category: 'interface', label: 'Swatches Window', note: 'Show/hide Swatches window (side toolbar)', scope: 'global_press', type: 'press', defaults: [b('w', { shift: true }), null] }
];

export const ACTION_BY_ID = Object.freeze(
  Object.fromEntries(DEFAULT_KEYBIND_ACTIONS.map((a) => [a.id, a]))
);

export function cloneDescriptor(desc) {
  if (!desc || typeof desc !== 'object') return null;
  const key = String(desc.key || '').toLowerCase();
  const code = String(desc.code || inferCodeForKey(key));
  if (!key && !code) return null;
  return {
    key,
    code,
    ctrl: Boolean(desc.ctrl),
    shift: Boolean(desc.shift),
    alt: Boolean(desc.alt),
    gesture: ['press', 'drag', 'hold', 'wheel', 'double'].includes(desc.gesture) ? desc.gesture : 'press'
  };
}

export function normalizeKeyFromEvent(e) {
  const raw = typeof e?.key === 'string' ? e.key : '';
  const code = typeof e?.code === 'string' ? e.code : '';
  if (raw === ' ' || code === 'Space') return ' ';
  const low = raw.toLowerCase();
  if (low === 'control' || low === 'meta') return 'control';
  if (low === 'shift' || low === 'alt') return low;
  if (/^Digit([0-9])$/.test(code)) return code.slice(5);
  if (/^Numpad([0-9])$/.test(code)) return code.slice(6);
  if (/^Key([A-Z])$/.test(code)) return code.slice(3).toLowerCase();
  if (code === 'BracketLeft') return '[';
  if (code === 'BracketRight') return ']';
  return low;
}

export function isModifierKeyName(lowKey) {
  return lowKey === 'shift' || lowKey === 'alt' || lowKey === 'control' || lowKey === 'meta';
}

export function descriptorFromKeyEvent(e, gesture = 'press', opts = {}) {
  if (!e) return null;
  const key = normalizeKeyFromEvent(e);
  if (!key) return null;
  const modOnly = isModifierKeyName(key);
  if (modOnly && !opts.allowModifierOnly) return null;

  const ctrl = key === 'control' ? true : Boolean(e.ctrlKey || e.metaKey);
  const shift = key === 'shift' ? true : Boolean(e.shiftKey);
  const alt = key === 'alt' ? true : Boolean(e.altKey);

  return {
    key,
    code: e.code || inferCodeForKey(key),
    ctrl: modOnly ? (key === 'control') : ctrl,
    shift: modOnly ? (key === 'shift') : shift,
    alt: modOnly ? (key === 'alt') : alt,
    gesture
  };
}

export function descriptorsEqual(a, bDesc) {
  if (!a && !bDesc) return true;
  if (!a || !bDesc) return false;
  return (
    a.key === bDesc.key &&
    Boolean(a.ctrl) === Boolean(bDesc.ctrl) &&
    Boolean(a.shift) === Boolean(bDesc.shift) &&
    Boolean(a.alt) === Boolean(bDesc.alt) &&
    (a.gesture || 'press') === (bDesc.gesture || 'press')
  );
}

export function getBindingSignature(desc, includeGesture = true) {
  if (!desc) return '';
  const mods = `${desc.ctrl ? 'C' : ''}${desc.shift ? 'S' : ''}${desc.alt ? 'A' : ''}`;
  const baseKey = desc.key || (desc.code ? desc.code.toLowerCase() : '');
  return includeGesture ? `${mods}:${baseKey}:${desc.gesture || 'press'}` : `${mods}:${baseKey}`;
}

export function formatDescriptor(desc) {
  if (!desc) return 'OPEN';
  const parts = [];
  const k = desc.key || '';
  const isModOnly = isModifierKeyName(k);

  if (desc.ctrl && k !== 'control') parts.push('CTRL');
  if (desc.alt && k !== 'alt') parts.push('ALT');
  if (desc.shift && k !== 'shift') parts.push('SHIFT');

  let keyLabel = '';
  if (k === ' ') keyLabel = 'SPACE';
  else if (k === 'control') keyLabel = 'CTRL';
  else if (k === 'alt') keyLabel = 'ALT';
  else if (k === 'shift') keyLabel = 'SHIFT';
  else if (k === 'delete') keyLabel = 'DEL';
  else if (k === 'backspace') keyLabel = 'BACKSPACE';
  else if (k === 'escape') keyLabel = 'ESC';
  else if (k === 'enter') keyLabel = 'ENTER';
  else if (k === 'arrowup') keyLabel = 'UP';
  else if (k === 'arrowdown') keyLabel = 'DOWN';
  else if (k === 'arrowleft') keyLabel = 'LEFT';
  else if (k === 'arrowright') keyLabel = 'RIGHT';
  else if (k) keyLabel = k.toUpperCase();
  else if (desc.code) keyLabel = desc.code.toUpperCase();

  if (desc.gesture === 'double') {
    return parts.length ? `${parts.join('+')}+2x ${keyLabel}` : `2x ${keyLabel}`;
  }

  parts.push(keyLabel);
  const combo = parts.join('+');
  if (desc.gesture === 'drag') {
    return `${combo}+DRAG`;
  }
  if (desc.gesture === 'wheel') {
    return `${combo}+WHEEL`;
  }
  if (desc.gesture === 'hold') {
    return isModOnly ? `${combo} (HOLD)` : `${combo} (HOLD)`;
  }
  return combo;
}

export function isReservedSafeKey(desc) {
  if (!desc) return false;
  const k = desc.key;
  const c = desc.code || '';
  if (k === 'f11' || k === 'f12' || c === 'F11' || c === 'F12') return true;
  if (desc.ctrl && desc.shift && !desc.alt && (k === 'i' || k === 'j' || k === 'n' || c === 'KeyI' || c === 'KeyJ' || c === 'KeyN')) {
    return true;
  }
  return false;
}

export function eventMatchesBinding(e, desc, options = {}) {
  if (!e || !desc) return false;
  const expectedGesture = options.gesture;
  if (expectedGesture && (desc.gesture || 'press') !== expectedGesture) return false;

  const evKey = normalizeKeyFromEvent(e);
  const evCtrl = Boolean(e.ctrlKey || e.metaKey);
  const evShift = Boolean(e.shiftKey);
  const evAlt = Boolean(e.altKey);
  const isModOnly = isModifierKeyName(desc.key);

  if (isModOnly) {
    if (options.exactModifierPress) {
      return (
        evKey === desc.key &&
        evCtrl === Boolean(desc.ctrl) &&
        evShift === Boolean(desc.shift) &&
        evAlt === Boolean(desc.alt)
      );
    }
    if (desc.key === 'control') return evKey === 'control' || evCtrl;
    if (desc.key === 'shift') return evKey === 'shift' || evShift;
    if (desc.key === 'alt') return evKey === 'alt' || evAlt;
    return false;
  }

  if (evCtrl !== Boolean(desc.ctrl)) return false;
  if (evShift !== Boolean(desc.shift)) return false;
  if (evAlt !== Boolean(desc.alt)) return false;

  if (evKey === desc.key) return true;
  if (desc.code && e.code && e.code === desc.code) return true;
  if (desc.code && /^Digit([1-6])$/.test(desc.code) && e.code === `Numpad${desc.code.slice(5)}`) {
    return true;
  }
  return false;
}

export function isHeldInState(desc, keysMap, heldCodesMap, e = null) {
  if (!desc) return false;
  const k = desc.key;
  const isModOnly = isModifierKeyName(k);

  if (isModOnly) {
    if (k === 'control') {
      return Boolean(keysMap?.['control'] || keysMap?.['meta'] || e?.ctrlKey || e?.metaKey);
    }
    if (k === 'shift') {
      return Boolean(keysMap?.['shift'] || e?.shiftKey);
    }
    if (k === 'alt') {
      return Boolean(keysMap?.['alt'] || e?.altKey);
    }
    return false;
  }

  const keyDown = Boolean(
    keysMap?.[k] ||
    (desc.code && heldCodesMap?.[desc.code])
  );
  if (!keyDown) return false;

  const ctrlNow = Boolean(keysMap?.['control'] || keysMap?.['meta'] || e?.ctrlKey || e?.metaKey);
  const shiftNow = Boolean(keysMap?.['shift'] || e?.shiftKey);
  const altNow = Boolean(keysMap?.['alt'] || e?.altKey);

  // If the drag action itself has no modifiers specified (e.g. Z+Drag, T+Drag, R+Drag, Space+Drag),
  // avoid false positive when Ctrl/Alt are held (e.g. Ctrl+Z undo vs Z+Drag, or Alt+R vs R+Drag).
  if (!desc.ctrl && ctrlNow) return false;
  if (desc.ctrl && !ctrlNow) return false;
  if (!desc.alt && altNow) return false;
  if (desc.alt && !altNow) return false;
  // Note: allow Shift during viewport drags unless binding explicitly conflicts; enforce exact match if shift is required.
  if (desc.shift && !shiftNow) return false;
  if (!desc.shift && shiftNow && (desc.ctrl || desc.alt)) return false;

  return true;
}

// Determine whether two scopes actually intersect on screen at the same moment
const DISJOINT_SCOPE_PAIRS = new Set([
  ['canvas_paint', 'lasso_draw'],
  ['canvas_paint', 'floating_gizmo'],
  ['canvas_paint', 'ref_move_drag'],
  ['canvas_paint', 'floating_or_ref_drag'],
  ['floating_gizmo', 'lasso_draw'],
  ['lasso_draw', 'ref_move_drag'],
  ['floating_or_ref_drag', 'lasso_draw'],
  ['floating_gizmo', 'ref_move_drag'],
  ['floating_or_ref_drag', 'selection_press'],
  ['ref_move_drag', 'selection_press'],
  ['floating_gizmo', 'selection_press'],
  ['floating_or_ref_drag', 'selection_or_ref_press'],
  ['ref_move_drag', 'stencil_or_sel_drag'],
  ['floating_press', 'ref_move_drag'],
  ['floating_press', 'lasso_draw']
].map(([a, b]) => (a < b ? `${a}|${b}` : `${b}|${a}`)));

export function scopesIntersect(scopeA, scopeB) {
  if (!scopeA || !scopeB) return true;
  if (scopeA === scopeB) return true;
  const pair = scopeA < scopeB ? `${scopeA}|${scopeB}` : `${scopeB}|${scopeA}`;
  if (DISJOINT_SCOPE_PAIRS.has(pair)) return false;
  return true;
}

// Explicit non-intersecting pair rule across actions (e.g., T startTransform vs T+Drag Opacity,
// 2x R reset vs R+Drag rotate, Ctrl+Drag Selection vs Ctrl+Drag Ref Move Rotate)
function isExplicitlyDecoupledPair(actA, descA, actB, descB) {
  const gA = descA.gesture || 'press';
  const gB = descB.gesture || 'press';

  // Same action having duplicate slots shouldn't be marked decoupled; that's handled separately
  if (actA.id === actB.id) return false;

  // Different modifier keys never touch
  if (
    Boolean(descA.ctrl) !== Boolean(descB.ctrl) ||
    Boolean(descA.shift) !== Boolean(descB.shift) ||
    Boolean(descA.alt) !== Boolean(descB.alt)
  ) {
    return true;
  }

  // Transform tap (T) vs Opacity drag (T+Drag): selection startTransform runs on unfloated path,
  // whereas T+Drag opacity only activates inside floating move drag or REF_MOVE drag.
  if (
    (actA.id === 'sel_start_transform' && actB.id === 'sel_drag_opacity') ||
    (actB.id === 'sel_start_transform' && actA.id === 'sel_drag_opacity')
  ) {
    if (gA !== gB) return true;
  }

  // Rotate drag (R+Drag) vs Double-tap reset (2x R)
  if (
    (actA.id === 'view_rotate_drag' && actB.id === 'view_rotate_reset') ||
    (actB.id === 'view_rotate_drag' && actA.id === 'view_rotate_reset')
  ) {
    if ((gA === 'drag' && gB === 'double') || (gA === 'double' && gB === 'drag')) return true;
  }

  // Stencil/Selection Ctrl+Drag vs Ref Move Ctrl+Drag vs Ctrl+Wheel vertical pan
  if (gA === 'wheel' || gB === 'wheel') {
    if (gA !== gB) return true;
  }

  // Disjoint tool/interaction modes
  if (!scopesIntersect(actA.scope, actB.scope)) {
    return true;
  }

  return false;
}

export function analyzeConflicts(bindingsMap, actions = DEFAULT_KEYBIND_ACTIONS) {
  const hardConflicts = [];
  const warnings = [];
  const decoupledShares = [];
  const actionSeverity = {}; // { [actionId]: { level: 'conflict'|'warning'|'decoupled', notes: [] } }

  const markAction = (id, level, text, partnerId) => {
    const rank = { decoupled: 1, warning: 2, conflict: 3 };
    if (!actionSeverity[id]) {
      actionSeverity[id] = { level, notes: [{ level, text, partnerId }] };
      return;
    }
    if (rank[level] > rank[actionSeverity[id].level]) {
      actionSeverity[id].level = level;
    }
    actionSeverity[id].notes.push({ level, text, partnerId });
  };

  // Collect all active slot entries
  const entries = [];
  for (const act of actions) {
    const pair = bindingsMap[act.id] || act.defaults || [null, null];
    for (let slot = 0; slot < 2; slot++) {
      const desc = pair[slot];
      if (!desc) continue;
      entries.push({ act, slot, desc });
    }
  }

  for (let i = 0; i < entries.length; i++) {
    const eA = entries[i];
    for (let j = i + 1; j < entries.length; j++) {
      const eB = entries[j];
      // Same key + modifiers check first
      const baseSigA = getBindingSignature(eA.desc, false);
      const baseSigB = getBindingSignature(eB.desc, false);
      if (baseSigA !== baseSigB) continue;

      if (eA.act.id === eB.act.id) {
        if ((eA.desc.gesture || 'press') === (eB.desc.gesture || 'press')) {
          const msg = `${eA.act.label}: Slot 1 and Slot 2 use the same binding (${formatDescriptor(eA.desc)})`;
          warnings.push({
            id: `${eA.act.id}_dup`,
            level: 'warning',
            a: eA,
            b: eB,
            message: msg
          });
          markAction(eA.act.id, 'warning', 'Slot 1 & Slot 2 duplicate', eA.act.id);
        }
        continue;
      }

      const gA = eA.desc.gesture || 'press';
      const gB = eB.desc.gesture || 'press';

      // Explicit non-intersecting context check
      if (isExplicitlyDecoupledPair(eA.act, eA.desc, eB.act, eB.desc)) {
        const msg = `${formatDescriptor(eA.desc)} (${eA.act.label}) vs ${formatDescriptor(eB.desc)} (${eB.act.label}) — Decoupled contexts (do not intersect)`;
        decoupledShares.push({
          id: `${eA.act.id}__${eB.act.id}__${i}_${j}`,
          level: 'decoupled',
          a: eA,
          b: eB,
          message: msg
        });
        markAction(eA.act.id, 'decoupled', `Decoupled with ${eB.act.label}`, eB.act.id);
        markAction(eB.act.id, 'decoupled', `Decoupled with ${eA.act.label}`, eA.act.id);
        continue;
      }

      // Hold and Drag within overlapping scope -> compatible or direct collision?
      const isSameGesture = (gA === gB) || (
        (gA === 'hold' && gB === 'drag') || (gA === 'drag' && gB === 'hold')
      );

      if (isSameGesture) {
        const msg = `${formatDescriptor(eA.desc)}: "${eA.act.label}" collides with "${eB.act.label}" in overlapping scope (${SCOPE_META[eA.act.scope]?.label || eA.act.scope} / ${SCOPE_META[eB.act.scope]?.label || eB.act.scope})`;
        hardConflicts.push({
          id: `${eA.act.id}__${eB.act.id}__${i}_${j}`,
          level: 'conflict',
          a: eA,
          b: eB,
          message: msg
        });
        markAction(eA.act.id, 'conflict', `Conflicts with ${eB.act.label}`, eB.act.id);
        markAction(eB.act.id, 'conflict', `Conflicts with ${eA.act.label}`, eA.act.id);
      } else {
        // Different gestures on overlapping scopes (e.g. W press for Brush Size vs W+Drag for Pan)
        const msg = `${formatDescriptor(eA.desc)} (${eA.act.label}) & ${formatDescriptor(eB.desc)} (${eB.act.label}) share a key in overlapping modes — pressing may trigger both`;
        warnings.push({
          id: `${eA.act.id}__${eB.act.id}__${i}_${j}`,
          level: 'warning',
          a: eA,
          b: eB,
          message: msg
        });
        markAction(eA.act.id, 'warning', `Overlaps key with ${eB.act.label}`, eB.act.id);
        markAction(eB.act.id, 'warning', `Overlaps key with ${eA.act.label}`, eA.act.id);
      }
    }
  }

  return {
    hardConflicts,
    warnings,
    decoupledShares,
    actionSeverity
  };
}

export class KeybindsManager {
  constructor() {
    this.actions = DEFAULT_KEYBIND_ACTIONS;
    this.bindings = {};
    this.autoIgnoreCustom = true;
    this.customIgnores = [];
    this.isRecordingModal = false;
    this._listeners = new Set();
    this._resetToDefaultData();
    this.load();
  }

  _resetToDefaultData() {
    const map = {};
    for (const act of this.actions) {
      map[act.id] = [cloneDescriptor(act.defaults[0]), cloneDescriptor(act.defaults[1])];
    }
    this.bindings = map;
    this.autoIgnoreCustom = true;
    this.customIgnores = [];
  }

  onChange(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emitChange() {
    for (const fn of this._listeners) {
      try { fn(this); } catch (_) {}
    }
  }

  load() {
    this._resetToDefaultData();
    try {
      const raw = localStorage.getItem(KEYBINDS_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return;
      if (parsed.bindings && typeof parsed.bindings === 'object') {
        for (const act of this.actions) {
          const savedPair = parsed.bindings[act.id];
          if (Array.isArray(savedPair)) {
            this.bindings[act.id] = [
              cloneDescriptor(savedPair[0]),
              cloneDescriptor(savedPair[1])
            ];
          }
        }
      }
      if (typeof parsed.autoIgnoreCustom === 'boolean') {
        this.autoIgnoreCustom = parsed.autoIgnoreCustom;
      }
      if (Array.isArray(parsed.customIgnores)) {
        this.customIgnores = parsed.customIgnores
          .map((item) => {
            if (!item || typeof item !== 'object') return null;
            const binding = cloneDescriptor(item.binding || item);
            if (!binding) return null;
            return {
              id: String(item.id || `ign_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`),
              label: formatDescriptor(binding),
              reason: String(item.reason || 'User Added'),
              binding
            };
          })
          .filter(Boolean);
      }
    } catch (err) {
      console.warn('Failed to load custom keybinds:', err);
    }
  }

  save() {
    try {
      const payload = {
        version: 1,
        autoIgnoreCustom: this.autoIgnoreCustom,
        bindings: this.bindings,
        customIgnores: this.customIgnores
      };
      localStorage.setItem(KEYBINDS_STORAGE_KEY, JSON.stringify(payload));
    } catch (err) {
      console.warn('Failed to save keybinds:', err);
    }
    this._emitChange();
  }

  createDraft() {
    const draftBindings = {};
    for (const act of this.actions) {
      const pair = this.bindings[act.id] || act.defaults;
      draftBindings[act.id] = [cloneDescriptor(pair[0]), cloneDescriptor(pair[1])];
    }
    const draftIgnores = this.customIgnores.map((it) => ({
      id: it.id,
      label: it.label,
      reason: it.reason,
      binding: cloneDescriptor(it.binding)
    }));
    return {
      bindings: draftBindings,
      autoIgnoreCustom: this.autoIgnoreCustom,
      customIgnores: draftIgnores
    };
  }

  commitDraft(draft) {
    if (!draft) return;
    const nextBindings = {};
    for (const act of this.actions) {
      const pair = draft.bindings?.[act.id] || act.defaults;
      nextBindings[act.id] = [cloneDescriptor(pair[0]), cloneDescriptor(pair[1])];
    }
    this.bindings = nextBindings;
    this.autoIgnoreCustom = Boolean(draft.autoIgnoreCustom);
    this.customIgnores = Array.isArray(draft.customIgnores)
      ? draft.customIgnores
          .map((it) => {
            const binding = cloneDescriptor(it?.binding);
            if (!binding) return null;
            return {
              id: String(it.id || `ign_${Date.now()}`),
              label: formatDescriptor(binding),
              reason: String(it.reason || 'User Added'),
              binding
            };
          })
          .filter(Boolean)
      : [];
    this.save();
  }

  getPair(actionId, sourceBindings = null) {
    const map = sourceBindings || this.bindings;
    const act = ACTION_BY_ID[actionId];
    return map[actionId] || act?.defaults || [null, null];
  }

  isActionModified(actionId, sourceBindings = null) {
    const act = ACTION_BY_ID[actionId];
    if (!act) return false;
    const cur = this.getPair(actionId, sourceBindings);
    return !descriptorsEqual(cur[0], act.defaults[0]) || !descriptorsEqual(cur[1], act.defaults[1]);
  }

  countModified(sourceBindings = null) {
    let n = 0;
    for (const act of this.actions) {
      if (this.isActionModified(act.id, sourceBindings)) n++;
    }
    return n;
  }

  matchesPress(actionId, e) {
    const pair = this.getPair(actionId);
    for (let i = 0; i < 2; i++) {
      const desc = pair[i];
      if (!desc) continue;
      if ((desc.gesture || 'press') === 'press' && eventMatchesBinding(e, desc, { gesture: 'press' })) {
        return true;
      }
    }
    return false;
  }

  matchesAnyGesture(actionId, e, allowedGestures = ['press']) {
    const pair = this.getPair(actionId);
    for (let i = 0; i < 2; i++) {
      const desc = pair[i];
      if (!desc) continue;
      const g = desc.gesture || 'press';
      if (!allowedGestures.includes(g)) continue;
      if (eventMatchesBinding(e, desc, { gesture: g })) {
        return g;
      }
    }
    return null;
  }

  isActionHeld(actionId, keysMap, heldCodesMap, e = null) {
    const pair = this.getPair(actionId);
    for (let i = 0; i < 2; i++) {
      const desc = pair[i];
      if (!desc) continue;
      if (isHeldInState(desc, keysMap, heldCodesMap, e)) return true;
    }
    return false;
  }

  matchesWheel(actionId, e, keysMap = null, heldCodesMap = null) {
    if (!e) return false;
    const pair = this.getPair(actionId);
    const evCtrl = Boolean(e.ctrlKey || e.metaKey);
    const evShift = Boolean(e.shiftKey);
    const evAlt = Boolean(e.altKey);

    for (let i = 0; i < 2; i++) {
      const desc = pair[i];
      if (!desc || (desc.gesture !== 'wheel' && desc.gesture !== 'hold' && desc.gesture !== 'drag')) continue;
      if (desc.key === 'control') {
        if (evCtrl && !evShift && !evAlt) return true;
      } else if (desc.key === 'shift') {
        if (evShift && !evCtrl && !evAlt) return true;
      } else if (desc.key === 'alt') {
        if (evAlt && !evCtrl && !evShift) return true;
      } else if (
        evCtrl === Boolean(desc.ctrl) &&
        evShift === Boolean(desc.shift) &&
        evAlt === Boolean(desc.alt) &&
        Boolean(keysMap?.[desc.key] || (desc.code && heldCodesMap?.[desc.code]))
      ) {
        return true;
      }
    }
    return false;
  }

  // Returns bindings that are non-default (user custom bindings)
  getCustomBindingsList(sourceBindings = null) {
    const list = [];
    const map = sourceBindings || this.bindings;
    for (const act of this.actions) {
      const pair = map[act.id] || act.defaults;
      for (let slot = 0; slot < 2; slot++) {
        const desc = pair[slot];
        if (!desc) continue;
        if (!descriptorsEqual(desc, act.defaults[slot])) {
          list.push({ actionId: act.id, label: act.label, slot, binding: desc });
        }
      }
    }
    return list;
  }

  // Called by src/ignore.js capture-phase keydown blocker
  shouldIgnoreBrowserKeydown(e) {
    if (!e) return false;

    // Never block DevTools or window fullscreen toggles
    const evKey = normalizeKeyFromEvent(e);
    const evCtrl = Boolean(e.ctrlKey || e.metaKey);
    const evShift = Boolean(e.shiftKey);
    const evAlt = Boolean(e.altKey);
    if (evKey === 'f11' || evKey === 'f12') return false;
    if (evCtrl && evShift && !evAlt && (evKey === 'i' || evKey === 'j' || evKey === 'n')) {
      return false;
    }

    // Explicit user Ignore List entries
    for (let i = 0; i < this.customIgnores.length; i++) {
      const desc = this.customIgnores[i]?.binding;
      if (!desc || isReservedSafeKey(desc)) continue;
      if (eventMatchesBinding(e, desc, { exactModifierPress: true })) {
        return true;
      }
    }

    // Auto-protect any custom keybinds created by the user
    if (this.autoIgnoreCustom) {
      for (let a = 0; a < this.actions.length; a++) {
        const act = this.actions[a];
        const pair = this.bindings[act.id];
        if (!pair) continue;
        for (let slot = 0; slot < 2; slot++) {
          const desc = pair[slot];
          if (!desc || desc.key === 'escape' || isReservedSafeKey(desc)) continue;
          // Preserve native Ctrl+C / Ctrl+V clipboard events if mapped to copy/paste
          if ((act.id === 'edit_copy' && desc.ctrl && !desc.shift && !desc.alt && desc.key === 'c') ||
              (act.id === 'edit_paste' && desc.ctrl && !desc.shift && !desc.alt && desc.key === 'v')) {
            continue;
          }
          // Protect any custom binding (different from default) or any modified combo with Ctrl/Alt/Shift/Fn/Space/Tab/Arrows
          const isCustom = !descriptorsEqual(desc, act.defaults[slot]);
          const hasRiskyBrowserKey = Boolean(
            desc.ctrl || desc.alt || desc.shift ||
            /^f([1-9]|1[0-2])$/.test(desc.key) ||
            [' ', 'tab', 'backspace', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright', 'pageup', 'pagedown', 'home', 'end', '/'].includes(desc.key)
          );
          if ((isCustom || hasRiskyBrowserKey) && eventMatchesBinding(e, desc, { exactModifierPress: true })) {
            return true;
          }
        }
      }
    }

    return false;
  }

  formatPairSummary(actionId) {
    const pair = this.getPair(actionId);
    const s1 = pair[0] ? `[${formatDescriptor(pair[0])}]` : '';
    const s2 = pair[1] ? `[${formatDescriptor(pair[1])}]` : '';
    if (s1 && s2) return `${s1} / ${s2}`;
    if (s1) return s1;
    if (s2) return s2;
    return '[UNBOUND]';
  }
}
