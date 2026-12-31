import { html, when, nothing } from "/vendor/lit-html.js";
import { classMap } from "/vendor/lit-html.js";
import { component, virtual, useState, useEffect, useRef } from "/vendor/haunted.js";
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
 * Menu Section — labeled group inside a popover menu.
 *
 * @param {string} title
 * @param {import("lit-html").TemplateResult} items
 */
export const lwMenuSection = (title, items) => html`
  <div class="adw-menu-section" role="group" aria-label="${title}">
    <div class="adw-menu-section-title">${title}</div>
    ${items}
  </div>
`;

/**
 * Menu Check Item — toggleable check item inside a popover menu.
 *
 * @param {string} label
 * @param {boolean} checked
 * @param {(e: Event) => void} onClick
 * @param {boolean} [disabled=false]
 */
export const lwMenuCheckItem = (label, checked, onClick, disabled = false) => html`
  <button
    class="adw-menu-item ${classMap({
      "opacity-50 cursor-not-allowed": disabled,
    })}"
    role="menuitemcheckbox"
    aria-checked="${checked ? "true" : "false"}"
    ?disabled="${disabled}"
    @click="${(e) => {
      e.stopPropagation();
      if (!disabled) onClick(e);
    }}"
  >
    <span class="adw-menu-check-indicator">${checked ? "✓" : ""}</span>
    <span>${label}</span>
  </button>
`;

/**
 * Menu Radio Item — mutually exclusive option inside a popover menu.
 *
 * @param {string} label
 * @param {boolean} selected
 * @param {(e: Event) => void} onClick
 * @param {boolean} [disabled=false]
 */
export const lwMenuRadioItem = (label, selected, onClick, disabled = false) => html`
  <button
    class="adw-menu-item ${classMap({
      "opacity-50 cursor-not-allowed": disabled,
    })}"
    role="menuitemradio"
    aria-checked="${selected ? "true" : "false"}"
    ?disabled="${disabled}"
    @click="${(e) => {
      e.stopPropagation();
      if (!disabled) onClick(e);
    }}"
  >
    <span class="adw-menu-check-indicator">${selected ? "●" : "○"}</span>
    <span>${label}</span>
  </button>
`;

/**
 * Menu Button — floating dropdown menu using Floating UI
 */
