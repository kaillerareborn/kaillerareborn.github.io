const contentCache = new Map();
const abortControllers = new Map();

let activeSubPopup = null;
let lastFocusedElement = null;
let activeChipTrigger = null;

const focusableSelector =
  'button, [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

const skeletonHTML = `
  <div class="skeleton-wrapper">
    <div class="skeleton skeleton-title"></div>
    <div class="skeleton skeleton-text"></div>
    <div class="skeleton skeleton-text"></div>
    <div class="skeleton skeleton-text skeleton-text-short"></div>
  </div>
`;

const TRANSITION_SETTLE_MS = 250;

const getFocusableElements = (element) => {
  return Array.from(element.querySelectorAll(focusableSelector)).filter((el) => {
    const style = getComputedStyle(el);
    if (style.display === "none" || style.visibility === "hidden") return false;
    return el.getClientRects().length > 0;
  });
};

const animateShow = (element) => {
  if (!element) return;
  element.dataset.isClosing = "false";
  element.style.display = "block";
  void element.offsetHeight;
  element.classList.add("show");
};

const animateHide = (element, onHidden = null) => {
  if (!element) return;
  element.dataset.isClosing = "true";
  element.classList.remove("show");

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    if (element.dataset.isClosing === "true") {
      element.style.display = "none";
      onHidden?.();
      delete element.dataset.isClosing;
    }
  };

  element.addEventListener(
    "transitionend",
    (e) => {
      if (e.target === element) cleanup();
    },
    { once: true },
  );

  setTimeout(cleanup, TRANSITION_SETTLE_MS);
};

const toggleScrollLock = (shouldLock) => {
  document.body.classList.toggle("popup-open", shouldLock);
  const main = document.getElementById("main-content");
  const header = document.querySelector(".glass-header");
  for (const el of [main, header]) {
    if (!el) continue;
    if (shouldLock) {
      el.setAttribute("inert", "");
      el.setAttribute("aria-hidden", "true");
    } else {
      el.removeAttribute("inert");
      el.removeAttribute("aria-hidden");
    }
  }
};

const isExternalUrl = (url) =>
  typeof url === "string" && url.startsWith("http");

const setExternalLink = (el, url) => {
  if (!el || !isExternalUrl(url)) return;
  el.setAttribute("target", "_blank");
  el.setAttribute("rel", "noopener noreferrer");
};

const applySortState = (th, sortColumn, sortDir) => {
  const isMatch = th.dataset.sort === sortColumn;
  th.classList.toggle("sort-asc", isMatch && sortDir === "asc");
  th.classList.toggle("sort-desc", isMatch && sortDir === "desc");
  th.setAttribute(
    "aria-sort",
    isMatch ? (sortDir === "asc" ? "ascending" : "descending") : "none",
  );
};

const renderAllTables = (counterType = activeTab) => {
  for (const type of Object.keys(tablesState)) {
    filterData(type);
    renderTable(type);
  }
  updateCounterText(counterType);
};

const closeActiveSubPopup = () => {
  if (!activeSubPopup) return;
  activeSubPopup.classList.remove("md3-subpopup-open");
  const prevCategory = activeSubPopup.closest(".md3-popup-category");
  if (prevCategory) {
    prevCategory.classList.remove("md3-popup-category--active");
    const trigger = prevCategory.querySelector(
      ".md3-popup-link.md3-popup-with-arrow",
    );
    trigger?.setAttribute("aria-expanded", "false");
  }
  activeSubPopup = null;
};

const closeAllChips = (restoreFocus = false) => {
  for (const chip of document.querySelectorAll(".md3-chip-popup")) {
    chip.classList.remove(
      "md3-chip--active",
      "md3-popup-right",
      "md3-popup-up",
    );

    const popup = chip.querySelector(".md3-small-popup");
    if (popup) animateHide(popup);

    const button = chip.querySelector("button");
    button?.setAttribute("aria-expanded", "false");
  }
  closeActiveSubPopup();

  if (restoreFocus && activeChipTrigger) {
    if (document.body.contains(activeChipTrigger)) activeChipTrigger.focus();
    activeChipTrigger = null;
  }
};

const trapFocus = (element, event) => {
  const focusableContent = getFocusableElements(element);
  if (focusableContent.length === 0) {
    event.preventDefault();
    return;
  }

  const firstFocusable = focusableContent[0];
  const lastFocusable = focusableContent[focusableContent.length - 1];
  const isShiftTab =
    event.shiftKey && document.activeElement === firstFocusable;
  const isTab = !event.shiftKey && document.activeElement === lastFocusable;

  if (isShiftTab || isTab) {
    (isShiftTab ? lastFocusable : firstFocusable).focus();
    event.preventDefault();
  }
};

const handlePopupKeydown = (e) => {
  const popup = document.getElementById("popup");
  if (!popup?.classList.contains("show") || e.key !== "Tab") return;
  trapFocus(popup, e);
};

