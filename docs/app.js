// Interactive category filtering, topbar active tab state, and automatic GitHub Releases URL resolution.
(() => {
  const DEFAULT_OWNER = "Redrepost95";
  const DEFAULT_REPO = "Vivid";
  const FALLBACK_INSTALLER = "Vivid-Studio-Setup-0.1.0.exe";

  // 1. Detect GitHub Pages owner/repo when deployed to <owner>.github.io/<repo>/
  let owner = DEFAULT_OWNER;
  let repo = DEFAULT_REPO;
  const host = location.hostname;
  if (host.endsWith(".github.io")) {
    owner = host.split(".")[0] || DEFAULT_OWNER;
    const segs = location.pathname.split("/").filter(Boolean);
    if (segs.length > 0 && segs[0] !== "index.html") {
      repo = segs[0];
    }
  }

  const repoUrl = `https://github.com/${owner}/${repo}`;
  const releasesUrl = `${repoUrl}/releases`;
  const defaultExeUrl = `${repoUrl}/releases/latest/download/${FALLBACK_INSTALLER}`;

  const setHref = (id, href) => {
    const el = document.getElementById(id);
    if (el instanceof HTMLAnchorElement) el.href = href;
  };

  setHref("hero-github-link", repoUrl);
  setHref("footer-github-link", repoUrl);
  setHref("win-releases-link", releasesUrl);
  setHref("footer-releases-link", releasesUrl);
  setHref("hero-win-download", defaultExeUrl);
  setHref("win-setup-download", defaultExeUrl);

  // Query latest release asset when hosted on GitHub Pages (optional best-effort)
  if (host.endsWith(".github.io")) {
    fetch(`https://api.github.com/repos/${owner}/${repo}/releases/latest`)
      .then((res) => (res.ok ? res.json() : null))
      .then((release) => {
        if (!release) return;
        const tag = typeof release.tag_name === "string" ? release.tag_name : "";
        const exeAsset = Array.isArray(release.assets)
          ? release.assets.find(
              (a) => typeof a?.name === "string" && a.name.toLowerCase().endsWith(".exe"),
            )
          : null;
        if (exeAsset?.browser_download_url) {
          setHref("hero-win-download", exeAsset.browser_download_url);
          setHref("win-setup-download", exeAsset.browser_download_url);
        }
        if (tag) {
          const pill = document.getElementById("hero-version-pill");
          if (pill) pill.textContent = `${tag} · Free`;
        }
      })
      .catch(() => {
        // Ignore if repo has no published GitHub Release yet or rate limited
      });
  }

  // 2. Feature category filter tabs
  const filterBtns = Array.from(document.querySelectorAll("[data-filter]"));
  const cards = Array.from(document.querySelectorAll(".feature-card"));

  const applyFilter = (category) => {
    for (const btn of filterBtns) {
      btn.setAttribute("aria-pressed", String(btn.dataset.filter === category));
    }
    for (const card of cards) {
      const cat = card.dataset.cat || "";
      card.hidden = category !== "all" && cat !== category;
    }
  };

  for (const btn of filterBtns) {
    btn.addEventListener("click", () => {
      applyFilter(btn.dataset.filter || "all");
    });
  }

  // 3. Topbar active section indicator
  const navTabs = Array.from(document.querySelectorAll("[data-nav]"));
  const syncActiveNav = (id) => {
    for (const tab of navTabs) {
      tab.classList.toggle("is-active", tab.dataset.nav === id);
    }
  };
  for (const tab of navTabs) {
    tab.addEventListener("click", () => {
      if (tab.dataset.nav) syncActiveNav(tab.dataset.nav);
    });
  }
})();