export const lwMenuButton = virtual((
  label,
  items,
  { placement = "bottom-start", offsetDistance = 4, buttonClass = "btn btn-secondary", icon = null } = {},
) => {
  const [isOpen, setIsOpen] = useState(false);
  const cleanupRef = useRef(null);
  const wrapperRef = useRef(null);

  const closeMenu = () => {
    setIsOpen(false);
    if (cleanupRef.value) {
      cleanupRef.value();
      cleanupRef.value = null;
    }
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleOutsideClick = (e) => {
      if (wrapperRef.value && wrapperRef.value.contains(e.target)) {
        return;
      }
      closeMenu();
    };
    const handleEscape = (e) => {
      if (e.key === "Escape") closeMenu();
    };
    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen]);

  useEffect(() => () => {
    if (cleanupRef.value) {
      cleanupRef.value();
      cleanupRef.value = null;
    }
  }, []);

  const toggle = (e) => {
    e.stopPropagation();
    const anchor = e.currentTarget;
    wrapperRef.value = anchor.closest(".adw-menu-button-wrapper");
    const wasOpen = isOpen;
    setIsOpen(!wasOpen);

    if (!wasOpen) {
      requestAnimationFrame(() => {
        const menu = wrapperRef.value?.querySelector(".adw-menu");
        if (!menu) return;
        cleanupRef.value = autoUpdate(anchor, menu, () => {
          computePosition(anchor, menu, {
            strategy: "fixed",
            placement,
            middleware: [flip(), shift({ padding: 8 }), offset(offsetDistance)],
          }).then(({ x, y }) => {
            menu.style.position = "fixed";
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

  return html`
    <div class="adw-menu-button-wrapper">
      <button
        type="button"
        class="${buttonClass}"
        aria-haspopup="menu"
        aria-expanded="${isOpen ? "true" : "false"}"
        @click="${toggle}"
      >
        ${icon ? html`<span class="inline-flex items-center mr-1">${icon}</span>` : nothing}
        <span>${label}</span>
      </button>
      ${when(isOpen, () => html`
        <div class="adw-menu" role="menu" @click="${closeMenu}">
          ${items}
        </div>
      `)}
    </div>
  `;
});

/**
 * Split Button — primary action paired with a dropdown menu
 */
export const lwSplitButton = virtual((
  primaryLabel,
  primaryAction,
  items,
  {
    placement = "bottom-end",
    offsetDistance = 4,
    variant = "primary",
    pill = false,
    icon = null,
    disabled = false,
  } = {},
) => {
  const [isOpen, setIsOpen] = useState(false);
  const cleanupRef = useRef(null);
  const wrapperRef = useRef(null);

  const closeMenu = () => {
    setIsOpen(false);
    if (cleanupRef.value) {
      cleanupRef.value();
      cleanupRef.value = null;
    }
  };

  useEffect(() => {
    if (!isOpen) return undefined;
    const handleOutsideClick = (e) => {
      if (wrapperRef.value && wrapperRef.value.contains(e.target)) {
        return;
      }
      closeMenu();
    };
    const handleEscape = (e) => {
      if (e.key === "Escape") closeMenu();
    };
    document.addEventListener("pointerdown", handleOutsideClick);
    document.addEventListener("keydown", handleEscape);
    return () => {
      document.removeEventListener("pointerdown", handleOutsideClick);
      document.removeEventListener("keydown", handleEscape);
    };
  }, [isOpen]);

  useEffect(() => () => {
    if (cleanupRef.value) {
      cleanupRef.value();
      cleanupRef.value = null;
    }
  }, []);

  const toggleMenu = (e) => {
    e.stopPropagation();
    const anchor = e.currentTarget;
    wrapperRef.value = anchor.closest(".adw-split-button");
    const wasOpen = isOpen;
    setIsOpen(!wasOpen);

    if (!wasOpen) {
      requestAnimationFrame(() => {
        const menu = wrapperRef.value?.querySelector(".adw-menu");
        if (!menu) return;
        cleanupRef.value = autoUpdate(wrapperRef.value, menu, () => {
          computePosition(wrapperRef.value, menu, {
            strategy: "fixed",
            placement,
            middleware: [flip(), shift({ padding: 8 }), offset(offsetDistance)],
          }).then(({ x, y }) => {
            menu.style.position = "fixed";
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

  const btnVariantClass = variant === "secondary"
    ? "btn-secondary"
    : variant === "destructive"
      ? "btn-destructive"
      : "btn-primary";

  return html`
    <div class="adw-split-button ${classMap({ "btn-pill": pill })}">
      <button
        type="button"
        class="btn ${btnVariantClass} adw-split-button__action"
        ?disabled="${disabled}"
        @click="${primaryAction}"
      >
        ${icon ? html`<span class="inline-flex items-center">${icon}</span>` : nothing}
        <span>${primaryLabel}</span>
      </button>
      <button
        type="button"
        class="btn ${btnVariantClass} adw-split-button__toggle"
        ?disabled="${disabled}"
        @click="${toggleMenu}"
        aria-label="Menu"
        aria-haspopup="menu"
        aria-expanded="${isOpen ? "true" : "false"}"
      >
        ${chevron}
      </button>
      ${when(isOpen, () => html`
        <div class="adw-menu" role="menu" @click="${closeMenu}">
          ${items}
        </div>
      `)}
    </div>
  `;
});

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
    <label class="lw-checkbox">
      <input
        type="checkbox"
        ?checked="${checked}"
        @change="${onChange}"
      />
      <span class="lw-checkbox-box"></span>
      <span class="lw-checkbox-label">${title}</span>
    </label>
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
 * Libadwaita Dialog — modal dialog with header, content, and actions.
 * Controlled by the parent via the `open` prop.
 * Uses Haunted hooks internally; must be called from within a Haunted component.
 *
 * @param {boolean} open
 * @param {string} title
 * @param {import("lit-html").TemplateResult} content
 * @param {Array<{label: string, onClick: () => void, variant?: 'primary'|'secondary'|'destructive', closeOnClick?: boolean}>} actions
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
                <button class="${variantClass}" @click="${() => {
                  a.onClick();
                  if (a.closeOnClick !== false) closeDialog();
                }}">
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
export const lwTabs = virtual((tabs, activeId = null) => {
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
});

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
/*  Sidebar & Navigation Patterns (GNOME / Libadwaita)                */
/* ------------------------------------------------------------------ */

/**
 * Libadwaita Sidebar — navigation rail with header, list, and footer.
 *
 * @param {Array<{id?: string, label: string, icon?: string|import("lit-html").TemplateResult, badge?: string|number, onClick?: () => void, selected?: boolean}>} items
 * @param {string|null} [headerTitle]
 * @param {import("lit-html").TemplateResult|null} [footer]
 */
export const lwSidebar = (items, headerTitle = null, footer = null) => html`
  <aside class="lw-sidebar">
    ${when(headerTitle, () => html`
      <div class="lw-sidebar-header">
        <span>${headerTitle}</span>
      </div>
    `)}
    <nav class="lw-sidebar-list">
      ${items.map(item => html`
        <button
          type="button"
          class="lw-sidebar-item ${classMap({ selected: Boolean(item.selected) })}"
          @click="${item.onClick || (() => {})}"
        >
          ${when(item.icon, () => html`<span class="shrink-0">${item.icon}</span>`)}
          <span class="lw-sidebar-item-label">${item.label}</span>
          ${when(item.badge !== undefined && item.badge !== null, () => lwBadge(item.badge))}
        </button>
      `)}
    </nav>
    ${when(footer, () => html`
      <div class="lw-sidebar-footer">${footer}</div>
    `)}
  </aside>
`;

/**
 * Libadwaita Navigation Split View (AdwNavigationSplitView)
 * Master-detail two-pane navigation layout with responsive mobile sidebar toggle.
 *
 * @param {string} sidebarTitle
 * @param {Array<{id: string, label: string, icon?: string|import("lit-html").TemplateResult, badge?: string|number}>} navItems
 * @param {string} activeId
 * @param {(id: string) => void} onSelect
 * @param {import("lit-html").TemplateResult} detailContent
 * @param {{ sidebarFooter?: import("lit-html").TemplateResult, detailTitle?: string, detailHeaderEnd?: import("lit-html").TemplateResult }} [options]
 */
export const lwNavigationSplitView = virtual((
  sidebarTitle,
  navItems,
  activeId,
  onSelect,
  detailContent,
  { sidebarFooter = null, detailTitle = null, detailHeaderEnd = null } = {},
) => {
  const [mobileOpen, setMobileOpen] = useState(false);
  const activeItem = navItems.find(item => item.id === activeId) || navItems[0];
  const resolvedTitle = detailTitle || activeItem?.label || "";

  return html`
    <div class="lw-nav-split-view">
      <aside class="lw-nav-split-sidebar ${classMap({ open: mobileOpen })}">
        <div class="lw-nav-split-pane-header">
          <span>${sidebarTitle}</span>
          <button
            type="button"
            class="btn btn-flat lw-nav-split-mobile-toggle px-2 py-1 text-xs"
            @click="${() => setMobileOpen(false)}"
            aria-label="Close sidebar"
          >✕</button>
        </div>
        <nav class="lw-sidebar-list">
          ${navItems.map(item => html`
            <button
              type="button"
              class="lw-sidebar-item ${classMap({ selected: item.id === activeId })}"
              @click="${() => {
                onSelect(item.id);
                setMobileOpen(false);
              }}"
            >
              ${when(item.icon, () => html`<span class="shrink-0">${item.icon}</span>`)}
              <span class="lw-sidebar-item-label">${item.label}</span>
              ${when(item.badge !== undefined && item.badge !== null, () => lwBadge(item.badge))}
            </button>
          `)}
        </nav>
        ${when(sidebarFooter, () => html`
          <div class="lw-sidebar-footer">${sidebarFooter}</div>
        `)}
      </aside>
      <section class="lw-nav-split-content">
        <div class="lw-nav-split-pane-header">
          <div class="flex items-center gap-2 min-w-0">
            <button
              type="button"
              class="btn btn-flat lw-nav-split-mobile-toggle px-2 py-1"
              @click="${() => setMobileOpen(!mobileOpen)}"
              aria-label="Toggle sidebar"
            >☰</button>
            <span class="truncate">${resolvedTitle}</span>
          </div>
          ${detailHeaderEnd || nothing}
        </div>
        <div class="lw-nav-split-pane-body">
          ${detailContent}
        </div>
      </section>
    </div>
  `;
});

/**
 * Libadwaita Navigation View (AdwNavigationView)
 * Stack-based drill-down navigation with automatic Back button in the header bar.
 *
 * @param {Array<{title: string, content: import("lit-html").TemplateResult}>} stack
 * @param {() => void} onPop
 * @param {import("lit-html").TemplateResult|null} [headerEnd]
 */
export const lwNavigationView = (stack, onPop, headerEnd = null) => {
  const currentPage = stack[stack.length - 1] || { title: "", content: nothing };
  const canGoBack = stack.length > 1;

  return html`
    <div class="lw-nav-view">
      ${lwHeaderBar(
        canGoBack
          ? lwHeaderBarButton(html`<span>←</span>`, onPop, "Back")
          : nothing,
        currentPage.title,
        headerEnd
      )}
      <div class="lw-nav-view-body">
        ${currentPage.content}
      </div>
    </div>
  `;
};

/**
 * Libadwaita Navigation Row (AdwActionRow with activatable chevron)
 *
 * @param {string} title
 * @param {string|null} [subtitle]
 * @param {() => void} [onClick]
 * @param {string|import("lit-html").TemplateResult|null} [icon]
 * @param {string|number|null} [badge]
 */
export const lwNavigationRow = (title, subtitle = null, onClick = () => {}, icon = null, badge = null) => html`
  <button type="button" class="lw-nav-row" @click="${onClick}">
    <div class="flex items-center gap-3 min-w-0">
      ${when(icon, () => html`<span class="shrink-0 text-base">${icon}</span>`)}
      <div class="min-w-0">
        <div class="adw-row-title truncate">${title}</div>
        ${when(subtitle, () => html`<div class="adw-row-subtitle truncate">${subtitle}</div>`)}
      </div>
    </div>
    <div class="flex items-center gap-2 shrink-0">
      ${when(badge !== undefined && badge !== null, () => lwBadge(badge))}
      <span class="lw-nav-row-chevron" aria-hidden="true">›</span>
    </div>
  </button>
`;

/**
 * Libadwaita View Switcher Bar (AdwViewSwitcherBar)
 * Compact bottom navigation bar for narrow viewports.
 *
 * @param {Array<{label: string, icon?: string|import("lit-html").TemplateResult, badge?: string|number, onClick: () => void}>} options
 * @param {string|null} [activeLabel]
 */
export const lwViewSwitcherBar = (options, activeLabel = null) => {
  const active = activeLabel || options[0]?.label || "";
  return html`
    <nav class="lw-view-switcher-bar" aria-label="View switcher bar">
      ${options.map(opt => html`
        <button
          type="button"
          class="lw-view-switcher-bar-item ${classMap({ active: active === opt.label })}"
          @click="${opt.onClick}"
        >
          ${when(opt.badge !== undefined && opt.badge !== null, () => html`
            <span class="lw-view-switcher-bar-badge">${opt.badge}</span>
          `)}
          ${when(opt.icon, () => html`<span class="text-base leading-none">${opt.icon}</span>`)}
          <span>${opt.label}</span>
        </button>
      `)}
    </nav>
  `;
};

/**
 * Libadwaita Path Bar / Breadcrumb Trail (GtkPathBar pattern)
 *
 * @param {Array<{label: string, icon?: string, onClick?: () => void, active?: boolean}>} segments
 */
export const lwPathBar = (segments) => html`
  <nav class="lw-path-bar" aria-label="Breadcrumb">
    ${segments.map((seg, idx) => html`
      ${idx > 0 ? html`<span class="lw-path-bar-sep" aria-hidden="true">/</span>` : nothing}
      <button
        type="button"
        class="lw-path-bar-item ${classMap({ active: Boolean(seg.active || idx === segments.length - 1) })}"
        @click="${seg.onClick || (() => {})}"
      >
        ${when(seg.icon, () => html`<span>${seg.icon}</span>`)}
        <span>${seg.label}</span>
      </button>
    `)}
  </nav>
`;

/**
 * Libadwaita Carousel (AdwCarousel + AdwCarouselIndicatorDots)
 *
 * @param {Array<import("lit-html").TemplateResult>} slides
 * @param {{ showArrows?: boolean, showDots?: boolean }} [options]
 */
export const lwCarousel = virtual((slides, { showArrows = true, showDots = true } = {}) => {
  const [index, setIndex] = useState(0);
  const safeIndex = Math.min(Math.max(index, 0), Math.max(slides.length - 1, 0));

  const prev = () => setIndex(Math.max(0, safeIndex - 1));
  const next = () => setIndex(Math.min(slides.length - 1, safeIndex + 1));

  return html`
    <div class="lw-carousel">
      <div class="lw-carousel-viewport">
        <div
          class="lw-carousel-track"
          style="transform: translateX(-${safeIndex * 100}%);"
        >
          ${slides.map(slide => html`
            <div class="lw-carousel-slide">${slide}</div>
          `)}
        </div>
      </div>
      ${when(slides.length > 1 && (showArrows || showDots), () => html`
        <div class="lw-carousel-controls">
          ${showArrows
            ? html`
              <button
                type="button"
                class="btn btn-secondary btn-pill px-3 py-1 text-xs"
                ?disabled="${safeIndex === 0}"
                @click="${prev}"
              >← Prev</button>
            `
            : html`<span></span>`}
          ${showDots
            ? html`
              <div class="lw-carousel-dots" role="tablist" aria-label="Carousel pages">
                ${slides.map((_, i) => html`
                  <button
                    type="button"
                    class="lw-carousel-dot ${classMap({ active: i === safeIndex })}"
                    aria-label="Slide ${i + 1}"
                    aria-selected="${i === safeIndex ? "true" : "false"}"
                    @click="${() => setIndex(i)}"
                  ></button>
                `)}
              </div>
            `
            : nothing}
          ${showArrows
            ? html`
              <button
                type="button"
                class="btn btn-secondary btn-pill px-3 py-1 text-xs"
                ?disabled="${safeIndex === slides.length - 1}"
                @click="${next}"
              >Next →</button>
            `
            : html`<span></span>`}
        </div>
      `)}
    </div>
  `;
});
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
/**
 * Libadwaita Toolbar Row — consistent action bar for tool pages.
 * Left group typically holds a title/file name, badges, or controls;
 * right group holds buttons, split buttons, and menus.
 *
 * @param {object} [options]
 * @param {any} [options.left] - Left-aligned content.
 * @param {any} [options.right] - Right-aligned actions.
 * @param {string} [options.title] - Optional title text for the left group.
 * @param {string} [options.subtitle] - Optional subtitle text under the title.
 * @param {string} [options.className] - Extra classes on the toolbar wrapper.
 */
export const lwToolbar = ({ left = null, right = null, title = null, subtitle = null, className = "" } = {}) => html`
  <div class="lw-toolbar ${className}">
    <div class="lw-toolbar-group lw-toolbar-left">
      ${title ? html`
        <div class="lw-toolbar-heading">
          <span class="lw-toolbar-title">${title}</span>
          ${subtitle ? html`<span class="lw-toolbar-subtitle">${subtitle}</span>` : ""}
        </div>
      ` : ""}
      ${left || ""}
    </div>
    ${right ? html`
      <div class="lw-toolbar-group lw-toolbar-right">${right}</div>
    ` : ""}
  </div>
`;

/**
 * Libadwaita Toolbar Divider — vertical separator for toolbar groups.
 */
export const lwToolbarDivider = () => html`
  <span class="lw-toolbar-divider" aria-hidden="true"></span>
`;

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
