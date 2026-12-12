import { html, when, nothing } from "/vendor/lit-html.js";
import { classMap } from "/vendor/lit-html.js";
import { component, useState, useEffect, useRef } from "/vendor/haunted.js";
import {
  computePosition,
  autoUpdate,
  flip,
  shift,
  offset,
} from "/vendor/floating-ui.js";

/* ------------------------------------------------------------------ */
/*  Libadwaita UI Components — built on pages/libadwaita.css           */
/*  All classes are defined in libadwaita.css (no Tailwind CDN needed) */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Card Container
 */
export const lwCard = (content) => html`
  <div class="adw-card">
    ${content}
  </div>
`;

/**
 * Libadwaita Preferences Group
 */
export const lwGroup = (title, content) => html`
  <div class="adw-group">
    <div class="adw-group-title">${title}</div>
    ${content}
  </div>
`;

/**
 * Libadwaita Action Row
 */
export const lwRow = (title, subtitle, action) => html`
  <div class="adw-row">
    <div class="adw-row-content">
      <div class="adw-row-title">${title}</div>
      ${when(subtitle, () => html`<div class="adw-row-subtitle">${subtitle}</div>`)}
    </div>
    ${action || nothing}
  </div>
`;

/**
 * Libadwaita Expander Row
 */
export const lwExpanderRow = (title, subtitle, expanded, onToggle, content) => html`
  <div class="adw-expander-row">
    <div class="adw-row cursor-pointer" @click="${onToggle}">
      <div class="adw-row-content">
        <div class="adw-row-title">${title}</div>
        ${when(subtitle, () => html`<div class="adw-row-subtitle">${subtitle}</div>`)}
      </div>
      <div class="${classMap({ 'rotate-180': expanded })} transition-transform duration-200">
        <svg xmlns="http://www.w3.org/2000/svg" class="h-5 w-5 opacity-50" viewBox="0 0 20 20" fill="currentColor">
          <path fill-rule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clip-rule="evenodd" />
        </svg>
      </div>
    </div>
    ${when(expanded, () => html`
      <div class="adw-expander-content adw-border-t bg-black-2">
        ${content}
      </div>
    `)}
  </div>
`;

/**
 * Libadwaita Entry Row (Label + Input)
 */
export const lwEntryRow = (title, value, onInput, placeholder = "", maxWidth = "200px") => html`
  <div class="adw-row">
    <div class="adw-row-content">
      <div class="adw-row-title">${title}</div>
    </div>
    <input
      type="text"
      class="adw-entry-input"
      style="max-width: ${maxWidth}"
      .value="${value}"
      @input="${onInput}"
      placeholder="${placeholder}"
    >
  </div>
`;

/**
 * Libadwaita Status Page
 */
export const lwStatusPage = (icon, title, description, action = null) => html`
  <div class="adw-status-page">
    <div class="icon">${icon}</div>
    <h2>${title}</h2>
    <p>${description}</p>
    ${action || nothing}
  </div>
`;

/**
 * Libadwaita Banner
 */
export const lwBanner = (message, type = 'info', onClose = null) => {
  const bannerClass = {
    info: 'adw-banner-info',
    success: 'adw-banner-success',
    error: 'adw-banner-error',
    warning: 'adw-banner-warning',
  }[type] || 'adw-banner-info';

  return html`
    <div class="adw-banner ${bannerClass}">
      <span class="text-sm font-bold tracking-tight">${message}</span>
      ${when(onClose, () => html`
        <button class="adw-banner-close" @click="${onClose}" title="Close">
          <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
            <path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" />
          </svg>
        </button>
      `)}
    </div>
  `;
};

/**
 * Libadwaita Segmented Control
 */
export const lwSegmentedControl = (options, width = "120px") => html`
  <div class="lw-segmented-control" style="width: ${width}">
    ${options.map(opt => html`
      <button
        class="lw-segmented-button ${classMap({ active: opt.active })}"
        @click="${opt.onClick}"
      >${opt.label}</button>
    `)}
  </div>
`;

/**
 * Status Badge
 */
export const lwBadge = (value) => html`
  <span class="value-badge">${value}</span>
`;