const openMainPopup = async (triggerElement) => {
  const popup = document.getElementById("popup");
  const popupContentWrapper = document.getElementById("popup-content-wrapper");
  const popupTitle = document.getElementById("popup-title");
  const type = triggerElement.getAttribute("data-trigger-popup");
  const url = triggerElement.getAttribute("data-source");

  if (!url || !popup || !popupContentWrapper) return;

  closeAllChips(false);

  lastFocusedElement =
    triggerElement instanceof HTMLElement
      ? triggerElement
      : document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

  popupContentWrapper.innerHTML = skeletonHTML;

  const overlay = document.querySelector(".overlay");
  if (overlay) animateShow(overlay);

  popup.removeAttribute("aria-hidden");
  popup.removeAttribute("inert");
  animateShow(popup);

  document.addEventListener("keydown", handlePopupKeydown);

  const closeBtn = popup.querySelector(".close");
  closeBtn?.focus();
  toggleScrollLock(true);

  if (contentCache.has(type)) {
    renderPopupContent(
      contentCache.get(type),
      type,
      popupContentWrapper,
      popupTitle,
    );
    return;
  }

  abortControllers.get(type)?.abort();
  const controller = new AbortController();
  abortControllers.set(type, controller);

  try {
    const response = await fetch(url, { signal: controller.signal });
    if (!response.ok) throw new Error("Unable to load content");
    const htmlText = await response.text();
    contentCache.set(type, htmlText);
    renderPopupContent(htmlText, type, popupContentWrapper, popupTitle);
  } catch (error) {
    if (error.name === "AbortError") return;
    console.error("Error loading popup content:", error);
    const alertDiv = document.createElement("div");
    alertDiv.setAttribute("role", "alert");
    alertDiv.setAttribute("aria-live", "assertive");
    const alertP = document.createElement("p");
    alertP.textContent =
      error.message || "Unable to load content. Please try again.";
    alertDiv.appendChild(alertP);
    popupContentWrapper.innerHTML = "";
    popupContentWrapper.appendChild(alertDiv);
    if (popupTitle) popupTitle.textContent = "Error Loading Content";
  } finally {
    abortControllers.delete(type);
  }
};

const renderPopupContent = (htmlText, type, wrapper, titleEl) => {
  const parser = new DOMParser();
  const doc = parser.parseFromString(htmlText, "text/html");

  doc.querySelectorAll("script").forEach((script) => script.remove());

  doc.querySelectorAll("a").forEach((link) => {
    setExternalLink(link, link.getAttribute("href"));
  });

  if (titleEl) {
    const firstHeader = doc.querySelector("h1, h2, h3");
    titleEl.innerHTML =
      firstHeader?.innerHTML || type[0].toUpperCase() + type.slice(1);
    firstHeader?.remove();
  }

  wrapper.innerHTML =
    doc.body.childNodes.length === 0 ? "<p>No content available.</p>" : "";

  if (doc.body.childNodes.length > 0) {
    wrapper.append(...doc.body.childNodes);
  }

  adjustPreWidths(wrapper);
};

const setupScrollSync = (scrollPair) => {
  if (!scrollPair || scrollPair.dataset.scrollSynced) return;

  const contentEl = scrollPair.querySelector(".glass-scroll-content");
  const scrollbarCol = scrollPair.querySelector(".glass-scrollbar-col");
  const sizer = scrollPair.querySelector(".glass-scrollbar-sizer");
  if (!contentEl || !scrollbarCol || !sizer) return;

  scrollPair.dataset.scrollSynced = "true";

  const updateSizer = () => {
    sizer.style.height = `${contentEl.scrollHeight}px`;
  };

  let suppressScroll = false;

  const sync = (fromEl, toEl) => {
    if (suppressScroll) return;
    suppressScroll = true;
    const fromRange = fromEl.scrollHeight - fromEl.clientHeight;
    if (fromRange <= 0) {
      toEl.scrollTop = 0;
    } else {
      const ratio = fromEl.scrollTop / fromRange;
      const toRange = toEl.scrollHeight - toEl.clientHeight;
      toEl.scrollTop = ratio * Math.max(toRange, 0);
    }
    requestAnimationFrame(() => {
      suppressScroll = false;
    });
  };

  contentEl.addEventListener("scroll", () => sync(contentEl, scrollbarCol), {
    passive: true,
  });
  scrollbarCol.addEventListener("scroll", () => sync(scrollbarCol, contentEl), {
    passive: true,
  });

  const ro = new ResizeObserver(updateSizer);
  ro.observe(contentEl);
  ro.observe(contentEl.querySelector("tbody") || contentEl);

  updateSizer();
  sync(contentEl, scrollbarCol);
};

const adjustPreWidths = (wrapper) => {
  const preElements = wrapper.querySelectorAll("pre");
  if (preElements.length === 0) return;

  requestAnimationFrame(() => {
    let maxWidth = 0;
    for (const pre of preElements) {
      maxWidth = Math.max(maxWidth, pre.scrollWidth);
    }

    if (maxWidth > 0) {
      for (const pre of preElements) {
        pre.style.width = `${maxWidth}px`;
      }
    }
  });
};

const closeMainPopup = () => {
  const popup = document.getElementById("popup");
  if (!popup?.classList.contains("show")) return;

  const overlay = document.querySelector(".overlay");

  document.removeEventListener("keydown", handlePopupKeydown);

  if (popup.contains(document.activeElement)) {
    document.activeElement.blur();
  }

  toggleScrollLock(false);

  animateHide(popup, () => {
    popup.setAttribute("aria-hidden", "true");
    popup.setAttribute("inert", "");
  });

  animateHide(overlay);

  if (lastFocusedElement?.isConnected) lastFocusedElement.focus();
  lastFocusedElement = null;
};

const handleGlobalClose = () => {
  closeAllChips(true);
  closeMainPopup();
};

const checkPopupPosition = (chip, popup) => {
  if (!popup || window.innerWidth <= 600) {
    chip?.classList.remove("md3-popup-right", "md3-popup-up");
    return;
  }

  const wasHidden = !popup.classList.contains("show");
  if (wasHidden) {
    popup.classList.add("measuring");
  }

  const rect = popup.getBoundingClientRect();
  const viewportWidth = window.innerWidth;
  const viewportHeight = window.innerHeight;

  chip.classList.toggle("md3-popup-right", rect.right > viewportWidth);
  chip.classList.toggle("md3-popup-up", rect.bottom > viewportHeight);

  if (wasHidden) {
    popup.classList.remove("measuring");
  }
};

