const header = document.querySelector("header");
const prefersReducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");

const externalArrow = header.querySelector(".external-icon");
function markExternalLinks(root) {
  if (!externalArrow) return;
  for (const link of root.querySelectorAll("a[href]")) {
    if (!["http:", "https:"].includes(link.protocol) || link.origin === location.origin || link.querySelector(".external-icon")) continue;
    const icon = externalArrow.cloneNode(true);
    icon.setAttribute("style", "width: .75em; height: .75em; vertical-align: -.05em");
    link.append(" ", icon);
  }
}
markExternalLinks(document);

const mobileOutline = document.querySelector(".article-outline-mobile");
if (mobileOutline) {
  const mobile = mobileOutline;
  const articleLayout = mobile.closest(".article-layout");
  const body = articleLayout.querySelector(".content-body");
  const desktop = articleLayout.querySelector(".article-outline-desktop");
  const toggle = mobile.querySelector(".article-outline-toggle");
  const close = mobile.querySelector(".article-outline-close");
  const menu = mobile.querySelector(".article-outline-sections");
  const mobileTitle = toggle.querySelector("span");
  const wide = window.matchMedia("(min-width: 60rem)");
  const mobileLinks = [...menu.querySelectorAll("a")];
  const sections = [...desktop.querySelectorAll("a")].map((link, index) => ({
    target: document.getElementById(link.hash.slice(1)),
    links: [link, mobileLinks[index]]
  }));
  let current;
  let frame;

  function revealLink(container, link) {
    const bounds = container.getBoundingClientRect();
    const item = link.getBoundingClientRect();
    if (!bounds.height) return;
    if (item.top < bounds.top) container.scrollTop -= bounds.top - item.top;
    else if (item.bottom > bounds.bottom) container.scrollTop += item.bottom - bounds.bottom;
  }

  function showMenu(expanded, restoreFocus = false) {
    if (expanded === !menu.hidden) return;
    toggle.hidden = expanded;
    toggle.setAttribute("aria-expanded", String(expanded));
    close.hidden = menu.hidden = !expanded;
    if (expanded) {
      revealLink(menu, current.links[1]);
      close.focus({ preventScroll: true });
    } else if (restoreFocus) {
      toggle.focus({ preventScroll: true });
    }
  }

  function updateOutline() {
    frame = undefined;
    const headerHeight = header.offsetHeight;
    articleLayout.style.setProperty("--article-header-height", `${headerHeight}px`);
    const bounds = body.getBoundingClientRect();
    mobile.inert = wide.matches || bounds.top > headerHeight || bounds.bottom <= headerHeight;
    desktop.hidden = bounds.bottom <= headerHeight;
    if (mobile.inert) showMenu(false);
    const cutoff = Number.parseFloat(getComputedStyle(sections[0].target).scrollMarginBlockStart) + 1;
    const active = sections.findLast(section => section.target.getBoundingClientRect().top <= cutoff) || sections[0];
    if (active === current) return;
    current?.links.forEach(link => link.removeAttribute("aria-current"));
    current = active;
    current.links.forEach(link => link.setAttribute("aria-current", "location"));
    mobileTitle.textContent = current.links[1].textContent;
    revealLink(desktop, current.links[0]);
  }

  function scheduleOutline() {
    frame ??= requestAnimationFrame(updateOutline);
  }

  toggle.addEventListener("click", () => showMenu(true));
  close.addEventListener("click", () => showMenu(false, true));
  mobile.addEventListener("click", event => {
    const link = event.target.closest("a");
    if (!link) return;
    const sameSection = link.getAttribute("aria-current") === "location";
    showMenu(false, sameSection);
    if (sameSection) event.preventDefault();
  });
  mobile.addEventListener("keydown", event => {
    if (event.key === "Escape" && !menu.hidden) {
      event.preventDefault();
      showMenu(false, true);
    }
  });
  window.addEventListener("scroll", () => {
    showMenu(false);
    scheduleOutline();
  }, { passive: true });
  window.addEventListener("resize", scheduleOutline);
  window.addEventListener("hashchange", scheduleOutline);
  const outlineObserver = new ResizeObserver(scheduleOutline);
  outlineObserver.observe(header);
  outlineObserver.observe(articleLayout.closest("article"));
  updateOutline();
}