/**
 * Menu Item
 */
export const lwMenuItem = (label, onClick, disabled = false, icon = null) => html`
  <button
    class="adw-menu-item ${classMap({
      "opacity-50 cursor-not-allowed": disabled,
    })}"
    ?disabled="${disabled}"
    @click="${(e) => { if (!disabled) onClick(e); }}"
  >
    ${icon || nothing}
    <span>${label}</span>
  </button>
`;

/**
 * Menu Separator
 */
export const lwMenuSeparator = () => html`
  <hr class="adw-menu-separator">
`;

/**
 * Menu Button — floating dropdown menu using Floating UI
 */
export const lwMenuButton = (
  label,
  items,
  { placement = "bottom", offsetDistance = 4, buttonClass = "btn btn-secondary" } = {},
) => {
  const [isOpen, setIsOpen] = useState(false);
  const cleanupRef = useRef(null);

  const closeMenu = () => {
    setIsOpen(false);
    if (cleanupRef.value) {
      cleanupRef.value();
      cleanupRef.value = null;
    }
  };

  const handleOutsideClick = (e) => {
    if (!isOpen) return;
    if (e.target.closest(".adw-menu") || e.target.closest(".adw-menu-button-wrapper")) {
      return;
    }
    closeMenu();
  };

  useEffect(() => {
    if (isOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
    };
  }, [isOpen]);

  const toggle = (e) => {
    e.stopPropagation();
    const anchor = e.currentTarget;
    const wasOpen = isOpen;
    setIsOpen(!wasOpen);

    if (!wasOpen) {
      requestAnimationFrame(() => {
        const menu = anchor.parentElement.querySelector(".adw-menu");
        if (!menu) return;
        cleanupRef.value = autoUpdate(anchor, menu, () => {
          computePosition(anchor, menu, {
            placement,
            middleware: [flip(), shift(), offset(offsetDistance)],
          }).then(({ x, y }) => {
            if (!isOpen) return;
            menu.style.position = "absolute";
            menu.style.left = `${x}px`;
            menu.style.top = `${y}px`;
          });
        });
      });
    } else if (cleanupRef.value) {
      cleanupRef.value();
      cleanupRef.value = null;
    }
  };

  const closeOnMenuClick = () => {
    closeMenu();
  };

  return html`
    <div class="adw-menu-button-wrapper">
      <button class="${buttonClass}" @click="${toggle}">
        ${label}
      </button>
      ${when(isOpen, () => html`
        <div class="adw-menu" @click="${closeOnMenuClick}">
          ${items}
        </div>
      `)}
    </div>
  `;
};

/**
 * Split Button
 */
export const lwSplitButton = (
  primaryLabel,
  primaryAction,
  items,
  { placement = "bottom-end", offsetDistance = 4 } = {},
) => {
  const [isOpen, setIsOpen] = useState(false);
  const cleanupRef = useRef(null);

  const closeMenu = () => {
    setIsOpen(false);
    if (cleanupRef.value) {
      cleanupRef.value();
      cleanupRef.value = null;
    }
  };

  const handleOutsideClick = (e) => {
    if (!isOpen) return;
    if (e.target.closest(".adw-menu") || e.target.closest(".adw-split-button")) {
      return;
    }
    closeMenu();
  };

  useEffect(() => {
    if (isOpen) {
      document.addEventListener("mousedown", handleOutsideClick);
    }
    return () => {
      document.removeEventListener("mousedown", handleOutsideClick);
    };
  }, [isOpen]);

  const toggleMenu = (e) => {
    e.stopPropagation();
    const anchor = e.currentTarget;
    const wasOpen = isOpen;
    setIsOpen(!wasOpen);

    if (!wasOpen) {
      requestAnimationFrame(() => {
        const menu = anchor.parentElement.querySelector(".adw-menu");
        if (!menu) return;
        cleanupRef.value = autoUpdate(anchor, menu, () => {
          computePosition(anchor, menu, {
            placement,
            middleware: [flip(), shift(), offset(offsetDistance)],
          }).then(({ x, y }) => {
            if (!isOpen) return;
            menu.style.position = "absolute";
            menu.style.left = `${x}px`;
            menu.style.top = `${y}px`;
          });
        });
      });
    } else if (cleanupRef.value) {
      cleanupRef.value();
      cleanupRef.value = null;
    }
  };

  const closeOnMenuClick = () => {
    closeMenu();
  };

  const chevron = html`
    <svg
      xmlns="http://www.w3.org/2000/svg"
      class="h-4 w-4"
      fill="none"
      viewBox="0 0 24 24"
      stroke="currentColor"
    >
      <path
        stroke-linecap="round"
        stroke-linejoin="round"
        stroke-width="2"
        d="M19 9l-7 7-7-7"
      />
    </svg>
  `;

  return html`
    <div class="adw-split-button">
      <button
        class="btn btn-primary adw-split-button__action"
        @click="${primaryAction}"
      >
        ${primaryLabel}
      </button>
      <button
        class="btn btn-secondary adw-split-button__toggle"
        @click="${toggleMenu}"
        aria-label="Menu"
      >
        ${chevron}
      </button>
      ${when(isOpen, () => html`
        <div class="adw-menu" @click="${closeOnMenuClick}">
          ${items}
        </div>
      `)}
    </div>
  `;
};