document.addEventListener("click", (e) => {
  const popupTrigger = e.target.closest("[data-trigger-popup]");
  if (popupTrigger) {
    e.preventDefault();
    openMainPopup(popupTrigger);
    return;
  }

  if (e.target.closest(".close")) {
    closeMainPopup();
    return;
  }

  const chip = e.target.closest(".md3-chip-popup");
  if (chip) {
    if (e.target.closest(".md3-popup-link, .md3-small-popup")) return;

    const button = chip.querySelector("button");
    const popup = chip.querySelector(".md3-small-popup");
    const wasOpen = popup?.classList.contains("show");

    closeAllChips(false);

    if (!wasOpen && popup) {
      activeChipTrigger = button;
      checkPopupPosition(chip, popup);
      animateShow(popup);
      button?.setAttribute("aria-expanded", "true");
      chip.classList.add("md3-chip--active");
      const firstFocusable = getFocusableElements(popup)[0];
      firstFocusable?.focus();
    } else {
      activeChipTrigger = null;
    }
    return;
  }

  if (!e.target.closest(".popup-content")) handleGlobalClose();
});

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") handleGlobalClose();

  if (e.key === "Tab") {
    const activeChip = document.querySelector(
      ".md3-chip-popup.md3-chip--active",
    );
    if (activeChip) trapFocus(activeChip.querySelector(".md3-small-popup"), e);
  }
});

let hoverTimeout = null;

const initializeSubMenus = () => {
  for (const category of document.querySelectorAll(".md3-popup-category")) {
    const triggerBtn = category.querySelector(
      ".md3-popup-link.md3-popup-with-arrow",
    );
    const subPopup = category.querySelector(".md3-small-popup--level2");
    if (!triggerBtn || !subPopup) continue;

    const openSubmenu = () => {
      clearTimeout(hoverTimeout);
      if (activeSubPopup && activeSubPopup !== subPopup) closeActiveSubPopup();
      subPopup.classList.add("md3-subpopup-open");
      activeSubPopup = subPopup;
      category.classList.add("md3-popup-category--active");
      triggerBtn.setAttribute("aria-expanded", "true");
    };

    const closeSubmenu = () => {
      if (activeSubPopup === subPopup) closeActiveSubPopup();
    };

    if (window.matchMedia("(hover: hover)").matches) {
      category.addEventListener("mouseenter", () => {
        if (window.innerWidth > 600) openSubmenu();
      });

      category.addEventListener("mouseleave", () => {
        if (window.innerWidth > 600)
          hoverTimeout = setTimeout(closeSubmenu, TRANSITION_SETTLE_MS);
      });
    }

    triggerBtn.addEventListener("click", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (activeSubPopup === subPopup) {
        closeActiveSubPopup();
      } else {
        openSubmenu();
        const firstFocusable = getFocusableElements(subPopup)[0];
        firstFocusable?.focus();
      }
    });

    triggerBtn.addEventListener("focus", () => {
      if (activeSubPopup && activeSubPopup !== subPopup) closeActiveSubPopup();
    });

    subPopup.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        closeSubmenu();
        triggerBtn.focus();
      }
    });
  }
};

const oldEmulatorsData = [
  {
    category: "Arcade",
    id: "arcade-menu",
    items: [
      { type: "header", text: "Arcade" },
      {
        type: "link",
        text: "MAME32k",
        url: "https://kr.2manygames.fr/emulators/MAME32k%200.64%20(Feb%20%203%202003).zip",
      },
      {
        type: "link",
        text: "MAME32++",
        url: "https://kr.2manygames.fr/emulators/MAME32++%200.119%20(Sep%2014%202007).zip",
      },
      {
        type: "link",
        text: "Houba",
        url: "https://kr.2manygames.fr/emulators/Houba32K+%200.125%20R13%20(Jun%2027%202009).zip",
      },
    ],
  },
  {
    category: "Atari",
    id: "atari-menu",
    items: [
      { type: "header", text: "8 bit systems" },
      {
        type: "link",
        text: "Atari800Win Plus",
        url: "https://kr.2manygames.fr/emulators/Atari800Win%20PLus%204.1.zip",
      },
    ],
  },
  {
    category: "Commodore",
    id: "commodore-menu",
    items: [
      { type: "header", text: "Amiga" },
      {
        type: "link",
        text: "WinUAE-Kaillera",
        url: "https://kr.2manygames.fr/emulators/WinUAE-Kaillera-2-2.zip",
      },
      { type: "header", text: "C64" },
      {
        type: "link",
        text: "CCS64",
        url: "https://www.emu-france.com/?wpfb_dl=7893",
      },
    ],
  },
  {
    category: "Mattel",
    id: "mattel-menu",
    items: [
      { type: "header", text: "Intellivision" },
      {
        type: "link",
        text: "Nostalgia",
        url: "https://kr.2manygames.fr/emulators/Nostalgia%205.0.zip",
      },
    ],
  },
  {
    category: "Microsoft",
    id: "microsoft-menu",
    items: [
      { type: "header", text: "MSX" },
      {
        type: "link",
        text: "Meisei",
        url: "https://kr.2manygames.fr/emulators/Meisei%201.3.2.zip",
      },
    ],
  },
  {
    category: "Nintendo",
    id: "nintendo-menu",
    items: [
      { type: "header", text: "NES" },
      {
        type: "link",
        text: "Nestopia",
        url: "https://kr.2manygames.fr/emulators/Nestopia%201.40.zip",
      },
      { type: "header", text: "SNES" },
      {
        type: "link",
        text: "Snes9k",
        url: "https://kr.2manygames.fr/emulators/Snes9k%200.09z.zip",
      },
      { type: "header", text: "N64" },
      {
        type: "link",
        text: "Mupen64++",
        url: "https://kr.2manygames.fr/emulators/Mupen64++%20Beta%200.1.3.12.zip",
      },
      {
        type: "link",
        text: "Project64k",
        url: "https://kr.2manygames.fr/emulators/Project64k%200.13%20(01%20Aug%202003).zip",
      },
    ],
  },
  {
    category: "Sega",
    id: "sega-menu",
    items: [
      { type: "header", text: "Mega Drive" },
      {
        type: "link",
        text: "Gens",
        url: "https://kr.2manygames.fr/emulators/Gens%202.10.zip",
      },
      { type: "header", text: "Dreamcast" },
      {
        type: "link",
        text: "DEmul",
        url: "https://www.emu-france.com/?wpfb_dl=7038",
      },
    ],
  },
  {
    category: "Sony",
    id: "sony-menu",
    items: [
      { type: "header", text: "PlayStation" },
      {
        type: "link",
        text: "ePSXe",
        url: "https://kr.2manygames.fr/emulators/ePSXe%201.6.0.zip",
      },
    ],
  },
];