for (const frame of document.querySelectorAll('[data-article-html]')) {
  let observer;
  const resize = () => {
    observer?.disconnect();
    const body = frame.contentDocument?.body;
    if (!body) return;
    markExternalLinks(body);
    observer = new ResizeObserver(() => {
      const height = Math.min(1600, Math.ceil(body.getBoundingClientRect().height));
      if (height > 0) frame.style.height = `${height}px`;
    });
    observer.observe(body);
  };
  frame.addEventListener('load', resize);
  resize();
}

const navigation = header.querySelector("#site-navigation");
const menus = [...navigation.querySelectorAll("details")];
const navToggle = header.querySelector(".nav-toggle");
const navBack = navigation.querySelector(".nav-back");
const desktopNavigation = window.matchMedia("(min-width: 56rem)");
const pageRegions = document.querySelectorAll(".skip-link, main, footer");
let activeMenu = null;
let hoverTimer;

function sizePanel() {
  const height = desktopNavigation.matches ? activeMenu?.querySelector("div").offsetHeight || 0 : 0;
  header.style.setProperty("--menu-height", height + "px");
}

function selectMenu(next) {
  clearTimeout(hoverTimer);
  if (activeMenu !== next && activeMenu) activeMenu.open = false;
  activeMenu = next;
  if (next) next.open = true;
  header.toggleAttribute("data-menu-open", desktopNavigation.matches && !!next);
  navigation.toggleAttribute("data-submenu", !desktopNavigation.matches && !!next);
  if (next) navigation.removeAttribute("data-returning");
  navBack.hidden = desktopNavigation.matches || !next;
  if (next) navigation.scrollTop = 0;
  sizePanel();
}

function showNavigation(open) {
  const mobile = !desktopNavigation.matches;
  const visible = mobile && open;
  header.toggleAttribute("data-drawer-open", visible);
  navToggle.setAttribute("aria-expanded", String(visible));
  navToggle.setAttribute("aria-label", visible ? "关闭导航" : "打开导航");
  navigation.inert = mobile && !visible;
  for (const region of pageRegions) region.inert = visible;
  if (visible) {
    navigation.setAttribute("role", "dialog");
    navigation.setAttribute("aria-modal", "true");
    navigation.scrollTop = 0;
  } else {
    navigation.removeAttribute("role");
    navigation.removeAttribute("aria-modal");
    navigation.removeAttribute("data-returning");
    selectMenu(null);
  }
}

navToggle.addEventListener("click", event => {
  const open = !header.hasAttribute("data-drawer-open");
  showNavigation(open);
  if (open && event.detail === 0) {
    requestAnimationFrame(() => {
      if (header.hasAttribute("data-drawer-open")) menus[0]?.querySelector("summary").focus({ preventScroll: true });
    });
  }
});
navBack.addEventListener("click", () => {
  const trigger = activeMenu?.querySelector("summary");
  selectMenu(null);
  navigation.setAttribute("data-returning", "");
  navigation.scrollTop = 0;
  trigger?.focus({ preventScroll: true });
});
desktopNavigation.addEventListener("change", () => showNavigation(false));
showNavigation(false);

for (const menu of menus) {
  const summary = menu.querySelector("summary");
  summary.addEventListener("click", event => {
    event.preventDefault();
    selectMenu(menu.open ? null : menu);
  });
  menu.parentElement.addEventListener("pointerenter", event => {
    if (!desktopNavigation.matches || event.pointerType !== "mouse") return;
    clearTimeout(hoverTimer);
    if (activeMenu) selectMenu(menu);
    else hoverTimer = setTimeout(() => selectMenu(menu), 150);
  });
  menu.parentElement.addEventListener("pointerleave", () => clearTimeout(hoverTimer));
}

