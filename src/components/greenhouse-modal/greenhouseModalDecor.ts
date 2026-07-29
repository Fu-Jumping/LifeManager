export const GREENHOUSE_MODAL_FLOATING_PANEL_CLASS = 'greenhouse-modal-floating-panel';
export const GREENHOUSE_MODAL_COMPAT_ROOT_CLASS = 'greenhouse-modal-root greenhouse-modal-compat-root';
export const GREENHOUSE_MODAL_COMPAT_CLASS = 'greenhouse-modal-compat';
export const GREENHOUSE_MODAL_CONFIRM_COMPAT_CLASS = 'greenhouse-modal-compat greenhouse-modal-compat--confirm';
export const GREENHOUSE_DRAWER_COMPAT_CLASS = 'greenhouse-modal-drawer';

export const greenhouseModalFloatingPanelClassNames = {
  select: GREENHOUSE_MODAL_FLOATING_PANEL_CLASS,
  datePicker: GREENHOUSE_MODAL_FLOATING_PANEL_CLASS,
  dropdown: GREENHOUSE_MODAL_FLOATING_PANEL_CLASS,
  tooltip: GREENHOUSE_MODAL_FLOATING_PANEL_CLASS,
  popconfirm: GREENHOUSE_MODAL_FLOATING_PANEL_CLASS,
} as const;

export const greenhouseModalCompatClassNames = {
  root: GREENHOUSE_MODAL_COMPAT_ROOT_CLASS,
  modal: GREENHOUSE_MODAL_COMPAT_CLASS,
  confirm: GREENHOUSE_MODAL_CONFIRM_COMPAT_CLASS,
  drawer: GREENHOUSE_DRAWER_COMPAT_CLASS,
} as const;

export const greenhouseModalDecorLevels = ['none', 'soft', 'medium'] as const;