const retroArchData = [
  { text: "Linux (x86_64)", url: "https://kr.2manygames.fr/retroarch-k-linux" },
  {
    text: "Windows (32-bit)",
    url: "https://kr.2manygames.fr/retroarch-k-windows-x86",
  },
  {
    text: "Windows (64-bit)",
    url: "https://kr.2manygames.fr/retroarch-k-windows",
  },
];

const createMenuLink = (text, url, extraClasses = "") => {
  const itemDiv = document.createElement("div");
  itemDiv.className = `md3-popup-item ${extraClasses}`;
  const link = document.createElement("a");
  link.className = "md3-popup-link";
  link.href = url;
  link.textContent = text;
  link.setAttribute("role", "menuitem");
  itemDiv.appendChild(link);
  return itemDiv;
};

const renderMultiMenu = (containerId, data) => {
  const container = document.getElementById(containerId);
  if (!container) return;

  const fragment = document.createDocumentFragment();

  data.forEach(({ category, id, items }) => {
    const categoryDiv = document.createElement("div");
    categoryDiv.className = "md3-popup-item md3-popup-category";

    const button = document.createElement("button");
    button.type = "button";
    button.className = "md3-popup-link md3-popup-with-arrow";
    button.setAttribute("aria-expanded", "false");
    button.setAttribute("aria-haspopup", "true");
    button.setAttribute("aria-controls", id);
    button.textContent = category;

    const submenuDiv = document.createElement("div");
    submenuDiv.id = id;
    submenuDiv.className = "md3-small-popup md3-small-popup--level2";
    submenuDiv.setAttribute("role", "menu");
    submenuDiv.setAttribute("aria-label", `${category} emulators`);

    for (const { type, text, url } of items) {
      if (type === "header") {
        const headerDiv = document.createElement("div");
        headerDiv.className = "md3-popup-header";
        headerDiv.textContent = text;
        const dividerDiv = document.createElement("div");
        dividerDiv.className = "md3-popup-divider";
        submenuDiv.append(headerDiv, dividerDiv);
      } else if (type === "link") {
        submenuDiv.appendChild(createMenuLink(text, url));
      }
    }

    categoryDiv.append(button, submenuDiv);
    fragment.appendChild(categoryDiv);
  });

  container.appendChild(fragment);
};

const renderSingleMenu = (containerId, items) => {
  const container = document.getElementById(containerId);
  if (!container) return;

  const fragment = document.createDocumentFragment();
  for (const { url, text } of items) {
    fragment.appendChild(createMenuLink(text, url));
  }
  container.appendChild(fragment);
};

const downloadsData = {
  emulators: [
    {
      title: "Archive",
      subtitle: "Various",
      type: "menu",
      menuId: "old-emulators-popup",
      sourceUrl: "https://kr.2manygames.fr/src/",
    },
    {
      title: "FCEUXK",
      subtitle: "Famicom",
      type: "single",
      downloadUrl: "https://github.com/horsepijjd/fceuxk/releases",
      sourceUrl: "https://github.com/horsepijjd/fceuxk",
    },
    {
      title: "RMG-K",
      subtitle: "Nintendo 64",
      type: "single",
      downloadUrl: "https://github.com/Jay-Day/RMG-K/releases",
      sourceUrl: "https://github.com/Jay-Day/RMG-K",
    },
    {
      title: "Snes9x++",
      subtitle: "Super Famicom",
      type: "single",
      downloadUrl: "https://github.com/horsepijjd/snes9xpp/releases",
      sourceUrl: "https://github.com/horsepijjd/snes9xpp",
    },
    {
      title: "VirtuaNES-K",
      subtitle: "Famicom",
      type: "single",
      downloadUrl: "https://github.com/horsepijjd/virtuanes-k/releases",
      sourceUrl: "https://github.com/horsepijjd/virtuanes-k",
    },
    {
      title: "RetroArch-K",
      subtitle: "Multisystem",
      type: "menu",
      menuId: "retroarch-k-popup",
      sourceUrl: "https://kr.2manygames.fr/retroarch-k-src",
      containerId: "frontends-downloads-container",
    },
  ],
  clients: [
    {
      title: "Open Kaillera",
      subtitle: "C++",
      type: "single",
      downloadUrl: "https://kr.2manygames.fr/open-kaillera",
      sourceUrl: "https://kr.2manygames.fr/open-kaillera-src",
    },
    {
      title: "Supraclient",
      subtitle: "C++",
      type: "single",
      downloadUrl: "https://github.com/God-Weapon/SupraclientC/releases",
      sourceUrl: "https://github.com/God-Weapon/SupraclientC",
    },
  ],
  servers: [
    {
      title: "Direlera-rs",
      subtitle: "Rust",
      type: "single",
      downloadUrl: "https://github.com/caromdreamer/direlera-rs/releases",
      sourceUrl: "https://github.com/caromdreamer/direlera-rs",
    },
    {
      title: "EmuLinker-K",
      subtitle: "Kotlin",
      type: "single",
      downloadUrl: "https://github.com/hopskipnfall/EmuLinker-K/releases",
      sourceUrl: "https://github.com/hopskipnfall/EmuLinker-K",
    },
    {
      title: "EmuLinkerSF",
      subtitle: "Java",
      type: "single",
      downloadUrl: "https://github.com/God-Weapon/EmuLinkerSF/releases",
      sourceUrl: "https://github.com/God-Weapon/EmuLinkerSF",
    },
  ],
};