header.addEventListener("pointerleave", event => {
  if (desktopNavigation.matches && event.pointerType === "mouse" && !activeMenu?.contains(document.activeElement)) {
    hoverTimer = setTimeout(() => selectMenu(null), 150);
  }
});
header.addEventListener("pointerenter", () => clearTimeout(hoverTimer));
document.addEventListener("click", event => {
  if (event.target.closest("[data-open-contact]")) return;
  if (header.hasAttribute("data-drawer-open")) {
    if (!event.target.closest("header") || event.target.closest("header a")) showNavigation(false);
  } else if (!event.target.closest("header nav") || event.target.closest("header nav a")) {
    selectMenu(null);
  }
});
document.addEventListener("focusin", event => {
  if (desktopNavigation.matches && activeMenu && !activeMenu.parentElement.contains(event.target)) selectMenu(null);
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && header.hasAttribute("data-drawer-open")) {
    event.preventDefault();
    if (activeMenu) navBack.click();
    else {
      showNavigation(false);
      navToggle.focus();
    }
    return;
  }
  if (event.key === "Escape" && activeMenu) {
    activeMenu.querySelector("summary").focus();
    selectMenu(null);
  }
});
window.addEventListener("resize", sizePanel);
window.addEventListener("pageshow", () => showNavigation(false));
header.querySelectorAll(".nav-link").forEach(link => {
  link.addEventListener("pointerenter", () => {
    if (desktopNavigation.matches) selectMenu(null);
  });
});
const pageName = (location.pathname.split("/").pop() || "index").replace(/\.html$/, "");
header.querySelectorAll("nav a").forEach(link => {
  if (link.getAttribute("href") === pageName) link.setAttribute("aria-current", "page");
});
if (/^guide-/.test(pageName)) header.querySelector('#research-menu summary').setAttribute("aria-current", "location");
if (/^product-/.test(pageName)) header.querySelector('#products-menu summary').setAttribute("aria-current", "location");
header.querySelector('nav a[aria-current="page"]')?.closest("details")?.querySelector("summary").setAttribute("aria-current", "location");
document.querySelectorAll(".footer-links a").forEach(link => {
  if (link.getAttribute("href") === pageName) link.setAttribute("aria-current", "page");
});
if (pageName === "donate") header.querySelector("#contact-menu summary").setAttribute("aria-current", "location");
function openContact() {
  const menu = header.querySelector("#contact-menu");
  if (!desktopNavigation.matches) showNavigation(true);
  selectMenu(menu);
  menu.querySelector("summary").focus();
}
document.querySelectorAll("[data-open-contact]").forEach(link => {
  link.addEventListener("click", event => {
    event.preventDefault();
    openContact();
  });
});
window.addEventListener("pageshow", () => {
  if (new URLSearchParams(location.search).has("contact")) openContact();
});
const filterGroups = [...document.querySelectorAll("fieldset[data-filter]")];
const empty = document.querySelector("#empty");
if (filterGroups.length && empty) {
  const cards = [...document.querySelectorAll("main .tile")];
  const resultStatus = document.querySelector("#catalog-status");
  const groups = filterGroups.map(group => ({
    key: group.dataset.filter,
    buttons: [...group.querySelectorAll("button")]
  }));
  const filterValue = button => button.dataset.filterValue || "";

  function renderCatalog() {
    const params = new URLSearchParams(location.search);
    const selected = groups.map(({ key, buttons }) => {
      const button = buttons.find(item => filterValue(item) === params.get(key)) || buttons[0];
      buttons.forEach(item => item.setAttribute("aria-pressed", String(item === button)));
      return [key, filterValue(button)];
    });
    let count = 0;
    cards.forEach(card => {
      card.hidden = selected.some(([key, value]) => value && card.dataset[key] !== value);
      if (!card.hidden) count++;
    });
    empty.hidden = count > 0;
    if (resultStatus) resultStatus.textContent = `共 ${count} 项产品`;
  }
  function replaceCatalogUrl(url) {
    history.replaceState({ ...history.state, catalogProduct: null }, "", url);
    renderCatalog();
  }
  for (const { key, buttons } of groups) {
    buttons.forEach(button => button.addEventListener("click", () => {
      const url = new URL(location.href);
      const value = filterValue(button);
      if (value) url.searchParams.set(key, value);
      else url.searchParams.delete(key);
      replaceCatalogUrl(url);
    }));
  }
  empty.querySelector("button")?.addEventListener("click", () => {
    const url = new URL(location.href);
    groups.forEach(({ key }) => url.searchParams.delete(key));
    replaceCatalogUrl(url);
    groups[0].buttons[0].focus();
  });
  for (const card of cards) {
    const link = card.querySelector(".tile-link");
    link?.addEventListener("click", event => {
      if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      history.replaceState({ ...history.state, catalogProduct: link.href }, "");
    });
  }
  window.addEventListener("popstate", renderCatalog);
  window.addEventListener("pageshow", event => {
    renderCatalog();
    if (!event.persisted && performance.getEntriesByType("navigation")[0]?.type !== "back_forward") return;
    const card = cards.find(item => !item.hidden && item.querySelector(".tile-link")?.href === history.state?.catalogProduct);
    card?.querySelector(".tile-link").focus({ preventScroll: true });
  });
  renderCatalog();
}

