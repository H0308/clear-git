// 返回顶部悬浮按钮：滚动超过 400px 显示
const backToTop = document.getElementById('backToTop');
if (backToTop) {
  const toggleBackTop = () => backToTop.classList.toggle('is-visible', window.scrollY > 400);
  window.addEventListener('scroll', toggleBackTop, { passive: true });
  toggleBackTop();
  backToTop.addEventListener('click', () => {
    const root = document.documentElement;
    const prevBehavior = root.style.scrollBehavior;
    const prefersReduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (prefersReduced) {
      root.style.scrollBehavior = 'auto';
      window.scrollTo(0, 0);
      root.style.scrollBehavior = prevBehavior;
    } else {
      root.style.scrollBehavior = 'smooth';
      window.scrollTo(0, 0);
      setTimeout(() => { root.style.scrollBehavior = prevBehavior; }, 500);
    }
  });
}

// 主题切换：跟随系统 → 浅色 → 深色 三态循环，并实时响应系统外观变化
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
  const next = themeOrder[(themeOrder.indexOf(currentThemeMode()) + 1) % themeOrder.length];
  applyThemeMode(next);
});

themeMedia.addEventListener('change', () => {
  if (currentThemeMode() === 'system') applyThemeMode('system');
});

// 移动端导航折叠
const nav = document.querySelector('.nav');
const menuToggle = document.getElementById('menu-toggle');
menuToggle?.addEventListener('click', () => {
  const open = nav.classList.toggle('is-open');
  menuToggle.setAttribute('aria-expanded', String(open));
});
document.querySelectorAll('#nav-links a').forEach((link) => {
  link.addEventListener('click', () => {
    nav.classList.remove('is-open');
    menuToggle?.setAttribute('aria-expanded', 'false');
  });
});

// 截图懒加载：进入视口附近再请求图片
function loadShot(figure) {
  const src = figure.dataset.src;
  if (figure.dataset.loaded === src) return;
  figure.dataset.loaded = src;
  figure.classList.add('is-loading');
  figure.classList.remove('is-missing');

  const img = new Image();
  img.alt = `ClearGit ${figure.dataset.label ?? ''} 界面截图`;
  img.decoding = 'async';
  img.onload = () => {
    if (figure.dataset.loaded !== src) return;
    figure.querySelector('img')?.remove();
    figure.classList.remove('is-loading');
    figure.prepend(img);
  };
  img.onerror = () => {
    if (figure.dataset.loaded !== src) return;
    figure.classList.remove('is-loading');
    figure.classList.add('is-missing');
  };
  img.src = src;
}

const shotObserver = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    shotObserver.unobserve(entry.target);
    loadShot(entry.target);
  });
}, { rootMargin: '700px 0px' });

document.querySelectorAll('.shot[data-src]').forEach((figure) => shotObserver.observe(figure));

// 首屏仓库导航方式切换：侧边仓库栏 / 顶部标签栏交叉淡入
const heroStage = document.getElementById('hero-stage');
const heroCaption = document.getElementById('hero-nav-caption');
const heroModeCaptions = {
  rail: '左侧图标栏收纳常用仓库，彩色角标实时提示未提交改动与分支状态。',
  tabs: '多仓库以标签页平铺在顶部，一次点击即可在多个项目间切换。',
};

document.querySelectorAll('.hero-nav-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    const mode = btn.dataset.heroMode;
    document.querySelectorAll('.hero-nav-btn').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    heroStage?.querySelectorAll('img').forEach((img) => {
      img.classList.toggle('is-active', img.dataset.heroPanel === mode);
    });
    if (heroCaption) heroCaption.textContent = heroModeCaptions[mode] ?? '';
  });
});

// 外观预览：交叉淡入淡出切换，固定容器比例避免页面跳动
const appearanceStage = document.getElementById('appearance-stage');
function selectAppearance(src, label) {
  if (!appearanceStage || appearanceStage.dataset.src === src) return;
  appearanceStage.dataset.src = src;
  appearanceStage.dataset.label = label;

  const existing = Array.from(appearanceStage.querySelectorAll('img')).find((img) => img.dataset.origin === src);
  appearanceStage.querySelectorAll('img').forEach((img) => img.classList.toggle('is-active', img === existing));
  if (existing) return;

  const img = new Image();
  img.alt = `ClearGit ${label} 外观预览`;
  img.decoding = 'async';
  img.dataset.origin = src;
  img.onload = () => {
    appearanceStage.appendChild(img);
    requestAnimationFrame(() => {
      img.classList.add('is-active');
      setTimeout(() => {
        appearanceStage.querySelectorAll('img:not(.is-active)').forEach((old) => old.remove());
      }, 380);
    });
  };
  img.src = src;
}

