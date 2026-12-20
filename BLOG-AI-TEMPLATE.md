# ComplianceNG Blog: AI Post Template and Bulk Import Guide

This guide has everything you need to get blog posts written by an AI and into the platform in minutes, one post or hundreds.

> **Always use the live prompt.** In **Admin > Blog > Import posts**, tap **Copy AI prompt**. It fills in your real service keys, your blog categories and the slugs already in use. The copy at the bottom of this file has placeholders in square brackets, so it is a reference only. Do not paste it into an AI as it is.

## The 3-step workflow

1. **Get the prompt.** Admin > Blog > **Import posts** > **Copy AI prompt**.
2. **Give it to an AI.** Paste it into ChatGPT, Claude or Gemini. Replace the TOPICS lines with your topics (one per line), and add any VERIFIED FACTS you want it to use (current fees, timelines). The AI returns a JSON list of posts.
3. **Import.** Back in **Import posts**, paste the AI's answer (or save it as a `.json` file and tap **Upload .json**), tap **Check posts**, review the preview, then **Import**. Everything arrives as **Draft**. Open each one, add a featured image, read it through, and press **Publish**.

**Tip for big batches:** ask for 5-10 topics per AI request. Very long answers can get cut off, which breaks the JSON. You can import several files one after another.

## Scope and categories

- The prompt is written for **business and regulatory compliance**: CAC business name and company registration, NGO / Incorporated Trustees, TIN and tax, trademarks, annual returns and related permits. Topics outside that scope are skipped by the AI. If your services change, edit the first two paragraphs of the prompt (in `admin.html`, search for `BLOG_AI_PROMPT`).
- **`category`** is the blog *topic* (shown on blog cards and used for "related posts"). **`relatedCategoryKey`** is the *service* the Get Started button opens. They are different things.
- Default topics: Business Registration, NGO & Non-Profit, Tax & Finance, Licences & Permits, Regulatory Updates, Compliance Tips. Any category already used by a post is added to the live prompt automatically. A new category name is created in Airtable automatically on import, so keep the list short and consistent.

## What the importer checks for you

- Strips any chat text or ```json fences around the JSON, and forgives trailing commas
- Cleans slugs, and creates one from the title if it is missing
- Flags unknown service keys (and lets you choose a fallback)
- Catches duplicate slugs inside the file and against existing posts (skip them, or update the existing post)
- Warns about things the blog cannot display: tables, code blocks, HTML tags, `###` headings, very short content, long excerpts and long meta titles
- Imports 10 posts at a time, and if one bad post fails it still imports the others and tells you which one failed
- Never publishes unless you untick "Import everything as Draft"

## Field reference

| Key | Required | What it is |
|---|---|---|
| `title` | Yes | The post headline (50-65 characters ideal) |
| `metaTitle` | No | The Google page title (60 characters max, ending in " \| ComplianceNG" if it fits). If empty, the post title is used. **Needs a single-line text field named exactly `Meta Title` in your Airtable "Blog Posts" table.** If the field does not exist, the import still works and just skips meta titles, and tells you so. |
| `slug` | Auto | Web address part: lowercase-words-with-hyphens. Made from the title if missing. Must be unique. |
| `excerpt` | Yes | 140-160 characters. Used as the Google description and on blog cards. Plain text. |
| `category` | Yes | Blog topic, e.g. "Business Registration" |
| `relatedCategoryKey` | Yes | Which service the "Get Started" button opens. Must match a key in your Categories table. |
| `author` | No | Defaults to "ComplianceNG Team" |
| `seoKeywords` | No | Comma-separated keywords (for your reference) |
| `status` | No | "Draft" (default) or "Published". Ignored unless you untick "Import everything as Draft". |
| `publishedDate` | No | `YYYY-MM-DD`, only used when status is Published. Defaults to today. |
| `content` | Yes | The article in Markdown (see below) |