/* ------------------------------------------------------------------ */
/*  Form Controls                                                     */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Switch Row — on/off toggle with label.
 *
 * @param {string} title
 * @param {boolean} checked
 * @param {(e: Event) => void} onChange
 * @param {string} [subtitle]
 */
export const lwSwitchRow = (title, checked, onChange, subtitle) => html`
  <div class="lw-switch-row">
    <div class="lw-switch-row-content" style="flex: 1; min-width: 0;">
      <div class="adw-row-title">${title}</div>
      ${when(subtitle, () => html`<div class="adw-row-subtitle">${subtitle}</div>`)}
    </div>
    <label class="lw-switch">
      <input
        type="checkbox"
        class="nd-switch"
        ?checked="${checked}"
        @change="${onChange}"
      />
      <span class="lw-switch-slider"></span>
    </label>
  </div>
`;

/**
 * Libadwaita Checkbox Row — single checkbox with label.
 *
 * @param {string} title
 * @param {boolean} checked
 * @param {(e: Event) => void} onChange
 * @param {string} [subtitle]
 */
export const lwCheckboxRow = (title, checked, onChange, subtitle) => html`
  <div class="adw-row">
    <div class="lw-checkbox">
      <input
        type="checkbox"
        ?checked="${checked}"
        @change="${onChange}"
      />
      <span class="lw-checkbox-box"></span>
      <span class="lw-checkbox-label">${title}</span>
    </div>
    ${when(subtitle, () => html`<div class="adw-row-subtitle" style="margin-left: auto;">${subtitle}</div>`)}
  </div>
`;

/**
 * Libadwaita Radio Group — mutually exclusive radio buttons.
 *
 * @param {string} title
 * @param {Array<{label: string, value: string}>} options
 * @param {string} value
 * @param {(e: Event) => void} onChange
 * @param {string} [subtitle]
 */
export const lwRadioGroup = (title, options, value, onChange, subtitle) => html`
  <div class="adw-row">
    <div class="adw-row-content" style="flex: 1;">
      <div class="adw-row-title">${title}</div>
      ${when(subtitle, () => html`<div class="adw-row-subtitle">${subtitle}</div>`)}
    </div>
    <div class="flex gap-4 items-center">
      ${options.map(opt => html`
        <label class="lw-radio">
          <input
            type="radio"
            name="${title}"
            value="${opt.value}"
            ?checked="${value === opt.value}"
            @change="${onChange}"
          />
          <span class="lw-radio-circle"></span>
          <span class="lw-radio-label">${opt.label}</span>
        </label>
      `)}
    </div>
  </div>
`;

/**
 * Libadwaita Drop-Down List Row — styled select with label.
 *
 * @param {string} title
 * @param {Array<{label: string, value: string}>} options
 * @param {string} value
 * @param {(e: Event) => void} onChange
 * @param {string} [subtitle]
 */