// Animate only the first time each below-the-fold element approaches the viewport.
if ("IntersectionObserver" in window) {
  const reveals = document.querySelectorAll(
    "main :is(.banner, .section-heading, .grid > .tile, .article-list > a), main > section:not(.statement) > h2"
  );
  const revealObserver = new IntersectionObserver(entries => {
    const groupCounts = new Map();
    for (const { target, isIntersecting } of entries) {
      if (!isIntersecting) continue;
      revealObserver.unobserve(target);
      if (prefersReducedMotion.matches || target.matches(":focus-within")) continue;
      if (target.matches(".tile, .article-list > a")) {
        const group = target.parentElement;
        const count = groupCounts.get(group) || 0;
        if (count) target.style.setProperty("--reveal-delay", `${Math.min(count, 2) * 50}ms`);
        groupCounts.set(group, count + 1);
      }
      target.classList.add("scroll-reveal");
    }
  }, { rootMargin: "0px 0px 16px 0px" });
  for (const element of reveals) {
    if (element.getBoundingClientRect().top >= window.innerHeight) revealObserver.observe(element);
  }
  function clearReveal(event) {
    if (event.animationName !== "reveal-in") return;
    event.target.classList.remove("scroll-reveal");
    event.target.style.removeProperty("--reveal-delay");
  }
  document.addEventListener("animationend", clearReveal);
  document.addEventListener("animationcancel", clearReveal);
}