const buildDownloadRow = (item) => {
  const row = document.createElement("div");
  row.className = "download-row";

  const meta = document.createElement("div");
  meta.className = "download-meta";

  const title = document.createElement("span");
  title.className = "download-title";
  title.textContent = item.title;

  const subtitle = document.createElement("span");
  subtitle.className = "download-subtitle";
  subtitle.textContent = item.subtitle;

  meta.append(title, subtitle);
  row.appendChild(meta);

  const buttons = document.createElement("div");
  buttons.className = "download-buttons";

  if (item.type === "menu") {
    const popupWrapper = document.createElement("div");
    popupWrapper.className = "md3-chip-popup";
    popupWrapper.id =
      item.menuId === "old-emulators-popup"
        ? "old-emulators-button"
        : "retroarch-k-button";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "download-btn";
    btn.setAttribute("aria-haspopup", "true");
    btn.setAttribute("aria-expanded", "false");
    btn.setAttribute("aria-controls", item.menuId);
    btn.setAttribute("aria-label", `Download ${item.title}`);
    btn.textContent = "Download";

    const popup = document.createElement("div");
    popup.className = "md3-small-popup";
    popup.id = item.menuId;
    popup.setAttribute("role", "menu");
    popup.setAttribute("aria-label", item.title);

    popupWrapper.append(btn, popup);
    buttons.appendChild(popupWrapper);
  } else {
    const dlnLink = document.createElement("a");
    dlnLink.className = "download-btn";
    dlnLink.href = item.downloadUrl;
    setExternalLink(dlnLink, item.downloadUrl);
    dlnLink.setAttribute("aria-label", `Download ${item.title}`);
    dlnLink.textContent = "Download";
    buttons.appendChild(dlnLink);
  }

  if (item.sourceUrl) {
    const srcLink = document.createElement("a");
    srcLink.className = "src-btn";
    srcLink.href = item.sourceUrl;
    setExternalLink(srcLink, item.sourceUrl);
    srcLink.setAttribute("aria-label", `${item.title} source code`);
    srcLink.textContent = "src";
    buttons.appendChild(srcLink);
  }

  row.appendChild(buttons);
  return row;
};

const renderDownloads = () => {
  const fragmentsByContainer = new Map();

  for (const [category, items] of Object.entries(downloadsData)) {
    for (const item of items) {
      const containerId = item.containerId || `${category}-downloads-container`;
      if (!fragmentsByContainer.has(containerId)) {
        fragmentsByContainer.set(
          containerId,
          document.createDocumentFragment(),
        );
      }
      fragmentsByContainer.get(containerId).appendChild(buildDownloadRow(item));
    }
  }

  for (const [containerId, fragment] of fragmentsByContainer) {
    const container = document.getElementById(containerId);
    if (container) container.appendChild(fragment);
  }
};

renderDownloads();
renderSingleMenu("retroarch-k-popup", retroArchData);
renderMultiMenu("old-emulators-popup", oldEmulatorsData);
initializeSubMenus();

const initIntersectionObserver = () => {
  if (!("IntersectionObserver" in window)) return;

  const observer = new IntersectionObserver(
    (entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("visible");
          observer.unobserve(entry.target);
        }
      }
    },
    { threshold: 0.1, rootMargin: "50px" },
  );

  for (const card of document.querySelectorAll(".glass-card")) {
    observer.observe(card);
  }
};

const debounce = (func, wait) => {
  let timeout;
  return (...args) => {
    clearTimeout(timeout);
    timeout = setTimeout(() => func(...args), wait);
  };
};

const handleResize = () => {
  const activeChip = document.querySelector(".md3-chip-popup.md3-chip--active");
  if (activeChip)
    checkPopupPosition(
      activeChip,
      activeChip.querySelector(".md3-small-popup"),
    );
};

let activeTab = "servers";
let searchQuery = "";