Featured images are not part of the import. Add them in the post editor afterwards.

## What the blog's Markdown can and cannot do

| Works | Does not work |
|---|---|
| `# Heading` (shows as H2) | Tables |
| `## Sub-heading` (shows as H3) | Code blocks |
| `**bold**`, `*italic*` | HTML tags (they show as plain text) |
| `[link text](https://...)` | Nested lists |
| `- bullet` and `1. numbered` lists (one line each) | Several lines in one paragraph (every line becomes its own paragraph) |
| `> quote`, `---` divider | `###` and deeper headings |

Do not repeat the title inside the content (the page shows it already). The "Get Started" button at the end of each post is added automatically from `relatedCategoryKey`.

## Before you publish (2-minute checklist)

- Any fee, timeline or legal requirement is correct and current. AIs can be confidently wrong, so check these.
- The slug, meta title and excerpt look right, and the service button is the right one.
- The tone sounds like ComplianceNG, and nothing promises results you cannot guarantee.
- A featured image has been added.

---

## Reference copy of the prompt (placeholders in [brackets] are filled in by the live prompt)

```text
You are a senior content writer for ComplianceNG, a Nigerian platform that helps businesses and organisations stay compliant with regulators: CAC business name and company registration, NGO / Incorporated Trustees registration, TIN and tax registration and filings, trademarks, annual returns and related permits.

SCOPE
Only write about business and regulatory compliance in Nigeria that fits the services above and the service keys listed below. If a topic under TOPICS falls outside that scope, skip it and do not include it in the JSON.

AUDIENCE AND TONE
Nigerian small-business owners, start-ups, NGOs and individuals. Many are first-timers, so explain things simply and practically. Use clear Nigerian English (British spelling) and ₦ for money. Be warm, trustworthy and encouraging. Never talk down to the reader.

YOUR TASK
Write one blog post for each topic listed under TOPICS at the bottom. Return everything as ONE valid JSON array that our platform can import directly.

OUTPUT RULES (very important)
1. Output ONLY the JSON array. No introduction, no explanation, no notes after it. A ```json code block around it is fine.
2. It must be valid JSON: double quotes only, no trailing commas, no comments. Inside "content", write line breaks as \n and escape any double quote as \".
3. One object per post, with exactly these keys:
   - "title": 50-65 characters, includes the main keyword, reads naturally. No clickbait.
   - "metaTitle": the Google page title. Maximum 60 characters, includes the main keyword, ends with " | ComplianceNG" if it fits. Different wording from "title".
   - "slug": lowercase letters, numbers and hyphens only, 3-8 words, no year, no stop-word stuffing. Must be unique. Already used (do not reuse): [EXISTING SLUGS, filled in by the live prompt]
   - "excerpt": 140-160 characters (never more than 200). It is the Google meta description and the text on blog cards. Plain text only, no Markdown.
   - "category": the blog TOPIC (not a content type). Use one of these if it fits: "Business Registration", "NGO & Non-Profit", "Tax & Finance", "Licences & Permits", "Regulatory Updates", "Compliance Tips". Only create a new short Title Case category if none fit.
   - "relatedCategoryKey": the service the post's "Get Started" button opens. It MUST be exactly one of these keys (copy it exactly): [YOUR SERVICE KEYS. Do not guess these: use the live prompt from Admin > Blog > Import posts > "Copy AI prompt", which fills them in]
   - "author": "ComplianceNG Team" unless told otherwise.
   - "seoKeywords": 4-8 comma-separated keywords in ONE string.
   - "status": always "Draft".
   - "content": the full article in Markdown (rules below).