if (appearanceStage) {
  const initialSrc = appearanceStage.dataset.src;
  const initialImg = new Image();
  initialImg.alt = `ClearGit ${appearanceStage.dataset.label} 外观预览`;
  initialImg.decoding = 'async';
  initialImg.dataset.origin = initialSrc;
  initialImg.onload = () => {
    appearanceStage.querySelectorAll('img').forEach((img) => img.remove());
    initialImg.classList.add('is-active');
    appearanceStage.appendChild(initialImg);
  };
  initialImg.src = initialSrc;
}

document.querySelectorAll('.switch__btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.switch__btn').forEach((b) => b.setAttribute('aria-pressed', String(b === btn)));
    selectAppearance(btn.dataset.src, btn.dataset.label);
  });
});

// 滚动渐入动效
const revealObserver = new IntersectionObserver((entries) => {
  entries.forEach((entry) => {
    if (!entry.isIntersecting) return;
    entry.target.classList.add('is-visible');
    revealObserver.unobserve(entry.target);
  });
}, { threshold: 0.08, rootMargin: '0px 0px -30px 0px' });

document.querySelectorAll('.reveal').forEach((el) => revealObserver.observe(el));

// 读取 GitHub 最新正式发布：更新版本号、各平台文件名与直达下载链接
const releasesUrl = 'https://github.com/H0308/clear-git/releases/latest';
const assetPatterns = {
  windows: /^ClearGit-Setup-.+-win-x64\.exe$/,
  mac: /^ClearGit-.+-mac-arm64\.dmg$/,
  linux: /^ClearGit-.+-linux-x86_64\.AppImage$/,
};

fetch('https://api.github.com/repos/H0308/clear-git/releases/latest', {
  headers: { Accept: 'application/vnd.github+json' },
})
  .then((res) => (res.ok ? res.json() : Promise.reject(new Error(`HTTP ${res.status}`))))
  .then((release) => {
    const tag = release.tag_name;
    const pill = document.querySelector('[data-version="pill"]');
    if (pill) pill.textContent = `${tag} 最新版本发布`;

    const title = document.querySelector('[data-version="title"]');
    if (title) title.textContent = ` ${tag}`;

    Object.entries(assetPatterns).forEach(([key, pattern]) => {
      const asset = release.assets.find((a) => pattern.test(a.name));
      const label = document.querySelector(`[data-asset="${key}"]`);
      if (asset && label) {
        label.textContent = asset.name;
        label.hidden = false;
      }
      if (asset) {
        const btn = document.querySelector(`[data-os-link="${key}"]`);
        if (btn) btn.href = asset.browser_download_url;
      }
    });

    // 主按钮直达当前系统安装包；未识别系统时指向 Releases 列表
    const ua = navigator.userAgent;
    const os = /Windows/i.test(ua) ? 'windows' : /Mac OS X|Macintosh/i.test(ua) ? 'mac' : /Linux/i.test(ua) && !/Android/i.test(ua) ? 'linux' : null;
    if (os) {
      const asset = release.assets.find((a) => assetPatterns[os].test(a.name));
      if (asset) {
        const heroDownload = document.getElementById('hero-download');
        heroDownload.href = asset.browser_download_url;
      }
    }
  })
  .catch((err) => console.warn('读取最新版本失败：', err));

// 按访问者系统调整首屏与下载卡片文案
const ua = navigator.userAgent;
const os = /Windows/i.test(ua) ? 'windows' : /Mac OS X|Macintosh/i.test(ua) ? 'mac' : /Linux/i.test(ua) && !/Android/i.test(ua) ? 'linux' : null;
const osName = { windows: 'Windows', mac: 'macOS', linux: 'Linux' };
if (os) {
  document.getElementById('hero-download-label').textContent = `下载 ${osName[os]} 版`;
  const card = document.querySelector(`.platforms li[data-os="${os}"]`);
  card?.classList.add('is-current');
  card?.querySelector('.platform-btn')?.classList.replace('button--ghost', 'button--primary');
}