export const lwSelectRow = (title, options, value, onChange, subtitle) => html`
  <div class="adw-row">
    <div class="adw-row-content" style="flex: 1; min-width: 0;">
      <div class="adw-row-title">${title}</div>
      ${when(subtitle, () => html`<div class="adw-row-subtitle">${subtitle}</div>`)}
    </div>
    <div class="lw-select" style="max-width: 200px;">
      <select .value="${value}" @change="${onChange}">
        ${options.map(opt => html`<option value="${opt.value}">${opt.label}</option>`)}
      </select>
    </div>
  </div>
`;

/**
 * Libadwaita Slider Row — range slider with value display.
 *
 * @param {string} title
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @param {(e: Event) => void} onInput
 * @param {string} [subtitle]
 */
export const lwSliderRow = (title, value, min, max, onInput, subtitle) => html`
  <div class="lw-slider-row">
    <div style="flex: 1; min-width: 0;">
      <div class="adw-row-title">${title}</div>
      ${when(subtitle, () => html`<div class="adw-row-subtitle">${subtitle}</div>`)}
    </div>
    <div class="flex items-center gap-4">
      <input
        type="range"
        class="lw-slider"
        min="${min}"
        max="${max}"
        .value="${value}"
        @input="${onInput}"
      />
      <span class="lw-slider-value">${value}</span>
    </div>
  </div>
`;

/**
 * Libadwaita Spin Button Row — numeric stepper with label.
 *
 * @param {string} title
 * @param {number} value
 * @param {number} min
 * @param {number} max
 * @param {(e: Event) => void} onChange
 * @param {string} [subtitle]
 */
export const lwSpinButtonRow = (title, value, min, max, onChange, subtitle) => html`
  <div class="lw-spin-button-row">
    <div style="flex: 1; min-width: 0;">
      <div class="adw-row-title">${title}</div>
      ${when(subtitle, () => html`<div class="adw-row-subtitle">${subtitle}</div>`)}
    </div>
    <div class="lw-spin-button">
      <button
        class="lw-spin-button-decrement"
        @click="${() => onChange(Math.max(min, value - 1))}"
        aria-label="Decrement"
      >
        −
      </button>
      <input
        type="number"
        min="${min}"
        max="${max}"
        .value="${value}"
        @input="${(e) => onChange(parseInt(e.target.value, 10) || min)}"
      />
      <button
        class="lw-spin-button-increment"
        @click="${() => onChange(Math.min(max, value + 1))}"
        aria-label="Increment"
      >
        +
      </button>
    </div>
  </div>
`;

/**
 * Libadwaita Progress Bar — linear progress indicator.
 *
 * @param {string} title
 * @param {number} percent 0–100
 * @param {string} [subtitle]
 */
export const lwProgressBar = (title, percent, subtitle) => html`
  <div class="lw-progress-row">
    <div class="lw-progress-label">
      <span>${title}</span>
      <span class="lw-progress-percent">${percent}%</span>
    </div>
    ${when(subtitle, () => html`<div class="text-xs text-slate-500">${subtitle}</div>`)}
    <div class="lw-progress-bar">
      <div class="lw-progress-fill" style="width: ${percent}%"></div>
    </div>
  </div>
`;

/* ------------------------------------------------------------------ */
/*  Notifications & Dialogs                                           */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Toast — transient notification rendered into a toast container.
 *
 * @param {string} message
 * @param {'info'|'success'|'error'|'warning'} [type='info']
 * @param {number} [duration=3000]
 * @param {() => void} [onClose]
 */
export const lwToast = (message, type = 'info', duration = 3000, onClose = null) => {
  const typeClass = `lw-toast-${type}`;
  return html`
    <div class="lw-toast ${typeClass}">
      <span class="text-sm font-bold tracking-tight">${message}</span>
      ${when(onClose, () => html`
        <button class="lw-toast-close" @click="${onClose}" title="Close">
          <svg xmlns="http://www.w3.org/2000/svg" class="h-4 w-4" viewBox="0 0 20 20" fill="currentColor">
            <path fill-rule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clip-rule="evenodd" />
          </svg>
        </button>
      `)}
    </div>
  `;
};

