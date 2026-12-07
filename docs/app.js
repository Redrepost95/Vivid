// Screenshot switcher, feature category filtering, topbar nav state, and GitHub Releases URL resolution.
(() => {
  const DEFAULT_OWNER = "Redrepost95";
  const DEFAULT_REPO = "Vivid";
  const FALLBACK_INSTALLER = "Vivid-Setup-0.1.0.exe";

  // 1. Resolve <owner>.github.io/<repo>/ dynamically when deployed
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
          const note = document.getElementById("release-status-note");
          if (note) {
            note.innerHTML = `<strong>${tag}</strong> · Free · Windows Setup (.exe) &amp; synced cross-device Web app`;
          }
        }
      })
      .catch(() => {
        // Ignore when release hasn't been published yet or rate limited
      });
  }

  // 2. Hero real screenshot switcher
  const SCREENS = {
    workspace: {
      src: "./assets/preview-workspace.png",
      label: "— Workspace",
      alt: "Vivid workspace showing the brush panel, canvas stage, color selector, and layers dock",
    },
    fx: {
      src: "./assets/preview-fx.png",
      label: "— 61 Effects (FX)",
      alt: "Vivid Effects browser displaying live filter previews",
    },
    dashboard: {
      src: "./assets/preview-dashboard.png",
      label: "— Dashboard",
      alt: "Vivid library dashboard showing projects and online Catalogue switcher",
    },
  };

  const screenTabs = Array.from(document.querySelectorAll("[data-screen]"));
  const previewImg = document.getElementById("preview-image");
  const previewCap = document.getElementById("preview-caption");

  for (const tab of screenTabs) {
    tab.addEventListener("click", () => {
      const key = tab.dataset.screen || "workspace";
      const cfg = SCREENS[key] || SCREENS.workspace;
      for (const t of screenTabs) {
        t.setAttribute("aria-selected", String(t === tab));
      }
      if (previewImg instanceof HTMLImageElement) {
        previewImg.src = cfg.src;
        previewImg.alt = cfg.alt;
      }
      if (previewCap) {
        previewCap.textContent = cfg.label;
      }
    });
  }

  // 3. Feature category filter tabs
  const filterBtns = Array.from(document.querySelectorAll("[data-filter]"));
  const featureGrid = document.getElementById("feature-grid");
  const cards = Array.from(document.querySelectorAll(".feature-cell"));

  const applyFilter = (category) => {
    for (const btn of filterBtns) {
      btn.setAttribute("aria-pressed", String(btn.dataset.filter === category));
    }
    if (featureGrid) {
      featureGrid.classList.toggle("is-filtered", category !== "all");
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

  // 4. Topbar active section indicator
  const navTabs = Array.from(document.querySelectorAll("[data-nav]"));
  for (const tab of navTabs) {
    tab.addEventListener("click", () => {
      const id = tab.dataset.nav;
      if (!id) return;
      for (const t of navTabs) {
        t.classList.toggle("is-active", t.dataset.nav === id);
      }
    });
  }
})();
