// Scrolling Twitter-style Art Catalogue screen + Single Post deep-link view.
import { openAuthModal, requireAccount } from "./authModal";
import {
  createAvatar,
  currentAccount,
  fetchFeed,
  fetchPostDetail,
  fetchSuggestedAccounts,
  logOutAccount,
  onAccountChange,
  searchAccounts,
  toggleFollowUser,
  type CataloguePost,
  type DirectoryUser,
  type FeedTab,
} from "./catalogueApi";
import { refreshCatalogueNotifications } from "./catalogueNotifications";
import { BACK_ICON, RESTART_ICON, SEARCH_ICON, USER_ICON } from "./icons";
import { showNote } from "./imageExport";
import { createPostCard } from "./postCard";
import type { Screen } from "./screen";

export interface CatalogueOptions {
  initialPostId?: string;
  initialQuery?: string;
  onOpenProfile: (handle: string) => void;
  onOpenPost: (postId: string) => void;
  onOpenCatalogue: () => void;
}

export interface CatalogueScreen extends Screen {
  focusSearch: () => void;
  refresh: () => void;
}

function createPersonRow(
  user: DirectoryUser,
  onOpenProfile: (handle: string) => void,
  onFollowUpdated?: () => void,
): HTMLElement {
  const row = document.createElement("div");
  row.className = "cat-person-row";

  const click = document.createElement("button");
  click.type = "button";
  click.className = "cat-author-link";
  click.addEventListener("click", () => onOpenProfile(user.handle));
  click.append(createAvatar(user, "is-sm"));

  const text = document.createElement("span");
  text.className = "cat-author-text";
  const dn = document.createElement("strong");
  dn.textContent = user.displayName;
  const sub = document.createElement("small");
  sub.textContent = `@${user.handle} · ${user.postCount} ${user.postCount === 1 ? "post" : "posts"}`;
  text.append(dn, sub);
  click.append(text);
  row.append(click);

  if (!user.isSelf) {
    const fBtn = document.createElement("button");
    fBtn.type = "button";
    fBtn.className = "button cat-follow-btn";
    const sync = () => {
      fBtn.textContent = user.following ? "Following" : "Follow";
      fBtn.setAttribute("aria-pressed", String(user.following));
    };
    sync();
    fBtn.addEventListener("click", () => {
      requireAccount(`Sign in to follow @${user.handle}.`, () => {
        const prev = user.following;
        user.following = !prev;
        sync();
        void toggleFollowUser(user.handle).then(
          ({ following }) => {
            user.following = following;
            sync();
            onFollowUpdated?.();
          },
          () => {
            user.following = prev;
            sync();
            showNote("Could not update follow");
          },
        );
      });
    });
    row.append(fBtn);
  }
  return row;
}

