// ════════════════════════════════════════════════════════════════
// COMPLIANCENG — BLOG (Vercel serverless function)
// Deploy path: /api/blog.js
//
// One file handling all three blog routes, dispatched by ?mode= (set via
// vercel.json rewrites) — combines what was previously blog-post.js +
// blog-index.js + blog-sitemap.js + _blog-shared.js into a single
// serverless function, to stay under Vercel's per-plan function count limit.
//
//   /blog/:slug          -> ?mode=post&slug=:slug
//   /blog                -> ?mode=index  (also handles ?category=&page=)
//   /sitemap-blog.xml    -> ?mode=sitemap
//
// Server-rendered, not client-fetched — the full HTML (article text, list
// of posts, sitemap XML) is present in the response Vercel sends back,
// before any JavaScript runs. That's what makes this SEO-safe, unlike the
// rest of the site's client-side-Airtable-fetch pattern.
//
// Required environment variables: AIRTABLE_KEY, AIRTABLE_BASE
// ════════════════════════════════════════════════════════════════

const SITE_URL = 'https://compliance.ng';

// ── SHARED HELPERS (formerly _blog-shared.js) ──────────────────────────

async function airtableGet(table, query) {
  const url = `https://api.airtable.com/v0/${process.env.AIRTABLE_BASE}/${encodeURIComponent(table)}${query ? '?' + query : ''}`;
  const r = await fetch(url, { headers: { 'Authorization': `Bearer ${process.env.AIRTABLE_KEY}` } });
  return { ok: r.ok, status: r.status, body: await r.json().catch(() => ({})) };
}
function esc(str) { return String(str || '').replace(/'/g, "\\'"); }

function escapeHtml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

// Minimal, dependency-free Markdown → HTML. Input is HTML-escaped first,
// so raw HTML in the source Markdown is treated as literal text, not
// executed — safe even though content ultimately comes from an
// admin-editable Airtable field.
function renderMarkdown(md) {
  if (!md) return '';
  const escaped = escapeHtml(md);
  const lines = escaped.split('\n');
  const htmlParts = [];
  let inList = null;
  let inQuote = false;

  function closeList() { if (inList) { htmlParts.push(`</${inList}>`); inList = null; } }
  function closeQuote() { if (inQuote) { htmlParts.push('</blockquote>'); inQuote = false; } }
  function inline(text) {
    return text
      .replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, '<img src="$2" alt="$1" loading="lazy">')
      .replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, '<a href="$2">$1</a>')
      .replace(/`([^`]+)`/g, '<code>$1</code>')
      .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
      .replace(/\*([^*]+)\*/g, '<em>$1</em>');
  }

  for (let raw of lines) {
    const line = raw.trim();
    if (!line) { closeList(); closeQuote(); continue; }

    const h = line.match(/^(#{1,4})\s+(.*)$/);
    if (h) {
      closeList(); closeQuote();
      const level = h[1].length + 1;
      htmlParts.push(`<h${level}>${inline(h[2])}</h${level}>`);
      continue;
    }
    if (/^-{3,}$/.test(line) || /^\*{3,}$/.test(line)) {
      closeList(); closeQuote();
      htmlParts.push('<hr>');
      continue;
    }
    if (/^&gt;\s?/.test(line)) {
      closeList();
      if (!inQuote) { htmlParts.push('<blockquote>'); inQuote = true; }
      htmlParts.push(`<p>${inline(line.replace(/^&gt;\s?/, ''))}</p>`);
      continue;
    }
    closeQuote();

    const ul = line.match(/^[-*]\s+(.*)$/);
    if (ul) {
      if (inList !== 'ul') { closeList(); htmlParts.push('<ul>'); inList = 'ul'; }
      htmlParts.push(`<li>${inline(ul[1])}</li>`);
      continue;
    }
    const ol = line.match(/^\d+\.\s+(.*)$/);
    if (ol) {
      if (inList !== 'ol') { closeList(); htmlParts.push('<ol>'); inList = 'ol'; }
      htmlParts.push(`<li>${inline(ol[1])}</li>`);
      continue;
    }
    closeList();
    htmlParts.push(`<p>${inline(line)}</p>`);
  }
  closeList(); closeQuote();
  return htmlParts.join('\n');
}

function estimateReadMinutes(markdown) {
  const words = (markdown || '').trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1, Math.ceil(words / 200));
}
function fmtDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function pageShell({ title, metaDescription, canonicalPath, ogImage, jsonLd, bodyHtml, extraHead = '' }) {
  const canonicalUrl = `${SITE_URL}${canonicalPath}`;
  const image = ogImage || `${SITE_URL}/og-default.png`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<link rel="icon" href="/favicon.ico" sizes="any">
<link rel="icon" type="image/png" sizes="32x32" href="/favicon-32.png">
<link rel="icon" type="image/png" sizes="16x16" href="/favicon-16.png">
<link rel="icon" type="image/png" sizes="48x48" href="/favicon-48.png">
<link rel="icon" type="image/png" sizes="96x96" href="/favicon-96.png">
<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="viewport" content="width=device-width, initial-scale=1.0">
<title>${escapeHtml(title)}</title>
<meta name="description" content="${escapeHtml(metaDescription)}">
<link rel="canonical" href="${canonicalUrl}">
<meta name="robots" content="index, follow">

<meta property="og:type" content="article">
<meta property="og:title" content="${escapeHtml(title)}">
<meta property="og:description" content="${escapeHtml(metaDescription)}">
<meta property="og:url" content="${canonicalUrl}">
<meta property="og:image" content="${escapeHtml(image)}">
<meta property="og:site_name" content="ComplianceNG">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${escapeHtml(title)}">
<meta name="twitter:description" content="${escapeHtml(metaDescription)}">
<meta name="twitter:image" content="${escapeHtml(image)}">

<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<script type="application/ld+json">${JSON.stringify(jsonLd)}</script>
${extraHead}
<style>
@import url('https://fonts.googleapis.com/css2?family=Syne:wght@700;800&family=Inter:wght@400;500;600;700&display=swap');
:root {
  --ink: #0E1A14; --forest: #0D5C3A; --green: #1A8C58; --lime: #C6F135; --lime-dim: #E8F9A0;
  --paper: #F5F3EE; --white: #FFFFFF; --muted: #5A6B62; --border: #DEDCD3;
  --radius: 16px; --radius-sm: 10px; --shadow: 0 2px 12px rgba(14,26,20,.08);
}
* { margin:0; padding:0; box-sizing:border-box; }
html { scroll-behavior: smooth; }
body { font-family:'Inter',sans-serif; background:var(--paper); color:var(--ink); line-height:1.6; }
h1,h2,h3,h4 { font-family:'Syne',sans-serif; line-height:1.25; }
a { color: var(--forest); }
img { max-width: 100%; height: auto; border-radius: var(--radius-sm); }
hr { border: none; border-top: 1px solid var(--border); margin: 2em 0; }

.nav { background:var(--white); border-bottom:1px solid var(--border); position:sticky; top:0; z-index:10; }
.nav-inner { max-width:900px; margin:0 auto; padding:16px 24px; display:flex; align-items:center; justify-content:space-between; flex-wrap: wrap; gap: 10px; }
.nav-logo { font-family:'Syne',sans-serif; font-size:19px; font-weight:800; color:var(--forest); text-decoration:none; }
.nav-links { display:flex; gap:22px; align-items:center; }
.nav-links a { font-size:13.5px; font-weight:600; color:var(--muted); text-decoration:none; white-space: nowrap; }
.nav-links a:hover { color:var(--forest); }
.nav-links .nav-cta { background:var(--forest); color:var(--white); padding:9px 18px; border-radius:50px; font-weight:700; }
.nav-links .nav-cta:hover { background:var(--green); }
@media (max-width: 480px) {
  .nav-links { gap: 14px; }
  .nav-links .nav-secondary { display: none; }
}

.wrap { max-width:760px; margin:0 auto; padding:40px 24px 80px; }
.breadcrumb { font-size:12.5px; color:var(--muted); margin-bottom:20px; }
.breadcrumb a { color:var(--muted); text-decoration:none; }
.breadcrumb a:hover { color:var(--forest); text-decoration:underline; }

.footer { background: var(--ink); color: #B8C4BC; padding: 40px 24px; margin-top: 60px; }
.footer-inner { max-width:900px; margin:0 auto; text-align:center; font-size:13px; }
.footer-inner a { color: var(--lime-dim); text-decoration:none; }
</style>
</head>
<body>
<div class="nav">
  <div class="nav-inner">
    <a class="nav-logo" href="/">ComplianceNG</a>
    <div class="nav-links">
      <a href="/blog">Blog</a>
      <a href="/track-application.html" class="nav-secondary">Track Application</a>
      <a class="nav-cta" href="/">Get Started</a>
    </div>
  </div>
</div>
<div class="wrap">
${bodyHtml}
</div>
<div class="footer">
  <div class="footer-inner">
    &copy; ${new Date().getFullYear()} ComplianceNG. Nigeria's one-stop platform for business, travel, vehicle and personal compliance.<br>
    <a href="/privacy-policy.html">Privacy Policy</a> &middot; <a href="https://wa.me/2347047381886">WhatsApp Us</a>
  </div>
</div>
</body>
</html>`;
}