/**
 * Libadwaita Dialog — modal dialog with header, content, and actions.
 * Controlled by the parent via the `open` prop.
 * Uses Haunted hooks internally; must be called from within a Haunted component.
 *
 * @param {boolean} open
 * @param {string} title
 * @param {import("lit-html").TemplateResult} content
 * @param {Array<{label: string, onClick: () => void, variant?: 'primary'|'secondary'|'destructive'}>} actions
 * @param {() => void} [onClose]
 */
export const lwDialog = (open, title, content, actions = [], onClose = null) => {
  const closeDialog = () => {
    if (onClose) onClose();
  };

  const backdropClick = (e) => {
    if (e.target.classList.contains("lw-dialog")) closeDialog();
  };

  return html`
    ${when(open, () => html`
      <div class="lw-dialog" @click="${backdropClick}">
        <div class="lw-dialog-backdrop" @click="${closeDialog}"></div>
        <div class="lw-dialog-panel">
          <div class="lw-dialog-header">
            <h3 class="lw-dialog-title">${title}</h3>
          </div>
          <div class="lw-dialog-content">${content}</div>
          <div class="lw-dialog-actions">
            ${actions.map(a => {
              const variantClass = {
                primary: 'btn btn-primary',
                secondary: 'btn btn-secondary',
                destructive: 'btn btn-destructive',
              }[a.variant] || 'btn btn-secondary';
              return html`
                <button class="${variantClass}" @click="${() => { a.onClick(); closeDialog(); }}">
                  ${a.label}
                </button>
              `;
            })}
          </div>
        </div>
      </div>
    `)}
  `;
};

/* ------------------------------------------------------------------ */
/*  Tooltip                                                           */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Tooltip — wrapped content with hover/focus tooltip.
 *
 * @param {string} tipText
 * @param {'top'|'bottom'} [placement='top']
 * @param {import("lit-html").TemplateResult} content
 */
export const lwTooltip = (tipText, placement = 'top', content) => html`
  <span class="lw-tooltip-trigger">
    ${content}
    <span class="lw-tooltip lw-tooltip-${placement}">${tipText}</span>
  </span>
`;

/* ------------------------------------------------------------------ */
/*  Tabs                                                              */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Tabs — tab navigation with panels.
 * Uses Haunted hooks internally; must be called from within a Haunted component.
 *
 * @param {Array<{label: string, panel: import("lit-html").TemplateResult}>} tabs
 * @param {string} [activeId]
 */
export const lwTabs = (tabs, activeId = null) => {
  const [active, setActive] = useState(activeId || tabs[0]?.label || "");
  return html`
    <div class="lw-segmented-control">
      ${tabs.map(t => html`
        <button
          class="lw-segmented-button ${classMap({ active: active === t.label })}"
          @click="${() => setActive(t.label)}"
        >
          ${t.label}
        </button>
      `)}
    </div>
    <div class="lw-tab-panels">
      ${tabs.map(t => html`
        <div class="lw-tab-panel ${classMap({ active: active === t.label })}">
          ${t.panel}
        </div>
      `)}
    </div>
  `;
};

/* ------------------------------------------------------------------ */
/*  Boxed List                                                        */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Boxed List — a selection list with border and hover states.
 *
 * @param {Array<{title: string, subtitle?: string, icon?: string, action?: import("lit-html").TemplateResult, onClick?: () => void, selected?: boolean}>} items
 * @param {string} [selectedId]
 */
export const lwBoxedList = (items, selectedId = null) => html`
  <div class="lw-boxed-list">
    ${items.map(item => html`
      <div
        class="lw-boxed-list-item ${classMap({ selected: item.selected || selectedId === item.title })}"
        @click="${item.onClick || (() => {})}"
      >
        ${when(item.icon, () => html`<span class="lw-boxed-list-item-icon">${item.icon}</span>`)}
        <div class="lw-boxed-list-item-content">
          <div class="lw-boxed-list-item-title">${item.title}</div>
          ${when(item.subtitle, () => html`<div class="lw-boxed-list-item-subtitle">${item.subtitle}</div>`)}
        </div>
        ${item.action || nothing}
      </div>
    `)}
  </div>
`;