const tablesState = {
  servers: {
    data: [],
    filteredData: [],
    sortColumn: "numUsers",
    sortDir: "desc",
    tbodyId: "server-table-body",
    tabId: "servers-tab",
    url: "https://kaillerareborn.2manygames.fr/server_list.json",
    lastFetchTime: 0,
    isFetching: false,
    columns: [
      { key: "serverName", type: "link", linkKey: "website" },
      { key: "location" },
      { key: "numUsers", defaultValue: 0 },
      { key: "numGames", defaultValue: 0 },
      { key: "version" },
      { key: "ipAddress", type: "copy" },
    ],
  },
  games: {
    data: [],
    filteredData: [],
    sortColumn: "gameName",
    sortDir: "asc",
    tbodyId: "game-table-body",
    tabId: "games-tab",
    url: "https://kaillerareborn.2manygames.fr/game_list.json",
    lastFetchTime: 0,
    isFetching: false,
    columns: [
      { key: "gameName" },
      { key: "emulatorName" },
      { key: "userName" },
      { key: "playerCount", defaultValue: 0 },
      { key: "serverName" },
      { key: "location" },
      { key: "ipAddress", type: "copy" },
    ],
  },
  p2p: {
    data: [],
    filteredData: [],
    sortColumn: "gameName",
    sortDir: "asc",
    tbodyId: "p2p-table-body",
    tabId: "p2p-tab",
    url: "https://kaillerareborn.2manygames.fr/p2p_list.json",
    lastFetchTime: 0,
    isFetching: false,
    columns: [
      { key: "gameName" },
      { key: "emulatorName" },
      { key: "userName" },
    ],
  },
};

const REFRESH_COOLDOWN = 5000;

const fetchData = async (type) => {
  const state = tablesState[type];
  if (state.isFetching) return;
  state.isFetching = true;

  const refreshButton = document.getElementById("refresh-active-list");

  const now = Date.now();
  const timeSinceLast = now - state.lastFetchTime;
  const waitMs = Math.max(0, REFRESH_COOLDOWN - timeSinceLast);

  if (refreshButton && activeTab === type) {
    refreshButton.classList.add("rotating");
  }

  if (waitMs > 0) {
    await new Promise((resolve) => setTimeout(resolve, waitMs));
  }

  state.lastFetchTime = Date.now();

  try {
    const response = await fetch(state.url);
    if (!response.ok) throw new Error(`HTTP error! status: ${response.status}`);
    const result = await response.json();
    let data = Array.isArray(result.data)
      ? result.data
      : Array.isArray(result)
        ? result
        : [];

    if (type === "p2p") {
      data = data.map((item) => {
        if (typeof item === "string") {
          const parts = item.split("|");
          return {
            gameName: parts[0] || "",
            emulatorName: parts[1] || "",
            userName: parts[2] || "",
          };
        }
        return item;
      });
    }

    state.data = data;
    filterData(type);
    if (type === activeTab) renderTable(type);
  } catch (error) {
    console.error(`Failed to fetch ${type} list:`, error);
    state.data = [];
    state.filteredData = [];
    const tbody = document.getElementById(state.tbodyId);
    if (tbody) {
      tbody.innerHTML = "";
      renderMessageRow(
        tbody,
        state.columns.length,
        "error",
        `Failed to load ${type} list`,
        "Please try again in a moment",
      );
    }
    if (type === activeTab) {
      updateCounterText(type);
    }
  } finally {
    if (refreshButton && activeTab === type) {
      refreshButton.classList.remove("rotating");
    }
    state.isFetching = false;
  }
};

let activeCopyButton = null;

const createCell = (text, type = "text", options = {}) => {
  const td = document.createElement("td");
  if (type === "link" && options.url) {
    const a = document.createElement("a");
    a.href = options.url;
    setExternalLink(a, options.url);
    a.textContent = text;
    a.setAttribute("aria-label", text);
    td.appendChild(a);
  } else if (type === "copy") {
    const wrapper = document.createElement("div");
    wrapper.className = "ip-wrapper";
    const button = document.createElement("button");
    button.type = "button";
    button.className = "copy-btn-mini";
    button.textContent = "Copy IP";
    button.setAttribute("aria-label", `Copy IP address ${text}`);
    button.dataset.ip = text;
    button.addEventListener("click", () => copyToClipboard(text, button));
    wrapper.appendChild(button);
    td.appendChild(wrapper);
  } else {
    if (options.key === "location") {
      td.textContent = text;
    } else if (
      options.key === "numUsers" ||
      options.key === "numGames" ||
      options.key === "playerCount"
    ) {
      const span = document.createElement("span");
      span.className = "user-count-badge";
      span.textContent = text;

      const dot = document.createElement("span");
      dot.className = "status-dot";
      dot.setAttribute("aria-hidden", "true");
      const count = parseInt(text) || 0;
      if (count > 0) {
        dot.classList.add("status-active");
      }
      span.prepend(dot);
      td.appendChild(span);
    } else {
      td.textContent = text;
    }
    td.setAttribute("tabindex", "0");
  }
  return td;
};

const filterData = (type) => {
  const state = tablesState[type];
  if (!searchQuery) {
    state.filteredData = state.data;
    return;
  }
  const query = searchQuery.toLowerCase();
  state.filteredData = state.data.filter((item) =>
    state.columns.some((col) => {
      const val = item[col.key];
      return val != null && String(val).toLowerCase().includes(query);
    }),
  );
};

const renderMessageRow = (tbody, colCount, kind, title, subtext = "") => {
  const ICONS = {
    "no-data": "\u2601",
    "no-search": "\uD83D\uDD0D",
    error: "\u26A0",
  };
  const tr = document.createElement("tr");
  const td = document.createElement("td");
  td.colSpan = colCount;
  const accent = kind === "error" ? " empty-state--error" : "";
  td.innerHTML =
    `<div class="empty-state${accent}">` +
    `<span class="empty-state-icon" aria-hidden="true">${ICONS[kind] || ""}</span>` +
    `<span class="empty-state-text">${title}</span>` +
    (subtext ? `<span class="empty-state-subtext">${subtext}</span>` : "") +
    "</div>";
  tr.appendChild(td);
  tbody.appendChild(tr);
};