// ── MODE: post (formerly blog-post.js) ─────────────────────────────────

async function fetchPostBySlug(slug) {
  const formula = `AND({Slug}='${esc(slug)}', {Status}='Published')`;
  const res = await airtableGet('Blog Posts', `filterByFormula=${encodeURIComponent(formula)}&maxRecords=1`);
  return res.body?.records?.[0] || null;
}
async function fetchRelatedPosts(category, excludeSlug) {
  const formula = `AND({Status}='Published', {Category}='${esc(category)}', NOT({Slug}='${esc(excludeSlug)}'))`;
  const res = await airtableGet('Blog Posts', `filterByFormula=${encodeURIComponent(formula)}&maxRecords=3&sort[0][field]=Published Date&sort[0][direction]=desc`);
  return res.body?.records || [];
}
function render404() {
  return pageShell({
    title: 'Article Not Found | ComplianceNG Blog',
    metaDescription: "The article you're looking for doesn't exist or may have been moved.",
    canonicalPath: '/blog',
    jsonLd: { '@context': 'https://schema.org', '@type': 'WebPage', name: 'Article Not Found' },
    bodyHtml: `
      <div style="text-align:center; padding: 60px 0;">
        <div style="font-size:40px; margin-bottom:12px;">🔍</div>
        <h1 style="font-size:1.6rem; margin-bottom:10px;">Article not found</h1>
        <p style="color:var(--muted); margin-bottom:24px;">This article may have been moved, unpublished, or the link is incorrect.</p>
        <a href="/blog" style="display:inline-block; background:var(--forest); color:var(--white); padding:12px 24px; border-radius:50px; font-weight:700; text-decoration:none; font-family:'Syne',sans-serif;">Browse all articles</a>
      </div>`
  });
}
function renderPost(record, related) {
  const f = record.fields;
  const title = f['Meta Title'] || f['Title'] || 'ComplianceNG Blog';
  const excerpt = f['Excerpt'] || '';
  const contentMd = f['Content'] || '';
  const category = f['Category'] || '';
  const relatedCategoryKey = f['Related Category Key'] || '';
  const author = f['Author'] || 'ComplianceNG Team';
  const publishedDate = f['Published Date'] || record.createdTime;
  const featuredImage = f['Featured Image']?.[0]?.url || null;
  const readMin = estimateReadMinutes(contentMd);
  const slug = f['Slug'];

  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'Article',
    headline: f['Title'], description: excerpt,
    image: featuredImage ? [featuredImage] : undefined,
    datePublished: publishedDate, dateModified: f['Updated Date'] || publishedDate,
    author: { '@type': 'Organization', name: author },
    publisher: { '@type': 'Organization', name: 'ComplianceNG', logo: { '@type': 'ImageObject', url: `${SITE_URL}/favicon.png` } },
    mainEntityOfPage: { '@type': 'WebPage', '@id': `${SITE_URL}/blog/${slug}` }
  };

  const ctaHtml = relatedCategoryKey ? `
    <div style="background: var(--forest); color: var(--white); border-radius: var(--radius); padding: 28px; margin: 40px 0; text-align:center;">
      <div style="font-family:'Syne',sans-serif; font-size:19px; font-weight:800; margin-bottom:8px;">Need help with this?</div>
      <p style="color: var(--lime-dim); font-size:14px; margin-bottom:18px;">ComplianceNG can handle it for you, start to finish — no queues, no guesswork.</p>
      <a href="/app.html?category=${encodeURIComponent(relatedCategoryKey)}" style="display:inline-block; background:var(--lime); color:var(--forest); padding:13px 26px; border-radius:50px; font-weight:800; text-decoration:none; font-family:'Syne',sans-serif;">Get Started →</a>
    </div>` : '';

  const relatedHtml = related.length ? `
    <div style="margin-top:50px; padding-top:30px; border-top:1px solid var(--border);">
      <h3 style="font-size:1.2rem; margin-bottom:18px;">Related Articles</h3>
      <div style="display:grid; gap:14px;">
        ${related.map(r => {
          const rImg = r.fields['Featured Image']?.[0]?.url;
          const rThumb = rImg
            ? `<img src="${escapeHtml(rImg)}" alt="${escapeHtml(r.fields['Title'])}" style="width:64px; height:64px; object-fit:cover; border-radius:8px; flex-shrink:0;">`
            : `<div style="width:64px; height:64px; border-radius:8px; flex-shrink:0; background:linear-gradient(135deg, var(--forest), var(--green));"></div>`;
          return `
          <a href="/blog/${r.fields['Slug']}" style="display:flex; gap:14px; align-items:center; background:var(--white); border:1.5px solid var(--border); border-radius:var(--radius-sm); padding:14px 16px; text-decoration:none; color:var(--ink);">
            ${rThumb}
            <div style="min-width:0;">
              <div style="font-weight:700; font-size:14.5px; margin-bottom:4px;">${escapeHtml(r.fields['Title'])}</div>
              <div style="font-size:12.5px; color:var(--muted);">${escapeHtml(r.fields['Excerpt'] || '')}</div>
            </div>
          </a>`;
        }).join('')}
      </div>
    </div>` : '';

  const bodyHtml = `
    <div class="breadcrumb"><a href="/">Home</a> &rsaquo; <a href="/blog">Blog</a> ${category ? `&rsaquo; <a href="/blog?category=${encodeURIComponent(category)}">${escapeHtml(category)}</a>` : ''} &rsaquo; ${escapeHtml(f['Title'])}</div>
    ${category ? `<div style="display:inline-block; background:var(--lime-dim); color:var(--forest); font-size:11.5px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; padding:5px 12px; border-radius:20px; margin-bottom:14px;">${escapeHtml(category)}</div>` : ''}
    <h1 style="font-size:clamp(1.7rem,4.5vw,2.3rem); font-weight:800; margin-bottom:14px;">${escapeHtml(f['Title'])}</h1>
    <div style="display:flex; gap:14px; flex-wrap:wrap; font-size:13px; color:var(--muted); margin-bottom:24px;">
      <span>By ${escapeHtml(author)}</span><span>&middot;</span><span>${fmtDate(publishedDate)}</span><span>&middot;</span><span>${readMin} min read</span>
    </div>
    ${featuredImage ? `<img src="${escapeHtml(featuredImage)}" alt="${escapeHtml(f['Title'])}" style="width:100%; margin-bottom:28px;">` : ''}
    <article style="font-size:15.5px; color:#333;">
      ${renderMarkdown(contentMd).replace(/<h(\d)>/g, (m, n) => `<h${Math.min(4, Number(n))} style="margin-top:1.6em; margin-bottom:.5em;">`).replace(/<p>/g, '<p style="margin-bottom:1.1em;">').replace(/<li>/g, '<li style="margin-bottom:.4em; margin-left:1.2em;">')}
    </article>
    ${ctaHtml}
    ${relatedHtml}
  `;

  return pageShell({
    title: `${title} | ComplianceNG Blog`, metaDescription: excerpt,
    canonicalPath: `/blog/${slug}`, ogImage: featuredImage, jsonLd, bodyHtml
  });
}
async function handlePost(req, res) {
  const slug = (req.query.slug || '').toString().trim();
  if (!slug) { res.status(404); res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.send(render404()); }
  const record = await fetchPostBySlug(slug);
  if (!record) { res.status(404); res.setHeader('Content-Type', 'text/html; charset=utf-8'); return res.send(render404()); }
  const related = await fetchRelatedPosts(record.fields['Category'], slug);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(renderPost(record, related));
}