// Shared search dialog keeps visitors on the page until they choose a result.
const searchTrigger = header.querySelector(".search");
const searchItems = [
  // BEGIN ADMIN: search
  ["usage-guides","使用指南","指南","SIM eSIM 开卡 激活 续费 兼容性 无服务"],
  ["guide-why-avoid-mainland-china-phones","为什么不能买大陆版本的手机","指南","大陆版 国行 国际版 手机 iPhone 苹果 eSIM FaceTime iCloud 云上贵州 Apple 智能 Pixel 谷歌 安卓 vivo OPPO 小米 澎湃 OS 华为 鸿蒙 EMUI 国家反诈中心 隐私 审查 国际版 iPhone、Google 安卓、大陆定制安卓与鸿蒙有什么实质差别？按机型核对 eSIM、FaceTime 和 iCloud，并追查反诈和信息管控的公开证据。 Codex by OpenAI 手机 iPhone 安卓 隐私"],
  ["guide-claude-fable-5-2-and-gpt-6-2-astra","Claude Fable 5.2 与 GPT‑6.2 Astra，复杂任务怎么选？","指南","Claude Fable 5.2 GPT-6.2 Astra Anthropic OpenAI Artificial Analysis 前沿模型 科学推理 3D 单任务成本 Fable 5.2 的综合分更高，Astra 在交互式 3D 和任务成本上更有优势。把得分、推理档位和交付时间放在一起看。 Codex by OpenAI 人工智能 模型评测 Claude GPT"],
  ["guide-claude-opus-5-5-and-gpt-6-2-sol","Claude Opus 5.5 与 GPT‑6.2 Sol，日常 AI 工作怎么选？","指南","Claude Opus 5.5 GPT-6.2 Sol Anthropic OpenAI Artificial Analysis 代码 知识工作 API 价格 Opus 5.5 在综合分与专业交付上有优势，Sol 的单任务成本更低。用真实任务判断什么值得交给更强的模型。 Codex by OpenAI 人工智能 模型评测 Claude GPT"],
  ["guide-gemini-4-neon","Google Gemini 4 Neon 发布，世界前沿 AI 实力大洗牌","指南","Google Gemini 4 Neon Artificial Analysis AI 排行 榜单 Intelligence Index GPT-6.2 Astra Claude Fable 5.2 Gemini 4 Neon 在 Artificial Analysis 最新榜单上追平 GPT-6.2 Astra 的 62 分。Claude Fable 5.2 仍以 65 分领先，但做完一道题的成本差距更大。 Codex by OpenAI 人工智能 Gemini 模型评测"],
  ["guide-0","为什么需要一个海外号码","指南","+86 海外手机号 美国号码 英国号码 国际短信 验证码 SIM eSIM giffgaff Ultra Mobile 当一个表单只认当地号码，或者一条验证码迟迟不到，一张提前准备好的第二张卡，可以让你少错过一次机会。 Codex by OpenAI 海外号码 SIM 卡 国际生活"],
  ["guide-1","收到SIM卡后如何开始","指南","收到 SIM 卡 首次开机 开卡 激活 安装 eSIM 二维码 giffgaff Ultra Mobile RedPocket T-Mobile 漫游 保号 按实体 SIM 和 eSIM 分步完成开通、安装、测试与保号，适用于 NIJIEHON 的 giffgaff、Ultra Mobile、RedPocket 和 T-Mobile 电话卡。 Jasper SIM 卡 开卡激活 使用指南"],
  ["guide-why-email-matters-more-than-a-phone-number","为什么邮箱比手机号重要","指南","电子邮件 手机号 国际邮箱 Gmail 登录 找回账户 保号 Wi-Fi Calling 两步验证 换手机、换运营商、换一个国家生活，常用邮箱都可以继续用。把它当成长期的账户入口，再让手机号负责当地联系。 Codex by OpenAI 电子邮箱 账号安全 国际生活"],
  ["guide-ai-that-reaches-out-first","能主动找你的AI，不需要你先下达指令","指南","主动 AI 个人智能体 Grokbot Grok Bot Meta Muse OpenAI Dots Dot Claude Duet Anthropic 小豆 DouOS 从定时汇报到主动跟进，了解 Grok Bot、Muse、ChatGPT 的 dot、Claude Duet 和小豆分别擅长什么。 Codex by OpenAI 人工智能 个人智能体 主动式 AI"],
  ["product-ultra-mobile-paygo-sim-1","美国 Ultra Mobile PayGo 电话卡（+1）","产品","Ultra Mobile PayGo +1 SIM eSIM 美国 紫卡 电话卡 包激活 Wi-Fi Calling 美国 +1 号码随机分配。实体 SIM 和 eSIM 均含激活及首月 USD 3 基础套餐，适合低频通话和短信。 通信 美国"],
  ["product-giffgaff-uk-sim-44","英国 giffgaff 电话卡（+44）","产品","giffgaff +44 SIM eSIM 英国 电话卡 手机卡 未激活 包激活 保号 英国 +44 号码。提供未激活实体卡、包激活实体卡与包激活 eSIM。开通后可按运营商规则充值、购买套餐或保号。 通信 英国"],
  ["product-apple-setup-guide","Apple 账号设置指南","产品","苹果 Apple ID Apple 账户 注册教学 注册协助 安全设置 了解 Apple 账号的创建和安全设置。可查看自主注册教程，也可了解注册流程答疑。 账户 多地区"],
  ["product-google-setup-guide","Google 账号设置指南","产品","谷歌 Google 账户 注册教学 注册协助 恢复邮箱 了解 Google 账号的创建、验证和恢复设置。可查看自主注册教程，也可了解注册流程答疑。 账户 多地区"],
  ["product-ai-account","AI 工具入门服务","产品","ChatGPT Claude Gemini Grok Muse AI 入门 自主注册 环境自检 订阅 留学生 提供 ChatGPT、Claude、Gemini、Grok、Muse 等工具的入门与自助配置指引。请在平台支持的地区通过官方渠道使用。 数字服务 多地区"],
  ["product-redpocket","美国 RedPocket 红包卡（+1）","产品","RedPocket Red Pocket +1 美国 红包卡 实体 SIM eSIM 年付 美国 +1 号码。实体 SIM 和 eSIM 均按含激活协助及首年套餐的规格准备。适合低频通信及按年续费。 通信 美国"],
  ["product-t-mobile","美国 T-Mobile 电话卡（+1）","产品","T-Mobile TMobile +1 美国 预付费 实体 SIM eSIM Wi-Fi Calling 美国 +1 号码。实体 SIM 和 eSIM 均按含激活协助及首月 USD 15 预付套餐的规格准备。 通信 美国"],
  // END ADMIN: search
  ["favorite-products", "商品收藏", "产品", "我的收藏 收藏商品"],
  ["favorite-articles", "收藏夹", "研究", "我的收藏 收藏文章"],
  ["terms", "服务条款", "关于", "购买 开通 售后"],
  ["privacy", "隐私政策", "关于", "邮箱 会话存储 搜索"],
  ["statement", "声明", "关于", "地区 价格 官方"],
  ["design", "设计规范", "关于", "UI 界面 品牌 字体 配色 图片 缩放 交互 无障碍"]
];
const searchDialog = document.createElement("dialog");
searchDialog.id = "site-search";
searchDialog.className = "search-dialog";
searchDialog.setAttribute("aria-label", "站内搜索");
searchDialog.innerHTML = `
  <div class="search-bar">
    <div class="search-field">
      <label for="site-search-query">搜索站内内容</label>
      <div class="search-input-wrap">
        <span class="search-symbol" aria-hidden="true"></span>
        <input id="site-search-query" type="search" placeholder="搜索商品或指南" autocomplete="off" autofocus>
      </div>
    </div>
    <button class="search-close icon-button" type="button" aria-label="关闭搜索" title="关闭搜索">
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="m6 6 12 12M18 6 6 18"/></svg>
    </button>
  </div>
  <div class="search-suggestions">
    <p>搜索产品、指南与关于文章，多个关键词用空格分隔</p>
    <div class="search-tags">
      <button type="button" data-search-term="SIM">SIM 卡</button>
      <button type="button" data-search-term="Apple">Apple 账户</button>
      <button type="button" data-search-term="eSIM">eSIM</button>
    </div>
  </div>
  <div class="search-results"></div>
  <p class="search-status" role="status" aria-live="polite"></p>`;