const renderTable = (type) => {
  const state = tablesState[type];
  const tbody = document.getElementById(state.tbodyId);
  tbody.innerHTML = "";
  activeCopyButton = null;

  if (state.data.length === 0) {
    renderMessageRow(
      tbody,
      state.columns.length,
      "no-data",
      "No data available",
    );
    if (type === activeTab) updateCounterText(type);
    return;
  }

  if (state.filteredData.length === 0) {
    renderMessageRow(
      tbody,
      state.columns.length,
      "no-search",
      "No results found",
      "Try a different search term",
    );
    if (type === activeTab) updateCounterText(type);
    return;
  }

  const sortedData = state.filteredData.toSorted((a, b) => {
    let valA = a[state.sortColumn] ?? "";
    let valB = b[state.sortColumn] ?? "";

    if (!isNaN(valA) && !isNaN(valB) && valA !== "" && valB !== "") {
      valA = Number(valA);
      valB = Number(valB);
    } else {
      valA = String(valA).toLowerCase();
      valB = String(valB).toLowerCase();
    }

    if (valA < valB) return state.sortDir === "asc" ? -1 : 1;
    if (valA > valB) return state.sortDir === "asc" ? 1 : -1;
    return 0;
  });

  const fragment = document.createDocumentFragment();

  for (const item of sortedData) {
    const row = document.createElement("tr");
    state.columns.forEach((col) => {
      const value = item[col.key] ?? col.defaultValue ?? "N/A";
      const options = { key: col.key };
      if (col.type === "link") {
        options.url = item[col.linkKey];
      }
      row.appendChild(createCell(value, col.type || "text", options));
    });
    fragment.appendChild(row);
  }

  tbody.appendChild(fragment);

  if (type === activeTab) {
    updateCounterText(type);
    const scrollPair = document
      .getElementById(state.tabId)
      ?.closest(".glass-scroll-pair");
    if (scrollPair) {
      setupScrollSync(scrollPair);
    }
  }
};

const copyToClipboard = (text, button) => {
  if (activeCopyButton && activeCopyButton !== button) {
    activeCopyButton.textContent = "Copy IP";
    activeCopyButton.classList.remove("copied");
    const ip = activeCopyButton.dataset.ip;
    if (ip) activeCopyButton.setAttribute("aria-label", `Copy IP address ${ip}`);
  }

  navigator.clipboard
    .writeText(text || "")
    .then(() => {
      button.textContent = "Copied!";
      button.classList.add("copied");
      button.setAttribute("aria-label", "Copied!");
      activeCopyButton = button;

      setTimeout(() => {
        if (activeCopyButton === button) {
          button.textContent = "Copy IP";
          button.classList.remove("copied");
          button.setAttribute("aria-label", `Copy IP address ${text}`);
          activeCopyButton = null;
        }
      }, 2000);
    })
    .catch((err) => console.error("Copy failed", err));
};

const handleSort = (type, column, headerElement) => {
  const state = tablesState[type];
  if (state.sortColumn === column) {
    state.sortDir = state.sortDir === "asc" ? "desc" : "asc";
  } else {
    state.sortColumn = column;
    state.sortDir = "asc";
  }

  const table = headerElement.closest("table");
  for (const th of table.querySelectorAll("th.sortable")) {
    applySortState(th, state.sortColumn, state.sortDir);
  }

  filterData(type);
  renderTable(type);
};

const updateTabIndicator = (tabsContainer) => {
  const indicator = tabsContainer.querySelector(".sidebar-tab-indicator");
  const activeTab = tabsContainer.querySelector(".sidebar-tab--active");
  if (!indicator || !activeTab) return;

  const tabRect = activeTab.getBoundingClientRect();
  const containerRect = tabsContainer.getBoundingClientRect();
  const borderLeft = parseFloat(getComputedStyle(tabsContainer).borderLeftWidth) || 0;

  const inset = 2;
  const left = Math.round(tabRect.left - containerRect.left - borderLeft) - inset;
  const right = Math.round(tabRect.right - containerRect.left - borderLeft) + inset;
  const width = right - left;

  indicator.style.left = `${left}px`;
  indicator.style.transform = "none";
  indicator.style.width = `${width}px`;
};

const updateAllTabIndicators = () => {
  document.querySelectorAll(".sidebar-tabs").forEach((container) => {
    updateTabIndicator(container);
  });
};

const clearSearchUI = () => {
  const searchInput = document.getElementById("table-search");
  if (!searchInput) return;
  searchInput.value = "";
  searchQuery = "";
  searchInput.closest(".search-input-wrapper")?.classList.remove("has-value");
};

const setActivePills = (containerSelector, datasetKey, activeValue) => {
  document
    .querySelectorAll(`${containerSelector} .sidebar-tab`)
    .forEach((tabBtn) => {
      const isActive = tabBtn.dataset[datasetKey] === activeValue;
      tabBtn.classList.toggle("sidebar-tab--active", isActive);
      tabBtn.setAttribute("aria-selected", String(isActive));
      tabBtn.setAttribute("tabindex", isActive ? "0" : "-1");
    });
};

const switchTab = (tab) => {
  activeTab = tab;

  clearSearchUI();
  setActivePills(".tab-switcher", "tab", tab);

  Object.keys(tablesState).forEach((type) => {
    const tabElement = document.getElementById(tablesState[type].tabId);
    tabElement?.classList.toggle("list-tab--hidden", type !== tab);
    tabElement?.toggleAttribute("hidden", type !== tab);
  });

  const state = tablesState[tab];
  if (state.data && state.data.length > 0) {
    renderTable(tab);
    updateCounterText(tab);
  } else {
    const counter = document.getElementById("list-counter");
    if (counter) counter.textContent = "Loading…";
  }

  fetchData(tab);

  const tabSwitcher = document.querySelector(".tab-switcher");
  if (tabSwitcher) updateTabIndicator(tabSwitcher);
};