/* ------------------------------------------------------------------ */
/*  View Switcher                                                     */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita View Switcher — pill-shaped toggle between views.
 * Supports notification badges (e.g. Page 3 with blue "3" badge).
 *
 * @param {Array<{label: string, icon?: string, badge?: string|number, onClick: () => void}>} options
 * @param {string} [activeLabel]
 */
export const lwViewSwitcher = (options, activeLabel = null) => {
  const active = activeLabel || options[0]?.label || "";
  return html`
    <div class="lw-view-switcher">
      ${options.map(opt => html`
        <button
          class="lw-view-switcher-button ${classMap({ active: active === opt.label })}"
          @click="${opt.onClick}"
        >
          ${when(opt.icon, () => html`<span class="lw-boxed-list-item-icon">${opt.icon}</span>`)}
          <span>${opt.label}</span>
          ${when(opt.badge, () => html`
            <span class="lw-view-switcher-badge">${opt.badge}</span>
          `)}
        </button>
      `)}
    </div>
  `;
};

/* ------------------------------------------------------------------ */
/*  Sidebar                                                           */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Sidebar — navigation rail with header, list, and footer.
 *
 * @param {Array<{label: string, icon?: string, onClick?: () => void, selected?: boolean}>} items
 * @param {string} [headerTitle]
 * @param {import("lit-html").TemplateResult} [footer]
 */
/* ------------------------------------------------------------------ */
/*  Spinner                                                           */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Spinner — loading indicator.
 *
 * @param {string} [size='medium']  'small' | 'medium' | 'large'
 */
export const lwSpinner = (size = 'medium') => {
  const sizeClass = {
    small: 'lw-spinner-sm',
    medium: 'lw-spinner-md',
    large: 'lw-spinner-lg',
  }[size] || 'lw-spinner-md';

  return html`
    <div class="spinner ${sizeClass}" aria-label="Loading" role="status"></div>
  `;
};

/* ------------------------------------------------------------------ */
/*  Header Bar                                                        */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Header Bar — top bar with back button, title, and action buttons.
 *
 * @param {import("lit-html").TemplateResult} start — start content (back button, etc.)
 * @param {string} title — header title
 * @param {import("lit-html").TemplateResult} [end] — end content (action buttons)
 */
export const lwHeaderBar = (start, title, end = null) => html`
  <header class="lw-header-bar">
    <div class="lw-header-bar-start">${start || nothing}</div>
    <h1 class="lw-header-bar-title">${title}</h1>
    <div class="lw-header-bar-end">${end || nothing}</div>
  </header>
`;

/**
 * Libadwaita Header Bar Button — icon button for header bar.
 *
 * @param {import("lit-html").TemplateResult} icon — icon HTML
 * @param {() => void} onClick — click handler
 * @param {string} [ariaLabel]
 */
export const lwHeaderBarButton = (icon, onClick, ariaLabel = "Button") => html`
  <button class="lw-header-bar-button" @click="${onClick}" aria-label="${ariaLabel}">
    ${icon}
  </button>
`;

/* ------------------------------------------------------------------ */
/*  Wrap Box                                                          */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Wrap Box — flow layout container that wraps children.
 *
 * @param {import("lit-html").TemplateResult} children — wrap box items
 */
export const lwWrapBox = (children) => html`
  <div class="lw-wrap-box">
    ${children}
  </div>
`;

/**
 * Libadwaita Wrap Box Item — a chip-like item inside a wrap box.
 *
 * @param {import("lit-html").TemplateResult} icon — optional icon
 * @param {string} label — item label
 * @param {() => void} [onClick]
 * @param {boolean} [selected]
 */
export const lwWrapBoxItem = (icon, label, onClick = null, selected = false) => html`
  <div
    class="lw-wrap-box-item ${classMap({ selected })}"
    @click="${onClick || (() => {})}"
  >
    ${when(icon, () => html`<span class="lw-wrap-box-item-icon">${icon}</span>`)}
    <span>${label}</span>
  </div>
`;
