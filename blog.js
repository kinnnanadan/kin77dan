(() => {
  const POSTS_INDEX_URL = "blog/posts.json";

  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;")
      .replace(/'/g, "&#39;");
  }

  function sanitizeUrl(rawUrl) {
    const trimmed = String(rawUrl || "").trim();
    if (!trimmed) return "#";
    // 相対パス・ハッシュ・http(s) のみ許可
    if (/^(https?:\/\/|\/|\.\/|\.\.\/|#)/i.test(trimmed)) {
      return trimmed;
    }
    if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(trimmed)) {
      return trimmed;
    }
    return "#";
  }

  function stripFrontmatter(md) {
    return md.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n*/, "");
  }

  function renderInline(text) {
    const codeTokens = [];
    const withPlaceholders = text.replace(/`([^`]+)`/g, (_, code) => {
      const idx = codeTokens.length;
      codeTokens.push(`<code>${escapeHtml(code)}</code>`);
      return `\u0000CODE${idx}\u0000`;
    });

    let html = escapeHtml(withPlaceholders);

    // 画像 ![alt](url)
    html = html.replace(/!\[([^\]]*)\]\(([^)\s]+)(?:\s+&quot;[^&]*&quot;)?\)/g, (_, alt, url) => {
      const safeUrl = escapeHtml(sanitizeUrl(url));
      return `<img src="${safeUrl}" alt="${alt}" loading="lazy">`;
    });

    // リンク [label](url)
    html = html.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, url) => {
      const safeUrl = sanitizeUrl(url);
      const isExternal = /^https?:\/\//i.test(safeUrl);
      const extra = isExternal ? ' target="_blank" rel="noopener noreferrer"' : "";
      return `<a href="${escapeHtml(safeUrl)}"${extra}>${label}</a>`;
    });

    // 太字・斜体・打ち消し線
    html = html.replace(/\*\*\*([^*]+)\*\*\*/g, "<strong><em>$1</em></strong>");
    html = html.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    html = html.replace(/\*([^*]+)\*/g, "<em>$1</em>");
    html = html.replace(/~~([^~]+)~~/g, "<del>$1</del>");

    // インラインコードを戻す
    html = html.replace(/\u0000CODE(\d+)\u0000/g, (_, idx) => codeTokens[Number(idx)] || "");
    return html;
  }

  function isTableSeparator(line) {
    return /^\|?(?:\s*:?-+:?\s*\|)+\s*:?-+:?\s*\|?$/.test(line.trim());
  }

  function splitTableRow(line) {
    return line
      .trim()
      .replace(/^\|/, "")
      .replace(/\|$/, "")
      .split("|")
      .map((cell) => cell.trim());
  }

  function parseMarkdown(rawMd, titleToStrip) {
    let md = stripFrontmatter(rawMd).replace(/\r\n/g, "\n");
    if (titleToStrip) {
      const firstH1Match = md.match(/^\s*#\s+(.+)\n*/);
      if (firstH1Match && firstH1Match[1].trim() === titleToStrip.trim()) {
        md = md.slice(firstH1Match[0].length);
      }
    }

    const lines = md.split("\n");
    const out = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];
      const trimmed = line.trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // コードブロック
      if (trimmed.startsWith("```")) {
        const lang = trimmed.slice(3).trim();
        const codeLines = [];
        i++;
        while (i < lines.length && !lines[i].trim().startsWith("```")) {
          codeLines.push(lines[i]);
          i++;
        }
        if (i < lines.length) i++;
        const langAttr = lang ? ` data-lang="${escapeHtml(lang)}"` : "";
        out.push(`<pre${langAttr}><code>${escapeHtml(codeLines.join("\n"))}</code></pre>`);
        continue;
      }

      // 水平線
      if (/^(?:-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
        out.push("<hr>");
        i++;
        continue;
      }

      // 見出し
      const headingMatch = line.match(/^(#{1,4})\s+(.+)$/);
      if (headingMatch) {
        const level = headingMatch[1].length;
        out.push(`<h${level}>${renderInline(headingMatch[2].trim())}</h${level}>`);
        i++;
        continue;
      }

      // 引用
      if (trimmed.startsWith(">")) {
        const quoteLines = [];
        while (i < lines.length && lines[i].trim().startsWith(">")) {
          quoteLines.push(lines[i].trim().replace(/^>\s?/, ""));
          i++;
        }
        const quoteHtml = quoteLines
          .filter((q, idx) => q !== "" || (idx > 0 && idx < quoteLines.length - 1))
          .map((q) => (q === "" ? "<br>" : renderInline(q)))
          .join("<br>");
        out.push(`<blockquote><p>${quoteHtml}</p></blockquote>`);
        continue;
      }

      // テーブル
      if (line.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1])) {
        const headers = splitTableRow(line);
        i += 2;
        const rows = [];
        while (i < lines.length && lines[i].trim().includes("|") && lines[i].trim() !== "") {
          rows.push(splitTableRow(lines[i]));
          i++;
        }
        const thead = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join("")}</tr></thead>`;
        const tbody = rows.length
          ? `<tbody>${rows
              .map(
                (r) =>
                  `<tr>${headers
                    .map((_, colIdx) => `<td>${renderInline(r[colIdx] || "")}</td>`)
                    .join("")}</tr>`
              )
              .join("")}</tbody>`
          : "";
        out.push(`<div class="table-wrap"><table>${thead}${tbody}</table></div>`);
        continue;
      }

      // リスト（箇条書き / 番号付き、1段階ネスト対応）
      const listMatch = line.match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
      if (listMatch) {
        const isOrdered = /\d+\./.test(listMatch[2]);
        const tag = isOrdered ? "ol" : "ul";
        const items = [];

        while (i < lines.length) {
          const curMatch = lines[i].match(/^(\s*)([-*]|\d+\.)\s+(.+)$/);
          if (!curMatch) break;
          const curOrdered = /\d+\./.test(curMatch[2]);
          if (curMatch[1].length === 0 && curOrdered !== isOrdered) break;

          if (curMatch[1].length >= 2 && items.length > 0) {
            items[items.length - 1].sub.push({
              ordered: curOrdered,
              text: curMatch[3]
            });
          } else {
            items.push({ text: curMatch[3], sub: [] });
          }
          i++;
        }

        const itemsHtml = items
          .map((item) => {
            let subHtml = "";
            if (item.sub.length > 0) {
              const subTag = item.sub[0].ordered ? "ol" : "ul";
              subHtml = `<${subTag}>${item.sub
                .map((s) => `<li>${renderInline(s.text)}</li>`)
                .join("")}</${subTag}>`;
            }
            return `<li>${renderInline(item.text)}${subHtml}</li>`;
          })
          .join("");

        out.push(`<${tag}>${itemsHtml}</${tag}>`);
        continue;
      }

      // 段落
      const paraLines = [];
      while (i < lines.length) {
        const pLine = lines[i];
        const pTrim = pLine.trim();
        if (
          !pTrim ||
          pTrim.startsWith("```") ||
          pTrim.startsWith(">") ||
          /^(#{1,4})\s+/.test(pLine) ||
          /^(?:-{3,}|\*{3,}|_{3,})$/.test(pTrim) ||
          /^(\s*)([-*]|\d+\.)\s+/.test(pLine) ||
          (pLine.includes("|") && i + 1 < lines.length && isTableSeparator(lines[i + 1]))
        ) {
          break;
        }
        paraLines.push(pTrim);
        i++;
      }
      out.push(`<p>${renderInline(paraLines.join(" "))}</p>`);
    }

    return out.join("\n");
  }

  async function loadPostsIndex() {
    const res = await fetch(POSTS_INDEX_URL, { cache: "no-cache" });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status}`);
    }
    const posts = await res.json();
    return posts
      .slice()
      .sort((a, b) => String(b.date).localeCompare(String(a.date)));
  }

  function renderPostCard(post) {
    const tagsHtml = (post.tags || [])
      .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
      .join("");
    return `
      <a href="blog.html?post=${encodeURIComponent(post.id)}" class="project-card blog-card">
        <div class="blog-card-meta">
          <time datetime="${escapeHtml(post.date)}">${escapeHtml(post.date)}</time>
          <div class="tag-list">${tagsHtml}</div>
        </div>
        <h3>${escapeHtml(post.title)}</h3>
        <p>${escapeHtml(post.summary || "")}</p>
      </a>
    `;
  }

  function buildErrorHtml(message) {
    const isFileProtocol = window.location.protocol === "file:";
    const hint = isFileProtocol
      ? `<p class="muted-text">※ ローカルファイルを直接（<code>file://</code>）開いているため、セキュリティ制限で Markdown の読み込みがブロックされています。GitHub Pages 上に公開するか、VS Code の Live Server / <code>python -m http.server</code> 等で開くと表示されます。</p>`
      : "";
    return `
      <div class="card">
        <p>${escapeHtml(message)}</p>
        ${hint}
      </div>
    `;
  }

  async function initLatestPostsWidget(container) {
    try {
      const posts = await loadPostsIndex();
      const latest = posts.slice(0, 3);
      if (latest.length === 0) {
        container.innerHTML = `<div class="card"><p class="muted-text">まだ記事がありません。</p></div>`;
        return;
      }
      container.innerHTML = latest.map(renderPostCard).join("");
    } catch (err) {
      container.innerHTML = buildErrorHtml(`記事一覧を読み込めませんでした（${err.message}）。`);
    }
  }

  async function initBlogPage(root) {
    const params = new URLSearchParams(window.location.search);
    const postId = params.get("post");

    let posts = [];
    try {
      posts = await loadPostsIndex();
    } catch (err) {
      root.innerHTML = buildErrorHtml(`ブログ記事データを読み込めませんでした（${err.message}）。`);
      return;
    }

    if (postId) {
      await renderArticleView(root, posts, postId);
    } else {
      renderListView(root, posts);
    }
  }

  function renderListView(root, posts) {
    const allTags = Array.from(
      new Set(posts.flatMap((p) => p.tags || []))
    );

    let activeTag = "すべて";
    let query = "";

    root.innerHTML = `
      <section class="hero card">
        <h1>ブログ・メモ</h1>
        <p>自作ツールの紹介や、修理・電子工作・PCまわりの雑記をまとめています。</p>
      </section>

      <section class="section">
        <div class="blog-toolbar">
          <input
            type="search"
            id="blog-search"
            class="blog-search-input"
            placeholder="キーワードで検索（タイトル・概要・タグ）..."
            aria-label="記事を検索"
          >
          <div class="blog-filter-tags" id="blog-filter-tags"></div>
        </div>
        <div id="blog-count" class="blog-count"></div>
        <div id="blog-list" class="card-grid blog-grid"></div>
      </section>
    `;

    const searchInput = document.getElementById("blog-search");
    const tagsContainer = document.getElementById("blog-filter-tags");
    const countEl = document.getElementById("blog-count");
    const listEl = document.getElementById("blog-list");

    const filterLabels = ["すべて", ...allTags];

    function renderFilterButtons() {
      tagsContainer.innerHTML = filterLabels
        .map((label) => {
          const activeClass = label === activeTag ? " active" : "";
          return `<button type="button" class="filter-chip${activeClass}" data-tag="${escapeHtml(label)}">${escapeHtml(label)}</button>`;
        })
        .join("");
    }

    function updateList() {
      const q = query.trim().toLowerCase();
      const filtered = posts.filter((post) => {
        const matchesTag =
          activeTag === "すべて" || (post.tags || []).includes(activeTag);
        if (!matchesTag) return false;
        if (!q) return true;
        const haystack = [
          post.title,
          post.summary,
          ...(post.tags || [])
        ]
          .join(" ")
          .toLowerCase();
        return haystack.includes(q);
      });

      countEl.textContent = `${filtered.length} 件の記事`;
      if (filtered.length === 0) {
        listEl.innerHTML = `<div class="card blog-empty"><p class="muted-text">条件に一致する記事が見つかりませんでした。</p></div>`;
        return;
      }
      listEl.innerHTML = filtered.map(renderPostCard).join("");
    }

    renderFilterButtons();
    updateList();

    tagsContainer.addEventListener("click", (e) => {
      const btn = e.target.closest(".filter-chip");
      if (!btn) return;
      activeTag = btn.dataset.tag;
      renderFilterButtons();
      updateList();
    });

    searchInput.addEventListener("input", (e) => {
      query = e.target.value;
      updateList();
    });
  }

  async function renderArticleView(root, posts, postId) {
    const idx = posts.findIndex((p) => p.id === postId);
    if (idx === -1) {
      root.innerHTML = `
        <div class="card">
          <h1>記事が見つかりません</h1>
          <p class="muted-text">指定された記事は削除されたか、URLが変更された可能性があります。</p>
          <p style="margin-top: 1rem;"><a href="blog.html" class="back-link">← 記事一覧に戻る</a></p>
        </div>
      `;
      return;
    }

    const post = posts[idx];
    document.title = `${post.title} | kin77dan`;

    const tagsHtml = (post.tags || [])
      .map((tag) => `<span class="tag">${escapeHtml(tag)}</span>`)
      .join("");

    let bodyHtml = "";
    try {
      const res = await fetch(post.file, { cache: "no-cache" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const mdText = await res.text();
      bodyHtml = parseMarkdown(mdText, post.title);
    } catch (err) {
      bodyHtml = buildErrorHtml(`記事本文を読み込めませんでした（${err.message}）。`);
    }

    // posts は新しい順（0 が最新）
    const newerPost = idx > 0 ? posts[idx - 1] : null;
    const olderPost = idx < posts.length - 1 ? posts[idx + 1] : null;

    const navHtml = `
      <nav class="article-nav" aria-label="前後の記事">
        <div>
          ${
            newerPost
              ? `<a href="blog.html?post=${encodeURIComponent(newerPost.id)}" class="article-nav-link">← 新しい記事: ${escapeHtml(newerPost.title)}</a>`
              : ""
          }
        </div>
        <div>
          ${
            olderPost
              ? `<a href="blog.html?post=${encodeURIComponent(olderPost.id)}" class="article-nav-link">古い記事: ${escapeHtml(olderPost.title)} →</a>`
              : ""
          }
        </div>
      </nav>
    `;

    root.innerHTML = `
      <div class="article-top-bar">
        <a href="blog.html" class="back-link">← 記事一覧に戻る</a>
      </div>
      <article class="card article-card">
        <header class="article-header">
          <div class="blog-card-meta">
            <time datetime="${escapeHtml(post.date)}">${escapeHtml(post.date)}</time>
            <div class="tag-list">${tagsHtml}</div>
          </div>
          <h1>${escapeHtml(post.title)}</h1>
        </header>
        <div class="markdown-body">
          ${bodyHtml}
        </div>
      </article>
      ${navHtml}
    `;
  }

  window.Kin77Blog = {
    parseMarkdown,
    escapeHtml
  };

  document.addEventListener("DOMContentLoaded", () => {
    const latestContainer = document.getElementById("latest-posts");
    if (latestContainer) {
      initLatestPostsWidget(latestContainer);
    }

    const blogRoot = document.getElementById("blog-root");
    if (blogRoot) {
      initBlogPage(blogRoot);
    }
  });
})();