// ── MODE: index (formerly blog-index.js) ────────────────────────────────

const PAGE_SIZE = 12;
async function fetchPublishedPosts(category) {
  const formula = category ? `AND({Status}='Published', {Category}='${esc(category)}')` : `{Status}='Published'`;
  const res = await airtableGet('Blog Posts', `filterByFormula=${encodeURIComponent(formula)}&maxRecords=200&sort[0][field]=Published Date&sort[0][direction]=desc`);
  return res.body?.records || [];
}
async function fetchCategories() {
  const all = await fetchPublishedPosts(null);
  const counts = {};
  all.forEach(r => { const c = r.fields['Category']; if (c) counts[c] = (counts[c] || 0) + 1; });
  return { all, counts };
}
function renderIndex({ posts, allCount, category, page, totalPages, categoryCounts }) {
  const cards = posts.map(r => {
    const f = r.fields;
    const img = f['Featured Image']?.[0]?.url;
    const thumbHtml = img
      ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(f['Title'])}" style="width:100%; height:160px; object-fit:cover; display:block;">`
      : `<div style="width:100%; height:160px; background:linear-gradient(135deg, var(--forest), var(--green)); display:flex; align-items:center; justify-content:center; padding:0 20px; text-align:center;">
           <span style="font-family:'Syne',sans-serif; font-weight:800; font-size:14.5px; color:var(--lime-dim); line-height:1.3;">${escapeHtml(f['Category'] || 'ComplianceNG')}</span>
         </div>`;
    return `
      <a href="/blog/${f['Slug']}" style="display:block; background:var(--white); border:1.5px solid var(--border); border-radius:var(--radius); overflow:hidden; text-decoration:none; color:var(--ink); transition:box-shadow .15s, transform .15s;" onmouseover="this.style.boxShadow='var(--shadow)'; this.style.transform='translateY(-2px)'" onmouseout="this.style.boxShadow=''; this.style.transform=''">
        ${thumbHtml}
        <div style="padding:18px;">
          ${f['Category'] ? `<div style="font-size:11px; font-weight:700; letter-spacing:.04em; text-transform:uppercase; color:var(--forest); margin-bottom:6px;">${escapeHtml(f['Category'])}</div>` : ''}
          <div style="font-family:'Syne',sans-serif; font-weight:800; font-size:16px; margin-bottom:6px; line-height:1.3;">${escapeHtml(f['Title'])}</div>
          <div style="font-size:13px; color:var(--muted); line-height:1.5; margin-bottom:10px;">${escapeHtml(f['Excerpt'] || '')}</div>
          <div style="font-size:12px; color:var(--muted);">${fmtDate(f['Published Date'] || r.createdTime)}</div>
        </div>
      </a>`;
  }).join('');

  const categoryPills = Object.keys(categoryCounts).sort().map(c => `
    <a href="/blog?category=${encodeURIComponent(c)}" style="display:inline-block; padding:7px 16px; border-radius:20px; font-size:12.5px; font-weight:600; text-decoration:none; margin:0 8px 8px 0; ${c === category ? 'background:var(--forest); color:var(--white);' : 'background:var(--white); color:var(--muted); border:1px solid var(--border);'}">${escapeHtml(c)} (${categoryCounts[c]})</a>
  `).join('');
  const allPill = `<a href="/blog" style="display:inline-block; padding:7px 16px; border-radius:20px; font-size:12.5px; font-weight:600; text-decoration:none; margin:0 8px 8px 0; ${!category ? 'background:var(--forest); color:var(--white);' : 'background:var(--white); color:var(--muted); border:1px solid var(--border);'}">All (${allCount})</a>`;
  const paginationHtml = totalPages > 1 ? `
    <div style="display:flex; justify-content:center; gap:8px; margin-top:36px;">
      ${Array.from({ length: totalPages }, (_, i) => i + 1).map(p => `
        <a href="/blog?${category ? `category=${encodeURIComponent(category)}&` : ''}page=${p}" style="width:36px; height:36px; display:flex; align-items:center; justify-content:center; border-radius:50%; text-decoration:none; font-size:13px; font-weight:700; ${p === page ? 'background:var(--forest); color:var(--white);' : 'background:var(--white); color:var(--ink); border:1px solid var(--border);'}">${p}</a>
      `).join('')}
    </div>` : '';
  const emptyState = !posts.length ? `
    <div style="text-align:center; padding:60px 0; color:var(--muted);">
      <div style="font-size:32px; margin-bottom:10px;">📝</div>
      No articles in this category yet — check back soon.
    </div>` : '';

  const bodyHtml = `
    <div style="text-align:center; margin-bottom:32px;">
      <span style="display:inline-block; font-size:11.5px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; color:var(--forest); background:var(--lime-dim); padding:6px 14px; border-radius:20px; margin-bottom:16px;">ComplianceNG Blog</span>
      <h1 style="font-size:clamp(1.8rem,5vw,2.5rem); font-weight:800; margin-bottom:12px;">Nigeria Compliance, Explained</h1>
      <p style="color:var(--muted); font-size:15px; max-width:480px; margin:0 auto;">Straightforward guides on business registration, taxes, NGOs, immigration, and everything else Nigerians need to get right, legally.</p>
    </div>
    <div style="text-align:center; margin-bottom:32px;">${allPill}${categoryPills}</div>
    <div style="display:grid; grid-template-columns:repeat(auto-fill, minmax(260px, 1fr)); gap:20px;">${cards}</div>
    ${emptyState}
    ${paginationHtml}
  `;

  const jsonLd = {
    '@context': 'https://schema.org', '@type': 'Blog', name: 'ComplianceNG Blog', url: `${SITE_URL}/blog`,
    blogPost: posts.slice(0, 10).map(r => ({ '@type': 'BlogPosting', headline: r.fields['Title'], url: `${SITE_URL}/blog/${r.fields['Slug']}` }))
  };

  return pageShell({
    title: category ? `${category} Articles | ComplianceNG Blog` : 'Blog | ComplianceNG — Nigeria Compliance, Explained',
    metaDescription: category
      ? `Guides and articles about ${category.toLowerCase()} in Nigeria — from ComplianceNG.`
      : "Practical guides on Nigerian business registration, tax, NGO/non-profit setup, immigration, vehicle documents, and more — from ComplianceNG, Nigeria's one-stop compliance platform.",
    canonicalPath: category ? `/blog?category=${encodeURIComponent(category)}` : '/blog',
    jsonLd, bodyHtml
  });
}
async function handleIndex(req, res) {
  const category = (req.query.category || '').toString().trim() || null;
  const page = Math.max(1, parseInt(req.query.page) || 1);
  const { all, counts } = await fetchCategories();
  const filtered = category ? all.filter(r => r.fields['Category'] === category) : all;
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const pageItems = filtered.slice((page - 1) * PAGE_SIZE, page * PAGE_SIZE);
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=1800, stale-while-revalidate=86400');
  return res.status(200).send(renderIndex({ posts: pageItems, allCount: all.length, category, page, totalPages, categoryCounts: counts }));
}