document.body.append(searchDialog);
const searchInput = searchDialog.querySelector("input");
const searchResults = searchDialog.querySelector(".search-results");
const searchStatus = searchDialog.querySelector(".search-status");
let searchReturnFocus;

function renderSearch() {
  const words = searchInput.value.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const matches = searchItems.filter(item => words.every(word => item.slice(1).join(" ").toLowerCase().includes(word)));
  searchDialog.querySelector(".search-suggestions").hidden = words.length > 0;
  searchResults.replaceChildren(...matches.map(([href, title, category]) => {
    const link = document.createElement("a");
    link.href = href;
    const name = document.createElement("span");
    name.textContent = title;
    const type = document.createElement("small");
    type.textContent = category;
    link.append(name, type);
    return link;
  }));
  searchStatus.textContent = matches.length ? `共 ${matches.length} 项内容` : "没有找到相关内容，试试其他关键词。";
}

function openSearch() {
  if (document.querySelector("dialog[open]")) return;
  searchReturnFocus = navigation.contains(document.activeElement) ? searchTrigger : document.activeElement;
  showNavigation(false);
  searchInput.value = "";
  renderSearch();
  searchDialog.showModal();
  document.documentElement.classList.add("search-open");
  searchTrigger.setAttribute("aria-expanded", "true");
  searchInput.focus();
}
searchTrigger.addEventListener("click", openSearch);
searchInput.addEventListener("input", renderSearch);
searchDialog.querySelector(".search-close").addEventListener("click", () => searchDialog.close());
let searchBackdropDown = false;
searchDialog.addEventListener("pointerdown", event => {
  searchBackdropDown = event.target === searchDialog;
});
searchDialog.addEventListener("click", event => {
  if (event.target === searchDialog && searchBackdropDown) searchDialog.close();
  const chip = event.target.closest("[data-search-term]");
  if (chip) {
    searchInput.value = chip.dataset.searchTerm;
    renderSearch();
    searchInput.focus();
  }
});
searchDialog.addEventListener("close", () => {
  document.documentElement.classList.remove("search-open");
  searchTrigger.setAttribute("aria-expanded", "false");
  searchReturnFocus?.focus({ preventScroll: true });
});
searchDialog.addEventListener("keydown", event => {
  if (event.isComposing) return;
  if (event.key === "Escape") {
    event.preventDefault();
    searchDialog.close();
    return;
  }
  const links = [...searchResults.querySelectorAll("a")];
  if ((event.key === "ArrowDown" || event.key === "ArrowUp") && links.length) {
    event.preventDefault();
    const current = links.indexOf(document.activeElement);
    const next = current < 0 ? (event.key === "ArrowDown" ? 0 : links.length - 1)
      : (current + (event.key === "ArrowDown" ? 1 : -1) + links.length) % links.length;
    links[next].focus();
  } else if (event.key === "Enter" && event.target === searchInput && links.length) {
    event.preventDefault();
    links[0].click();
  }
});
document.addEventListener("keydown", event => {
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
    event.preventDefault();
    if (searchDialog.open) searchDialog.close();
    else openSearch();
  }
});
const loginDialog = document.querySelector("#login-dialog");
if (loginDialog) {
  const loginForm = loginDialog.querySelector("form");
  const closeLogin = loginDialog.querySelector("[data-close-login]");
  let loginReturnFocus;
  let loginBackdropDown = false;
  function openLogin(trigger) {
    if (loginForm.hidden || document.querySelector("dialog[open]")) return;
    loginReturnFocus = trigger && navigation.contains(trigger) ? navToggle : trigger;
    showNavigation(false);
    loginDialog.showModal();
    const input = loginForm.querySelector("input:enabled:not([hidden]):not([readonly])");
    (input?.getClientRects().length ? input : closeLogin).focus();
  }
  document.addEventListener("click", event => {
    const trigger = event.target.closest('a[href="./#login"]');
    if (!trigger || event.defaultPrevented || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    openLogin(trigger);
  });
  const openLoginFromHash = () => { if (location.hash === "#login") openLogin(); };
  window.addEventListener("hashchange", openLoginFromHash);
  closeLogin.addEventListener("click", () => loginDialog.close());
  loginDialog.addEventListener("pointerdown", event => { loginBackdropDown = event.target === loginDialog; });
  loginDialog.addEventListener("click", event => {
    if (event.target === loginDialog && loginBackdropDown) loginDialog.close();
  });
  loginDialog.addEventListener("close", () => {
    if (location.hash === "#login") history.replaceState(history.state, "", location.pathname + location.search);
    if (loginForm.hidden) return;
    if (loginReturnFocus?.getClientRects().length) loginReturnFocus.focus({ preventScroll: true });
    else (header.querySelector(".login").getClientRects().length ? header.querySelector(".login") : navToggle).focus({ preventScroll: true });
  });
  openLoginFromHash();
}
if (new URLSearchParams(location.search).has("search")) openSearch();


const languageMenu = document.querySelector(".footer-language");
const footerBottom = languageMenu?.closest(".footer-bottom");
languageMenu?.querySelector("button").addEventListener("click", () => {
  document.documentElement.lang = "zh-CN";
  languageMenu.open = false;
  languageMenu.querySelector("summary").focus();
});
document.addEventListener("click", event => {
  if (languageMenu && !languageMenu.contains(event.target)) languageMenu.open = false;
});
languageMenu?.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    event.preventDefault();
    languageMenu.open = false;
    languageMenu.querySelector("summary").focus();
  }
});
languageMenu?.addEventListener("focusout", event => {
  if (!languageMenu.contains(event.relatedTarget)) languageMenu.open = false;
});

const backToTop = document.createElement("button");
backToTop.type = "button";
backToTop.className = "back-to-top icon-button";
backToTop.setAttribute("aria-label", "回到顶部");
backToTop.title = "回到顶部";
backToTop.hidden = true;
backToTop.innerHTML = '<svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 20V4m-6 6 6-6 6 6"/></svg>';
document.body.append(backToTop);

function updateBackToTop() {
  const nearTop = window.scrollY <= Math.min(480, window.innerHeight * 0.6);
  if (backToTop.hidden !== nearTop) backToTop.hidden = nearTop;
  if (!nearTop && footerBottom) {
    const clearance = Math.max(0, Math.ceil(window.innerHeight - footerBottom.getBoundingClientRect().top));
    backToTop.style.setProperty("--footer-clearance", clearance + "px");
  }
}

window.addEventListener("scroll", updateBackToTop, { passive: true });
window.addEventListener("resize", updateBackToTop);
window.addEventListener("pageshow", updateBackToTop);
backToTop.addEventListener("click", () => {
  header.querySelector(".brand").focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: prefersReducedMotion.matches ? "instant" : "smooth" });
});
updateBackToTop();
