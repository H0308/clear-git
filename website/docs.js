// ClearGit 文档中心交互：主题三态切换、目录滚动高亮、子章节展开、搜索过滤与快捷键跳转
(function () {
  'use strict';

  /* ---------- 1. 主题切换（跟随系统 → 浅色 → 深色） ---------- */
  const themeToggle = document.getElementById('theme-toggle');
  const themeMedia = window.matchMedia('(prefers-color-scheme: light)');
  const themeOrder = ['system', 'light', 'dark'];
  const themeNames = { system: '跟随系统', light: '浅色', dark: '深色' };

  function currentThemeMode() {
    const mode = document.documentElement.dataset.themeMode;
    return mode === 'light' || mode === 'dark' ? mode : 'system';
  }

  function applyThemeMode(mode) {
    const resolved = mode === 'system' ? (themeMedia.matches ? 'light' : 'dark') : mode;
    document.documentElement.dataset.themeMode = mode;
    document.documentElement.dataset.theme = resolved;
    if (themeToggle) {
      themeToggle.setAttribute('aria-label', `主题：${themeNames[mode]}`);
      themeToggle.title = `主题：${themeNames[mode]}（点击切换）`;
    }
    try {
      if (mode === 'system') localStorage.removeItem('cleargit-site-theme');
      else localStorage.setItem('cleargit-site-theme', mode);
    } catch (e) {}
  }

  applyThemeMode(currentThemeMode());
  themeToggle?.addEventListener('click', () => {
    applyThemeMode(themeOrder[(themeOrder.indexOf(currentThemeMode()) + 1) % themeOrder.length]);
  });
  themeMedia.addEventListener('change', () => {
    if (currentThemeMode() === 'system') applyThemeMode('system');
  });

  /* ---------- 1b. 返回顶部悬浮按钮 ---------- */
  const backToTop = document.getElementById('backToTop');
  if (backToTop) {
    const toggleBackTop = () => backToTop.classList.toggle('is-visible', window.scrollY > 400);
    window.addEventListener('scroll', toggleBackTop, { passive: true });
    toggleBackTop();
    backToTop.addEventListener('click', () => {
      const root = document.documentElement;
      const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
      const prevBehavior = root.style.scrollBehavior;
      root.style.scrollBehavior = prefersReduced ? 'auto' : 'smooth';
      window.scrollTo(0, 0);
      setTimeout(() => { root.style.scrollBehavior = prevBehavior; }, 500);
    });
  }

  /* ---------- 2. 顶部导航折叠 ---------- */
  const topNav = document.querySelector('.nav');
  const menuToggle = document.getElementById('menu-toggle');
  menuToggle?.addEventListener('click', () => {
    const open = topNav.classList.toggle('is-open');
    menuToggle.setAttribute('aria-expanded', String(open));
  });
  document.querySelectorAll('#nav-links a').forEach((link) => {
    link.addEventListener('click', () => {
      topNav.classList.remove('is-open');
      menuToggle?.setAttribute('aria-expanded', 'false');
    });
  });

  /* ---------- 3. 移动端目录抽屉 ---------- */
  const sidebar = document.getElementById('docsSidebar');
  const backdrop = document.getElementById('docsBackdrop');
  const drawerOpen = document.getElementById('docsDrawerOpen');
  const drawerClose = document.getElementById('docsDrawerClose');

  function setDrawer(open) {
    sidebar.classList.toggle('is-drawer-open', open);
    drawerOpen?.setAttribute('aria-expanded', String(open));
    backdrop.hidden = !open;
  }
  drawerOpen?.addEventListener('click', () => setDrawer(true));
  drawerClose?.addEventListener('click', () => setDrawer(false));
  backdrop?.addEventListener('click', () => setDrawer(false));
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') setDrawer(false);
  });

  /* ---------- 4. 目录链接索引与子章节自动构建 ---------- */
  const toc = document.getElementById('docsToc');
  const tocLinks = Array.from(toc.querySelectorAll('a[href^="#"]'));
  const sectionIds = new Set();
  tocLinks.forEach((link) => sectionIds.add(link.hash.slice(1)));

  // 为「设置总览与入口」下的兄弟设置小节建立归属于 settings 的子目录，或直接用现有锚点平滑高亮
  const rowById = new Map();
  tocLinks.forEach((link) => {
    const target = document.getElementById(link.hash.slice(1));
    if (!target) return;
    let container = link.closest('.docs-toc-item');
    if (!container) {
      const item = document.createElement('div');
      item.className = 'docs-toc-item';
      const row = document.createElement('div');
      row.className = 'docs-toc-row';
      link.parentNode.insertBefore(item, link);
      row.appendChild(link);
      item.appendChild(row);
      container = item;
    }
    const row = container.querySelector('.docs-toc-row') || link;
    rowById.set(link.hash.slice(1), { link, row, item: container });

    // 为非一级 section（如 settings-appearance 等 article）构建其内部 h3/h4 子链接
    if (target.classList.contains('doc-section')) {
      const subHeadings = Array.from(target.querySelectorAll(':scope > h3:not(.doc-subtitle), :scope > h4'));
      if (subHeadings.length) {
        const item = container.classList.contains('docs-toc-item') ? container : container.parentElement;
        item.classList.add('docs-toc-item');
        const chevron = document.createElement('button');
        chevron.type = 'button';
        chevron.className = 'docs-toc-chevron';
        chevron.setAttribute('aria-label', `展开或收起「${link.textContent.trim()}」子章节`);
        chevron.setAttribute('aria-expanded', 'false');
        chevron.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg>';
        row.appendChild(chevron);

        const sub = document.createElement('div');
        sub.className = 'docs-toc-sub';
        const inner = document.createElement('div');
        inner.className = 'docs-toc-sub-inner';
        sub.appendChild(inner);
        item.appendChild(sub);

        chevron.addEventListener('click', () => {
          const open = item.classList.toggle('is-open');
          chevron.setAttribute('aria-expanded', String(open));
          item.dataset.manualToggled = '1';
        });

        subHeadings.forEach((h, i) => {
          if (!h.id) h.id = `${target.id}-sub-${i + 1}`;
          const subLink = document.createElement('a');
          subLink.href = `#${h.id}`;
          subLink.textContent = h.textContent.trim();
          inner.appendChild(subLink);
          tocLinks.push(subLink);
          const subRow = subLink;
          rowById.set(h.id, { link: subLink, row: subRow, item });
        });

        if (location.hash && subHeadings.some((h) => `#${h.id}` === location.hash)) {
          item.classList.add('is-open');
          chevron.setAttribute('aria-expanded', 'true');
        }
      }
    }
  });

  // 补齐所有锚点行容器（含二级子链接）
  tocLinks.forEach((link) => {
    const id = link.hash.slice(1);
    if (rowById.has(id)) return;
    const row = link.closest('.docs-toc-row') || link;
    rowById.set(id, { link, row, item: link.closest('.docs-toc-item') });
  });

  /* ---------- 5. 标题锚点复制 ---------- */
  const headings = document.querySelectorAll('.doc-section h2, .docs-content h3, .docs-content h4, .doc-group-banner h2');
  headings.forEach((heading, idx) => {
    if (!heading.id) {
      const section = heading.closest('[id]');
      heading.id = `${section ? section.id : 'sec'}-h-${idx}`;
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'doc-anchor-btn';
    btn.title = '复制本节链接';
    btn.setAttribute('aria-label', '复制本节链接');
    btn.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/></svg>';
    heading.appendChild(btn);
    btn.addEventListener('click', async () => {
      const url = `${location.origin}${location.pathname}#${heading.id}`;
      try {
        await navigator.clipboard.writeText(url);
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = url;
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      btn.style.opacity = '1';
      btn.style.color = 'var(--accent)';
      setTimeout(() => { btn.style.opacity = ''; btn.style.color = ''; }, 1200);
    });
  });

  /* ---------- 6. 滚动监听高亮当前章节 ---------- */
  let activeHash = '';
  const mobileCurrent = document.getElementById('docsMobileCurrent');

  function updateActiveOnScroll() {
    const offset = 130;
    const targets = Array.from(sectionIds)
      .map((id) => document.getElementById(id))
      .filter(Boolean)
      .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top);

    let current = targets[0];
    for (const el of targets) {
      if (el.getBoundingClientRect().top <= offset) current = el;
    }
    if (!current) return;

    // 若在该 section 内的某个 h3/h4 下方，优先高亮二级锚点
    let subId = '';
    current.querySelectorAll('h3[id], h4[id]').forEach((h) => {
      if (h.getBoundingClientRect().top <= offset + 10) subId = h.id;
    });
    const targetHash = subId ? `#${subId}` : `#${current.id}`;
    if (targetHash === activeHash) return;
    activeHash = targetHash;

    // 清除全部链接与行高亮后按唯一目标重新计算
    toc.querySelectorAll('a.active, .docs-toc-row.active, .docs-toc-item.is-parent-active').forEach((el) => {
      el.classList.remove('active', 'is-parent-active');
    });
    const activeLink = toc.querySelector(`a[href="${CSS.escape(targetHash)}"]`) || toc.querySelector(`a[href="#${CSS.escape(current.id)}"]`);
    if (activeLink) activeLink.classList.add('active');

    // 子项激活时只展开父级并加弱提示类（不叠加底色块）
    document.querySelectorAll('.docs-toc-item').forEach((item) => {
      const hasActiveSub = Boolean(item.querySelector('.docs-toc-sub-inner a.active'));
      if (hasActiveSub) {
        item.classList.add('is-open', 'is-parent-active');
        item.querySelector('.docs-toc-chevron')?.setAttribute('aria-expanded', 'true');
      }
    });

    const mainLink = toc.querySelector(`a[href="#${CSS.escape(current.id)}"]`);
    if (mainLink) {
      if (mobileCurrent) mobileCurrent.textContent = mainLink.textContent.trim();
      // 确保左侧目录内激活项可见
      const activeEl = toc.querySelector('a.active');
      if (activeEl) {
        const box = toc.getBoundingClientRect();
        const rect = activeEl.getBoundingClientRect();
        if (rect.top < box.top + 20 || rect.bottom > box.bottom - 20) {
          activeEl.scrollIntoView({ block: 'nearest' });
        }
      }
    }
  }

  let ticking = false;
  window.addEventListener('scroll', () => {
    if (ticking) return;
    ticking = true;
    requestAnimationFrame(() => {
      updateActiveOnScroll();
      ticking = false;
    });
  }, { passive: true });
  updateActiveOnScroll();

  tocLinks.forEach((link) => {
    link.addEventListener('click', () => {
      if (window.innerWidth <= 820) setDrawer(false);
      // 原生锚点跳转后稍后同步一次
      setTimeout(updateActiveOnScroll, 80);
    });
  });

  /* ---------- 7. FAQ 展开/收起全部与代码复制 ---------- */
  const faqs = Array.from(document.querySelectorAll('.doc-faq'));
  const faqToggleAll = document.getElementById('faqToggleAll');
  faqToggleAll?.addEventListener('click', () => {
    const allOpen = faqs.every((d) => d.open);
    faqs.forEach((d) => { d.open = !allOpen; });
    faqToggleAll.textContent = allOpen ? '全部展开' : '全部收起';
  });

  document.querySelectorAll('.doc-copy-btn').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (!target) return;
      try {
        await navigator.clipboard.writeText(target.textContent);
        btn.textContent = '已复制';
        setTimeout(() => { btn.textContent = '复制'; }, 1500);
      } catch (e) {
        btn.textContent = '复制失败';
        setTimeout(() => { btn.textContent = '复制'; }, 1500);
      }
    });
  });

  /* ---------- 8. 客户端文档搜索（/ 聚焦、过滤章节与 FAQ、匹配项跳转） ---------- */
  const searchInput = document.getElementById('docsSearch');
  const searchBox = document.getElementById('docsSearchBox');
  const searchClear = document.getElementById('docsSearchClear');
  const searchMeta = document.getElementById('docsSearchMeta');
  const searchStatus = document.getElementById('docsSearchStatus');
  const searchNav = document.getElementById('docsSearchNav');
  const matchCount = document.getElementById('docsMatchCount');
  const matchPrev = document.getElementById('docsMatchPrev');
  const matchNext = document.getElementById('docsMatchNext');

  const searchableBlocks = Array.from(document.querySelectorAll(
    '.doc-section, .doc-group-banner, .docs-content h3, .docs-content h4, .doc-faq, .docs-content p, .docs-content li, .doc-table-wrap tr'
  )).filter((el) => {
    // 避免子块重复导致重复跳转：只收集最细粒度内容块与独立 section / faq
    if (el.matches('.doc-section, .doc-group-banner, .doc-faq')) return false;
    return true;
  }).concat(Array.from(document.querySelectorAll('.doc-section, .doc-faq')));

  // 用于匹配跳转的元素列表（每个可命中最小块）
  const matchTargets = Array.from(document.querySelectorAll('.doc-section h2, .docs-content h3, .docs-content h4, .doc-group-banner h2, .docs-content p, .docs-content li, .doc-faq, .doc-section tbody tr'));
  const originalHTML = new WeakMap();
  matchTargets.forEach((el) => originalHTML.set(el, el.innerHTML));

  let matchedElements = [];
  let matchIndex = -1;

  function normalize(text) {
    return (text || '').toLocaleLowerCase('zh-CN').replace(/\s+/g, ' ').trim();
  }

  function clearMarks() {
    matchTargets.forEach((el) => {
      if (el.querySelector('mark.doc-hit')) el.innerHTML = originalHTML.get(el);
    });
  }

  function highlightInElement(el, query) {
    const q = query.toLowerCase();
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node.parentElement.closest('mark, button')) return NodeFilter.FILTER_REJECT;
        return node.nodeValue.toLowerCase().includes(q) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT;
      },
    });
    const nodes = [];
    while (walker.nextNode()) nodes.push(walker.currentNode);
    nodes.forEach((node) => {
      const text = node.nodeValue;
      const lower = text.toLowerCase();
      const frag = document.createDocumentFragment();
      let pos = 0;
      let found;
      while ((found = lower.indexOf(q, pos)) !== -1) {
        frag.appendChild(document.createTextNode(text.slice(pos, found)));
        const mark = document.createElement('mark');
        mark.className = 'doc-hit';
        mark.textContent = text.slice(found, found + q.length);
        frag.appendChild(mark);
        pos = found + q.length;
      }
      frag.appendChild(document.createTextNode(text.slice(pos)));
      node.parentNode.replaceChild(frag, node);
    });
  }

  function applySearch(rawQuery) {
    const query = normalize(rawQuery).toLowerCase();
    clearMarks();
    searchBox.classList.toggle('has-value', Boolean(query));
    searchClear.hidden = !query;
    searchMeta.hidden = !query;

    // 先恢复所有被搜索隐藏的文档元素
    const contentRoot = document.querySelector('.docs-content');
    contentRoot.querySelectorAll('[hidden]').forEach((el) => { el.hidden = false; });
    matchedElements.forEach((el) => {
      el.style.outline = '';
      el.style.outlineOffset = '';
      el.style.borderRadius = '';
    });

    if (!query) {
      matchedElements = [];
      matchIndex = -1;
      toc.querySelectorAll('.docs-toc-group, .docs-toc-item, a').forEach((el) => { el.hidden = false; });
      return;
    }

    // 逐 section 判断是否有内容命中；FAQ 未命中则折叠隐藏，命中则自动展开
    const sections = Array.from(document.querySelectorAll('.doc-section'));
    let hitCount = 0;
    matchedElements = [];

    sections.forEach((sec) => {
      const isFaq = sec.classList.contains('doc-faq-section');
      let secHasHit = false;

      if (isFaq) {
        const head = sec.querySelector('.doc-faq-head');
        let faqHits = 0;
        sec.querySelectorAll('.doc-faq').forEach((d) => {
          const hit = normalize(d.textContent).toLowerCase().includes(query);
          d.hidden = !hit;
          d.open = hit;
          if (hit) faqHits++;
        });
        secHasHit = faqHits > 0;
        if (head) head.hidden = !secHasHit;
      } else {
        // 检查每个子块，保留命中块与其所属标题
        const blocks = Array.from(sec.querySelectorAll(':scope > p, :scope > ul, :scope > ol, :scope > .doc-table-wrap, :scope > .doc-callout, :scope > .doc-code-block, :scope > .doc-figure'));
        const subs = Array.from(sec.querySelectorAll(':scope > h3, :scope > h4'));

        const blockHits = blocks.map((b) => normalize(b.textContent).toLowerCase().includes(query));
        const secTitleHit = normalize(sec.querySelector('h2, .doc-subtitle')?.textContent).toLowerCase().includes(query);

        blocks.forEach((b, i) => { b.hidden = !secTitleHit && !blockHits[i]; });
        subs.forEach((h) => {
          const subScope = [h];
          let sib = h.nextElementSibling;
          while (sib && !sib.matches('h3, h4')) {
            subScope.push(sib);
            sib = sib.nextElementSibling;
          }
          const anyHit = subScope.some((el) => normalize(el.textContent).toLowerCase().includes(query));
          subScope.forEach((el) => { if (el.matches('h3, h4')) el.hidden = !anyHit && !secTitleHit; });
        });

        secHasHit = secTitleHit || blocks.some((b, i) => !b.hidden && blockHits[i]) || subs.some((h) => !h.hidden);
      }

      sec.hidden = !secHasHit;
      if (secHasHit) {
        hitCount++;
        // 收集可见文本命中元素用于跳转
        Array.from(sec.querySelectorAll('p, li, .doc-faq[open] summary, tbody tr')).forEach((el) => {
          let visible = true;
          let node = el;
          while (node && node !== sec) {
            if (node.hidden) { visible = false; break; }
            node = node.parentElement;
          }
          if (visible && normalize(el.textContent).toLowerCase().includes(query)) matchedElements.push(el);
        });
      }
    });

    // 更新目录可见性：只显示所属章节仍然可见的目录项
    toc.querySelectorAll('.docs-toc-item, .docs-toc-list > a').forEach((entry) => {
      const a = entry.matches('a') ? entry : entry.querySelector(':scope > .docs-toc-row > a, :scope > a');
      if (!a) return;
      const target = document.getElementById(a.hash.slice(1));
      const show = target ? !target.hidden : false;
      entry.hidden = !show;
    });
    toc.querySelectorAll('.docs-toc-group').forEach((group) => {
      const anyVisible = Array.from(group.querySelectorAll('.docs-toc-item, .docs-toc-list > a')).some((el) => !el.hidden);
      group.hidden = !anyVisible;
    });

    // 高亮命中文字
    matchTargets.forEach((el) => {
      let visible = true;
      let node = el;
      while (node && node !== document.body) {
        if (node.hidden) { visible = false; break; }
        node = node.parentElement;
      }
      if (visible) highlightInElement(el, query);
    });

    matchIndex = matchedElements.length ? 0 : -1;
    searchStatus.textContent = hitCount ? `${hitCount} 个章节含匹配内容` : '未找到匹配内容';
    searchNav.hidden = !matchedElements.length;
    updateMatchIndicator();
  }

  function updateMatchIndicator() {
    if (!matchedElements.length) {
      matchCount.textContent = '0/0';
      return;
    }
    matchCount.textContent = `${matchIndex + 1}/${matchedElements.length}`;
    matchedElements.forEach((el, i) => {
      el.style.outline = i === matchIndex ? '2px solid var(--accent)' : '';
      el.style.outlineOffset = i === matchIndex ? '3px' : '';
      el.style.borderRadius = i === matchIndex ? '6px' : '';
    });
    matchedElements[matchIndex].scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  function stepMatch(delta) {
    if (!matchedElements.length) return;
    matchIndex = (matchIndex + delta + matchedElements.length) % matchedElements.length;
    updateMatchIndicator();
  }

  searchInput?.addEventListener('input', () => applySearch(searchInput.value));
  searchClear?.addEventListener('click', () => {
    searchInput.value = '';
    applySearch('');
    searchInput.focus();
  });
  matchPrev?.addEventListener('click', () => stepMatch(-1));
  matchNext?.addEventListener('click', () => stepMatch(1));

  window.addEventListener('keydown', (e) => {
    const tag = document.activeElement?.tagName;
    const typing = tag === 'INPUT' || tag === 'TEXTAREA' || document.activeElement?.isContentEditable;
    if (e.key === '/' && !typing && !e.metaKey && !e.ctrlKey && !e.altKey) {
      e.preventDefault();
      if (window.innerWidth <= 820) setDrawer(true);
      searchInput?.focus();
      searchInput?.select();
    } else if (e.key === 'Escape' && document.activeElement === searchInput) {
      searchInput.value = '';
      applySearch('');
      searchInput.blur();
    } else if (document.activeElement === searchInput && (e.key === 'Enter')) {
      e.preventDefault();
      stepMatch(e.shiftKey ? -1 : 1);
    }
  });
})();