// ── MODE: sitemap (formerly blog-sitemap.js) ─────────────────────────────

async function handleSitemap(req, res) {
  const result = await airtableGet('Blog Posts', `filterByFormula=${encodeURIComponent(`{Status}='Published'`)}&maxRecords=500&sort[0][field]=Published Date&sort[0][direction]=desc`);
  const posts = result.body?.records || [];
  const urls = [
    { loc: `${SITE_URL}/blog`, changefreq: 'daily', priority: '0.8' },
    ...posts.map(r => ({
      loc: `${SITE_URL}/blog/${r.fields['Slug']}`,
      lastmod: (r.fields['Updated Date'] || r.fields['Published Date'] || r.createdTime || '').slice(0, 10),
      changefreq: 'monthly', priority: '0.7'
    }))
  ];
  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls.map(u => `  <url>
    <loc>${u.loc}</loc>
    ${u.lastmod ? `<lastmod>${u.lastmod}</lastmod>` : ''}
    <changefreq>${u.changefreq}</changefreq>
    <priority>${u.priority}</priority>
  </url>`).join('\n')}
</urlset>`;
  res.setHeader('Content-Type', 'application/xml; charset=utf-8');
  res.setHeader('Cache-Control', 's-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).send(xml);
}

// ── ENTRY POINT ───────────────────────────────────────────────────────

module.exports = async (req, res) => {
  if (req.method !== 'GET') return res.status(405).send('Method not allowed');
  if (!process.env.AIRTABLE_KEY || !process.env.AIRTABLE_BASE) return res.status(500).send('Server is not configured');

  const mode = (req.query.mode || 'index').toString();
  try {
    if (mode === 'post') return await handlePost(req, res);
    if (mode === 'sitemap') return await handleSitemap(req, res);
    return await handleIndex(req, res);
  } catch (e) {
    res.status(500);
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    return res.send(`<pre>Something went wrong: ${escapeHtml(e.message)}</pre>`);
  }
};