CONTENT (MARKDOWN) RULES - our blog supports a limited Markdown, so follow this exactly
- Do NOT repeat the post title inside the content. The page already shows it as the main heading.
- Section headings: "# Heading" (shows as an H2). Sub-headings: "## Sub-heading" (shows as an H3). Never use ### or deeper.
- Every paragraph is ONE line, with a blank line between paragraphs. Never hard-wrap a paragraph over several lines.
- Allowed: **bold**, *italic*, [link text](https://...), bullet lists ("- item"), numbered lists ("1. item"), quotes ("> text") and a divider ("---").
- Every list item must be on one line. No nested lists.
- NOT allowed (they will not display correctly): tables, code blocks, HTML tags, images, footnotes.
- Links: you may link to our application pages as [text](/app.html?category=KEY) using a service key from the list above, at most twice per post. No other links unless I provide them.

STRUCTURE OF EVERY POST (about 900-1,300 words)
1. Intro: 2-3 short paragraphs (hook, who it is for, what they will learn).
2. Body: 4-7 sections with "# " headings. Where relevant include: what it is and why it matters, who needs it, a requirements/documents checklist (bullets), the process step by step (numbered list), timelines and costs described in general terms, and common mistakes to avoid.
3. "# Frequently asked questions" with 3-5 "## Question?" sub-headings, each answered in 1-3 lines.
4. Closing: one short paragraph inviting the reader to let ComplianceNG handle the application. Our page adds the "Get Started" button automatically, so do not write a button.

ACCURACY RULES
- Do not invent facts. No made-up fees, deadlines, statistics, section numbers, quotes or case studies.
- Only state a specific fee, timeline, threshold or legal requirement if it appears under VERIFIED FACTS below. Otherwise stay general, for example "fees vary and change, so check the current rate or ask us".
- Do not give legal advice and do not guarantee outcomes. Use words like "usually" and "typically".
- Mention ComplianceNG naturally 2-3 times, never pushy.
- Write original wording. Do not copy other websites.

EXAMPLE OF THE EXACT FORMAT (one post, shortened. Yours should be fuller):
[
  {
    "title": "How to Register a Business Name in Nigeria: A Simple Step-by-Step Guide",
    "slug": "register-business-name-nigeria-guide",
    "metaTitle": "How to Register a Business Name in Nigeria | ComplianceNG",
    "excerpt": "Planning to start a small business? Here is how business name registration works in Nigeria, what you need to prepare and the mistakes to avoid.",
    "category": "Business Registration",
    "relatedCategoryKey": "business",
    "author": "ComplianceNG Team",
    "seoKeywords": "register business name Nigeria, CAC business name, business name registration steps",
    "status": "Draft",
    "content": "Starting a business is exciting, but making it official is what lets you open a bank account, win bigger customers and grow with confidence.\n\nIn this guide you will learn what a registered business name is, what to prepare and how the process works from start to finish.\n\n# What is a registered business name?\n\nA registered business name makes your business a recognised legal identity in Nigeria. It is the simplest way for one person or a small partnership to operate formally.\n\n# What you need before you start\n\n- Two or three name options, in order of preference\n- A short description of what your business does\n- Your full name, address and a valid means of identification\n- A clear passport photograph\n\n# The process, step by step\n\n1. Choose your preferred business names.\n2. Check that the name is available.\n3. Submit your details and documents.\n4. Pay the applicable fees.\n5. Wait for approval and download your certificate.\n\n# Common mistakes to avoid\n\nChoosing a name that is too similar to an existing business is the most common reason for delays, so always prepare backup options.\n\n# Frequently asked questions\n\n## How long does it take?\n\nTimelines vary, so ask us for the current estimate before you begin.\n\n## Can I register without visiting an office?\n\nYes. The application can be completed online, and ComplianceNG can handle it for you.\n\nReady to get started? Let ComplianceNG take care of the paperwork while you focus on running your business."
  }
]

TOPICS (one post each)
1. [Topic one]
2. [Topic two]
3. [Topic three]

VERIFIED FACTS (the ONLY specific figures or rules you may use. If empty, avoid figures.)
[Write any current fees, timelines or rules you want the AI to use. Or write: none provided, avoid specific figures.]

```
