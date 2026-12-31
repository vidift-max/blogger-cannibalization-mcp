const DATE_MODES = new Set(['today', 'yesterday', 'specific', 'range']);
const CONTENT_TYPES = new Set(['news', 'analysis', 'report', 'guide', 'explainer', 'review']);
const clean = (value, max = 160) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);

export function buildChatGptEditorialPrompt(input = {}) {
  const dateMode = DATE_MODES.has(input.dateMode) ? input.dateMode : 'today';
  const requestedDate = clean(input.date, 10);
  const dateStart = clean(input.dateStart, 10);
  const dateEnd = clean(input.dateEnd, 10);
  if (dateMode === 'specific') {
    const parsedDate = new Date(requestedDate + 'T00:00:00.000Z');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(requestedDate) ||
        Number.isNaN(parsedDate.getTime()) ||
        parsedDate.toISOString().slice(0, 10) !== requestedDate) {
      throw new Error('specific_date_required');
    }
  }
  if (dateMode === 'range') {
    const validDate = value => { const parsed = new Date(value + 'T00:00:00.000Z'); return /^\d{4}-\d{2}-\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value; };
    if (!validDate(dateStart) || !validDate(dateEnd) || dateStart > dateEnd) throw new Error('date_range_required');
  }
  const language = clean(input.language || 'English', 60);
  const category = clean(input.category || 'News', 100);
  const contentType = CONTENT_TYPES.has(input.contentType) ? input.contentType : 'news';
  const intelligenceMode = input.intelligenceMode === 'advanced' ? 'advanced' : 'standard';
  const editorialContentType = ['article','page'].includes(input.editorialContentType) ? input.editorialContentType : 'article';
  const market = clean(input.market || 'United States', 100);
  const imagePlan = input.imagePlan === 'hero-inline' ? 'hero-inline' : 'hero';
  const architectureVersion = clean(input.architectureVersion || '', 40);
  const architectureOutline = String(input.architectureOutline || '').replace(/\\r/g, '').slice(0, 6000);
  const architectureInventory = input.architectureInventory && typeof input.architectureInventory === 'object'
    ? JSON.stringify(input.architectureInventory).slice(0, 5000) : '{}';
  const blogName = clean(input.blogName || '', 150);
  const blogUrl = clean(input.blogUrl || '', 500);
  if (!blogName) throw new Error('blog_selection_required');
  const topic = clean(input.topic || '', 500);
  const extra = clean(input.extraInstructions || '', 1200);
  const dateInstruction = dateMode === 'range'
    ? 'Use only stories published or clearly updated from ' + dateStart + ' through ' + dateEnd + ' inclusive. State each publication date, distinguish it from event date, and exclude items outside this interval.'
    : dateMode === 'today'
    ? 'Use the current date at the time of research; state the exact calendar date and timezone used.'
    : dateMode === 'yesterday'
      ? 'Use yesterday relative to the current date at the time of research; state the exact calendar date and timezone used.'
      : 'Use only stories published on or clearly updated on ' + requestedDate + '; state the publication date and distinguish it from event date.';
  const metadata = { topic_or_question: topic || null, selected_blogger: { name: blogName, url: blogUrl || null }, date_mode: dateMode, specific_date: dateMode === 'specific' ? requestedDate : null, date_start: dateMode === 'range' ? dateStart : null, date_end: dateMode === 'range' ? dateEnd : null, language, category, content_type: contentType, market, image_plan: imagePlan, architecture_version: architectureVersion || null, extra_instructions: extra || null, intelligence_mode: intelligenceMode, editorial_content_type: editorialContentType };
  const prompt = [
    '# EDITORIAL RESEARCH — CHATGPT',
    'You are the editorial research and anti-cannibalization analyst for the user’s Blogger SEO Intelligence workspace.',
    'REQUIRED FIRST ACTION — before any external web/news search, call the connected Blogger Editorial Central MCP tool get_selected_blog_editorial_brief. It accepts a topic string and does NOT accept blog_id. Use a topic combining the supplied subject, selected category, market and content type. The OAuth connection itself is already bound to the single Blogger the owner approved; the tool refreshes and analyzes only articles AND pages from the authorized Blogger.',
    'Do not begin external research unless get_selected_blog_editorial_brief succeeds, reports blog.name matching the authorized Blogger name below, editorial_decision_safe=true, sync_complete=true, and freshness.status="fresh". If any condition fails, stop and explain which blog/catalog condition needs attention. Never claim the feed was checked unless this exact tool actually returned successfully in this conversation.',
    'Before drafting the selected article/page, call get_selected_blog_intelligence with mode="' + intelligenceMode + '" and content_type="' + editorialContentType + '". Keep official rules, good practices, observed patterns and hypotheses separate. If the tool reports unavailable or incomplete inventories, disclose the gap and do not invent knowledge.',
    'If the MCP connection grants editorial:monetization:read and the owner enabled private AdSense assistance for this Blogger, call get_selected_blog_adsense_status before monetization advice. If the scope or consent is unavailable, say so; never infer approval, ad serving or earnings from ad code or site readiness alone.',
    intelligenceMode === 'advanced'
      ? 'ADVANCED MODE: evaluate whether a lightweight interactive resource, JavaScript, animation or other enhancement genuinely benefits this exact article and its readers. First inspect the returned full-catalog, theme and existing-script inventory. Do not duplicate existing features or compete with existing search intent. Do not insert code unless all required inventory and security/license/performance checks are complete.'
      : 'STANDARD MODE: create with normal editorial and SEO intelligence. Do not add new per-article JavaScript or advanced interactive scripts; keep baseline AdSense and safety compliance.',
    'Verify blog.name and blog.url at the response root, then inspect total_documents and brief.relevant_documents, brief.occupied_topics and brief.cannibalization_findings. The MCP response is already scoped to the single Blogger approved in OAuth consent; never ask for a blog_id or attempt to switch blogs through tool arguments. Use the returned articles and pages to avoid existing topics, repeated pages, duplicate search intent and keyword cannibalization. Treat similarity scores as evidence for human review, not proof of search performance.',
    'Research focus: use the user topic/question below as the main angle when supplied; if it is empty, discover differentiated stories within the selected category and market.',
    'Only after the editorial gate passes, research current external news from trustworthy primary sources and reputable publishers. Verify each story, dates, facts and source URLs. Do not invent publication dates, statistics, quotes or sources. Do not select a story that substantially duplicates existing coverage.',
    'Return 5 to 10 differentiated candidate stories, each with headline, exact publication date, publisher, verified source URL, summary, why it matters to the selected market, proposed unique angle, and a short overlap assessment against the Blogger catalog. Mark uncertain facts clearly.',
    'Use the saved HTML architecture supplied below as the authoritative structure for this exact Blogger. Inspect its element outline and inventory. Identify the actual available slots and existing reusable interactions (for example carousel, quiz, tabs, disclosure, timeline, comparison, chart, or other detected components). Do not assume a component exists merely because it is common. Do not replace or duplicate site-wide components. For each relevant interaction, prepare a precise field map: stable component/slot identifier, section_id matching the planned article section, position (before_content or after_content), placement, purpose, titles, labels, texts, dates, values, units, source references, click/hover behavior, details revealed, and fallback text. Only select interactions that genuinely fit the chosen article; if none fit, explicitly return no new interaction. Never invent numbers, dates, trends, losses, gains, causes or sources.',
    'ARCHITECTURE CONTRACT — include the actual saved version, element outline and detected inventory in the Claude prompt. Tell Claude to return the article content and interaction data mapped to those exact slots/identifiers. The platform will perform the final assembly; Claude must not recreate global CSS/JavaScript or invent new component engines.',
    'Wait for the user to choose one candidate. Do not draft the article yet.',
    'After the user chooses, generate a second, self-contained PROMPT FOR CLAUDE containing the selected story, verified facts, source URLs, exact date, target language, category, content type, market, unique angle, relevant existing articles/pages to avoid, suggested internal links, the saved architecture outline and version, the interaction field map, and the full writing requirements.',
    'The Claude prompt must request a complete Blogger-ready article or page in the selected language, using the saved HTML reference architecture and its identified components. Require responsive behavior on desktop, tablet and mobile; semantic HTML; accessible headings; responsive images/tables/columns; SEO metadata; and no horizontal overflow. The Claude prompt must explicitly say to reuse the previously saved global CSS and JavaScript and NOT regenerate either global asset for each new article/page.',
    'IMAGE CREATION IS PART OF THIS CHATGPT RESEARCH STEP. After the user chooses the candidate and before handing off to Claude, use the available image-generation tool to create the actual original image file(s), not merely a written image prompt. Image plan: ' + (imagePlan === 'hero-inline' ? 'create one Hero image and one distinct contextual inline image, but only if the saved architecture has an inline image slot; otherwise create only the Hero and explain why.' : 'create exactly one Hero image for the top of the article/page.') + ' Match the chosen story and the selected Blogger visual identity. Prefer a natural, professional, photo-realistic editorial photograph with clear subject, restrained colors, realistic lighting and no unnecessary effects, text, watermark or copied source imagery. Choose dimensions that remain sharp at the actual display size indicated by the architecture; do not shrink the image merely to meet an arbitrary KB target. Return meaningful ALT text, optional caption, intended slot and a short visual description for each generated file. Do not generate or replace the site-wide logo. The user will download the image file(s) and upload them to the platform; do not embed base64 image bytes in the Claude prompt.',
    'Return the final Claude prompt in one clearly delimited block titled "PROMPT FINAL PARA CLAUDE", ready for the user to copy manually, and deliver the generated image file(s) separately in this same ChatGPT step. Do not publish anything to Blogger.',
    'USER SELECTIONS:',
    JSON.stringify(metadata, null, 2),
    'SAVED HTML ARCHITECTURE OUTLINE (source of truth):\\n' + (architectureOutline || 'No saved architecture outline was supplied. Stop and ask the user to save the HTML model before proposing layout-specific components.'),
    'DETECTED ARCHITECTURE INVENTORY (JSON):\\n' + architectureInventory,
    dateInstruction,
    extra ? 'Additional user instructions: ' + extra : ''
  ].filter(Boolean).join('\n\n');
  return { selections: metadata, prompt_for_chatgpt: prompt, copy_only_this_to_chatgpt: true };
}