const updateCounterText = (type) => {
  const counter = document.getElementById("list-counter");
  if (!counter) return;
  const state = tablesState[type];
  const total = state.data.length;
  const filtered = state.filteredData?.length ?? total;
  let label;
  if (type === "servers") {
    label = total === 1 ? "server" : "servers";
  } else {
    label = total === 1 ? "game" : "games";
  }
  if (searchQuery && filtered !== total) {
    counter.textContent = `${filtered} of ${total} ${label}`;
  } else {
    counter.textContent = `${total} ${label}`;
  }
};

const handleArrowKeyNavigation = (e, tabs, onSelect) => {
  const index = tabs.indexOf(e.currentTarget);
  let newIndex;
  if (e.key === "ArrowRight" || e.key === "ArrowDown") {
    newIndex = (index + 1) % tabs.length;
  } else if (e.key === "ArrowLeft" || e.key === "ArrowUp") {
    newIndex = (index - 1 + tabs.length) % tabs.length;
  } else if (e.key === "Home") {
    newIndex = 0;
  } else if (e.key === "End") {
    newIndex = tabs.length - 1;
  }
  if (newIndex !== undefined) {
    e.preventDefault();
    tabs[newIndex].focus();
    onSelect(tabs[newIndex]);
  }
};

const SIDEBAR_TABS_SELECTOR = ".sidebar-tabs:not(.tab-switcher)";

const initializeSidebarTabs = () => {
  const sidebarTabsContainer = document.querySelector(SIDEBAR_TABS_SELECTOR);
  const sidebarTabs = document.querySelectorAll(
    `${SIDEBAR_TABS_SELECTOR} .sidebar-tab`,
  );
  sidebarTabs.forEach((tabBtn) => {
    tabBtn.setAttribute("tabindex", tabBtn.classList.contains("sidebar-tab--active") ? "0" : "-1");
  });
  const sidebarPanels = document.querySelectorAll(".sidebar-tab-panel");

  sidebarTabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const targetTab = tab.dataset.sidebarTab;

      setActivePills(SIDEBAR_TABS_SELECTOR, "sidebarTab", targetTab);

      sidebarPanels.forEach((panel) => {
        const isTarget = panel.id === `${targetTab}-panel`;
        panel.classList.toggle("sidebar-tab-panel--hidden", !isTarget);
        panel.toggleAttribute("hidden", !isTarget);
      });

      if (sidebarTabsContainer) updateTabIndicator(sidebarTabsContainer);
    });

    tab.addEventListener("keydown", (e) => {
      handleArrowKeyNavigation(e, [...sidebarTabs], (nextTab) =>
        nextTab.click(),
      );
    });
  });

  if (sidebarTabsContainer) updateTabIndicator(sidebarTabsContainer);
};

const resetSearch = (searchInput, options = {}) => {
  clearSearchUI();
  renderAllTables();
  if (options.focus) searchInput.focus();
  if (options.blur) searchInput.blur();
};

const initializeTables = () => {
  const tabButtons = document.querySelectorAll(".tab-switcher .sidebar-tab");
  tabButtons.forEach((tabBtn) => {
    tabBtn.setAttribute("tabindex", tabBtn.classList.contains("sidebar-tab--active") ? "0" : "-1");
  });
  tabButtons.forEach((tabBtn) => {
    tabBtn.addEventListener("click", () => switchTab(tabBtn.dataset.tab));
    tabBtn.addEventListener("keydown", (e) => {
      handleArrowKeyNavigation(e, [...tabButtons], (nextTab) =>
        switchTab(nextTab.dataset.tab),
      );
    });
  });
  document
    .getElementById("refresh-active-list")
    ?.addEventListener("click", () => fetchData(activeTab));

  const searchInput = document.getElementById("table-search");
  const searchClearBtn = document.getElementById("search-clear-btn");
  if (searchInput) {
    const updateSearchHasValue = () => {
      const hasValue = searchInput.value.length > 0;
      searchInput
        .closest(".search-input-wrapper")
        ?.classList.toggle("has-value", hasValue);
      if (searchClearBtn) searchClearBtn.tabIndex = hasValue ? 0 : -1;
    };

    searchInput.addEventListener(
      "input",
      debounce(() => {
        searchQuery = searchInput.value.trim();
        updateSearchHasValue();
        renderAllTables();
      }, 100),
    );

    searchClearBtn?.addEventListener("click", () => {
      resetSearch(searchInput, { focus: true });
    });

    searchInput.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        resetSearch(searchInput, { blur: true });
      }
    });
  }

  Object.keys(tablesState).forEach((type) => {
    const state = tablesState[type];
    const table = document.getElementById(state.tbodyId).closest("table");
    table.querySelectorAll("th.sortable").forEach((th) => {
      th.setAttribute("role", "button");
      th.setAttribute("tabindex", "0");
      th.addEventListener("click", () => handleSort(type, th.dataset.sort, th));
      th.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          handleSort(type, th.dataset.sort, th);
        }
      });
      if (th.dataset.sort === state.sortColumn) {
        applySortState(th, state.sortColumn, state.sortDir);
      }
    });

    filterData(type);
    if (type === activeTab) {
      fetchData(type);
    }
  });
};

window.addEventListener("beforeunload", () => {
  for (const controller of abortControllers.values()) {
    controller.abort();
  }
  abortControllers.clear();
  contentCache.clear();
});

initIntersectionObserver();
initializeTables();
initializeSidebarTabs();
updateAllTabIndicators();

const onWindowResize = debounce(() => {
  handleResize();
  updateAllTabIndicators();
}, 150);
window.addEventListener("resize", onWindowResize);