export function createCatalogueScreen(options: CatalogueOptions): CatalogueScreen {
  const { initialPostId, onOpenProfile, onOpenPost, onOpenCatalogue } = options;

  const element = document.createElement("main");
  element.className = "catalogue-screen";

  const ac = new AbortController();
  let disposed = false;

  // ---- Focused Single-Post Deep-Link Mode (#catalogue/post/:id) ----
  if (initialPostId) {
    const wrap = document.createElement("div");
    wrap.className = "cat-single-wrap";

    const backBar = document.createElement("div");
    backBar.className = "cat-subbar";
    const backBtn = document.createElement("button");
    backBtn.type = "button";
    backBtn.className = "button cat-back-btn";
    backBtn.innerHTML = `${BACK_ICON}<span>All Catalogue Posts</span>`;
    backBtn.addEventListener("click", onOpenCatalogue);
    backBar.append(backBtn);

    const slot = document.createElement("div");
    slot.className = "cat-single-slot";
    const loading = document.createElement("p");
    loading.className = "cat-empty";
    loading.textContent = "Loading post…";
    slot.append(loading);

    wrap.append(backBar, slot);
    element.append(wrap);

    const loadSingle = () => {
      void fetchPostDetail(initialPostId).then(
        ({ post, comments }) => {
          if (disposed) return;
          slot.replaceChildren(
            createPostCard(post, {
              onOpenProfile,
              onSearchTag: (tag) => {
                onOpenCatalogue();
                // Trigger search cleanly via URL query or state
                window.setTimeout(() => {
                  const inp = document.querySelector<HTMLInputElement>(".cat-search-input");
                  if (inp) {
                    inp.value = tag;
                    inp.dispatchEvent(new Event("input"));
                  }
                }, 40);
              },
              onDeleted: () => onOpenCatalogue(),
              initialComments: comments,
              expandComments: true,
            }),
          );
        },
        (error) => {
          if (disposed) return;
          const msg = document.createElement("p");
          msg.className = "cat-empty";
          msg.textContent = error instanceof Error ? error.message : "Post not found.";
          slot.replaceChildren(msg);
        },
      );
    };
    loadSingle();
    const unsub = onAccountChange(() => loadSingle());

    return {
      element,
      focusSearch: onOpenCatalogue,
      refresh: loadSingle,
      dispose: () => {
        disposed = true;
        ac.abort();
        unsub();
      },
    };
  }

  // ---- Main Scrolling Art Catalogue ----
  let activeTab: FeedTab = "for_you";
  let query = options.initialQuery ?? "";
  let nextOffset: number | null = 0;
  let loading = false;
  let loadToken = 0;
  let searchTimer = 0;

  const shell = document.createElement("div");
  shell.className = "cat-shell";

  const mainCol = document.createElement("section");
  mainCol.className = "cat-main";

  // Sticky top feed controls
  const controls = document.createElement("div");
  controls.className = "cat-controls";

  const topRow = document.createElement("div");
  topRow.className = "cat-controls-row";

  const tabsBar = document.createElement("div");
  tabsBar.className = "segmented cat-feed-tabs";
  tabsBar.setAttribute("role", "tablist");
  const tabDefs: [FeedTab, string][] = [
    ["for_you", "For You"],
    ["latest", "Latest"],
    ["following", "Following"],
  ];
  const tabBtns = tabDefs.map(([id, label]) => {
    const b = document.createElement("button");
    b.type = "button";
    b.textContent = label;
    b.setAttribute("role", "tab");
    b.setAttribute("aria-pressed", String(id === activeTab));
    b.addEventListener("click", () => {
      if (activeTab === id) return;
      activeTab = id;
      for (const item of tabBtns) item.b.setAttribute("aria-pressed", String(item.id === id));
      reloadFeed();
    });
    tabsBar.append(b);
    return { id, b };
  });

  const refreshBtn = document.createElement("button");
  refreshBtn.type = "button";
  refreshBtn.className = "button cat-refresh-btn";
  refreshBtn.title = "Refresh Catalogue";
  refreshBtn.setAttribute("aria-label", "Refresh Catalogue");
  refreshBtn.innerHTML = `${RESTART_ICON}<span>Refresh</span>`;

  topRow.append(tabsBar, refreshBtn);

  const searchBar = document.createElement("div");
  searchBar.className = "cat-search-bar";
  const searchIcon = document.createElement("span");
  searchIcon.className = "cat-search-icon";
  searchIcon.innerHTML = SEARCH_ICON;
  const searchInput = document.createElement("input");
  searchInput.type = "search";
  searchInput.className = "cat-search-input";
  searchInput.placeholder = "Search artist names, @handles, titles, or #tags…";
  searchInput.setAttribute("aria-label", "Search catalogue and artists");
  searchInput.value = query;
  searchBar.append(searchIcon, searchInput);

  controls.append(topRow, searchBar);

  const matchedUsersBox = document.createElement("div");
  matchedUsersBox.className = "cat-search-people";
  matchedUsersBox.hidden = true;

  const feedList = document.createElement("div");
  feedList.className = "cat-feed-list";

  const sentinel = document.createElement("div");
  sentinel.className = "cat-sentinel";

  mainCol.append(controls, matchedUsersBox, feedList, sentinel);

  // Right Discovery Sidebar
  const aside = document.createElement("aside");
  aside.className = "cat-aside";

  const accountBox = document.createElement("div");
  accountBox.className = "cat-side-card";

  const artistsBox = document.createElement("div");
  artistsBox.className = "cat-side-card";
  const artistsHead = document.createElement("h3");
  artistsHead.className = "cat-side-title";
  artistsHead.textContent = "Artists";
  const artistsList = document.createElement("div");
  artistsList.className = "cat-side-list";
  artistsBox.append(artistsHead, artistsList);

  aside.append(accountBox, artistsBox);
  shell.append(mainCol, aside);
  element.append(shell);

  const renderAccountCard = () => {
    accountBox.replaceChildren();
    const me = currentAccount();
    if (!me) {
      const h = document.createElement("h3");
      h.className = "cat-side-title";
      h.textContent = "Vivid Account";
      const p = document.createElement("p");
      p.className = "note";
      p.textContent = "Sign in to publish drawings, like artwork, follow creators, and leave comments.";
      const row = document.createElement("div");
      row.className = "cat-side-btns";
      const loginBtn = document.createElement("button");
      loginBtn.type = "button";
      loginBtn.className = "button settings-done";
      loginBtn.textContent = "Log In";
      loginBtn.addEventListener("click", () => openAuthModal({ initialMode: "login" }));
      const signBtn = document.createElement("button");
      signBtn.type = "button";
      signBtn.className = "button";
      signBtn.textContent = "Create Account";
      signBtn.addEventListener("click", () => openAuthModal({ initialMode: "signup" }));
      row.append(loginBtn, signBtn);
      accountBox.append(h, p, row);
      return;
    }

    const head = document.createElement("button");
    head.type = "button";
    head.className = "cat-author-link";
    head.addEventListener("click", () => onOpenProfile(me.handle));
    head.append(createAvatar(me));
    const txt = document.createElement("span");
    txt.className = "cat-author-text";
    const dn = document.createElement("strong");
    dn.textContent = me.displayName;
    const hd = document.createElement("small");
    hd.textContent = `@${me.handle}`;
    txt.append(dn, hd);
    head.append(txt);

    const row = document.createElement("div");
    row.className = "cat-side-btns";
    const profBtn = document.createElement("button");
    profBtn.type = "button";
    profBtn.className = "button";
    profBtn.innerHTML = `${USER_ICON}<span>My Profile</span>`;
    profBtn.addEventListener("click", () => onOpenProfile(me.handle));

    const outBtn = document.createElement("button");
    outBtn.type = "button";
    outBtn.className = "button";
    outBtn.textContent = "Log Out";
    outBtn.addEventListener("click", () => {
      void logOutAccount().then(() => showNote("Signed out"));
    });
    row.append(profBtn, outBtn);
    accountBox.append(head, row);
  };

  const loadArtistsDirectory = () => {
    void fetchSuggestedAccounts(8).then(
      (users) => {
        if (disposed) return;
        artistsList.replaceChildren();
        if (!users.length) {
          const p = document.createElement("p");
          p.className = "note";
          p.textContent = "No accounts yet — create the first one!";
          artistsList.append(p);
          return;
        }
        for (const u of users) {
          artistsList.append(createPersonRow(u, onOpenProfile));
        }
      },
      () => {},
    );
  };

  const renderPostNodes = (posts: CataloguePost[]) => {
    const frag = document.createDocumentFragment();
    for (const post of posts) {
      frag.append(
        createPostCard(post, {
          onOpenProfile,
          onOpenPost,
          onSearchTag: (tag) => {
            query = tag;
            searchInput.value = tag;
            reloadFeed();
          },
          onDeleted: () => {
            if (feedList.children.length === 0) reloadFeed();
            loadArtistsDirectory();
          },
          onFollowChanged: () => loadArtistsDirectory(),
        }),
      );
    }
    feedList.append(frag);
  };

  const loadMatchingPeople = (token: number, q: string) => {
    if (!q.trim()) {
      matchedUsersBox.hidden = true;
      matchedUsersBox.replaceChildren();
      return;
    }
    void searchAccounts(q.trim(), 6).then(
      (users) => {
        if (disposed || token !== loadToken) return;
        if (!users.length) {
          matchedUsersBox.hidden = true;
          matchedUsersBox.replaceChildren();
          return;
        }
        matchedUsersBox.replaceChildren();
        const heading = document.createElement("h3");
        heading.className = "cat-side-title";
        heading.textContent = `Accounts matching "${q.trim()}"`;
        matchedUsersBox.append(heading);
        for (const u of users) {
          matchedUsersBox.append(createPersonRow(u, onOpenProfile));
        }
        matchedUsersBox.hidden = false;
      },
      () => {},
    );
  };

  const loadMore = async (reset = false) => {
    if (loading && !reset) return;
    if (!reset && nextOffset === null) return;
    const token = reset ? ++loadToken : loadToken;
    loading = true;
    const offset = reset ? 0 : (nextOffset ?? 0);

    if (reset) {
      feedList.replaceChildren();
      sentinel.textContent = "Loading…";
      loadMatchingPeople(token, query);
    } else {
      sentinel.textContent = "Loading more…";
    }

    try {
      const res = await fetchFeed({ tab: activeTab, q: query, offset, limit: 15 });
      if (disposed || token !== loadToken) return;
      nextOffset = res.nextOffset;

      if (reset && res.requiresAuth) {
        const box = document.createElement("div");
        box.className = "cat-empty";
        const p = document.createElement("p");
        p.textContent = "Sign in to see posts from artists you follow.";
        const b = document.createElement("button");
        b.type = "button";
        b.className = "button settings-done";
        b.textContent = "Log In / Create Account";
        b.addEventListener("click", () => openAuthModal());
        box.append(p, b);
        feedList.replaceChildren(box);
        sentinel.textContent = "";
        return;
      }

      if (reset && res.posts.length === 0) {
        const box = document.createElement("div");
        box.className = "cat-empty";
        const p = document.createElement("p");
        const me = currentAccount();
        p.textContent = query.trim()
          ? `No art posts match "${query.trim()}".`
          : activeTab === "following"
            ? "Follow some artists or head to your profile page to share your first artwork."
            : "No posts in the Catalogue yet. Head to your profile page to publish your first drawing!";
        box.append(p);
        if (!query.trim()) {
          const b = document.createElement("button");
          b.type = "button";
          b.className = "button settings-done";
          if (me) {
            b.textContent = "Go to My Profile";
            b.addEventListener("click", () => onOpenProfile(me.handle));
          } else {
            b.textContent = "Log In / Create Account";
            b.addEventListener("click", () => openAuthModal());
          }
          box.append(b);
        }
        feedList.replaceChildren(box);
        sentinel.textContent = "";
        return;
      }

      renderPostNodes(res.posts);
      sentinel.textContent = nextOffset !== null ? "" : "End of Catalogue";
    } catch (error) {
      if (disposed || token !== loadToken) return;
      sentinel.textContent = error instanceof Error ? error.message : "Could not load Catalogue.";
    } finally {
      if (token === loadToken) loading = false;
    }
  };

  const reloadFeed = () => void loadMore(true);

  const refreshAll = () => {
    refreshBtn.classList.add("is-refreshing");
    refreshBtn.disabled = true;
    renderAccountCard();
    loadArtistsDirectory();
    void refreshCatalogueNotifications(true);
    void loadMore(true).finally(() => {
      if (disposed) return;
      refreshBtn.disabled = false;
      window.setTimeout(() => refreshBtn.classList.remove("is-refreshing"), 220);
    });
  };
  refreshBtn.addEventListener("click", refreshAll);

  searchInput.addEventListener("input", () => {
    query = searchInput.value;
    window.clearTimeout(searchTimer);
    searchTimer = window.setTimeout(reloadFeed, 220);
  });

  // Infinite scroll trigger when reaching bottom of the Catalogue container
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some((e) => e.isIntersecting) && nextOffset !== null && !loading) {
        void loadMore(false);
      }
    },
    { root: element, rootMargin: "260px" },
  );
  observer.observe(sentinel);

  const unsubAuth = onAccountChange(() => {
    renderAccountCard();
    loadArtistsDirectory();
    reloadFeed();
  });

  renderAccountCard();
  loadArtistsDirectory();
  reloadFeed();

  return {
    element,
    focusSearch: () => searchInput.focus(),
    refresh: refreshAll,
    dispose: () => {
      disposed = true;
      window.clearTimeout(searchTimer);
      observer.disconnect();
      ac.abort();
      unsubAuth();
    },
  };
}
