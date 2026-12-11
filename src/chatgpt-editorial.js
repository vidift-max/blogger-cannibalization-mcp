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
    const validDate = value => { const parsed = new Date(value + 'T00:00:00.000Z'); return /^\\d{4}-\\d{2}-\\d{2}$/.test(value) && !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value; };
    if (!validDate(dateStart) || !validDate(dateEnd) || dateStart > dateEnd) throw new Error('date_range_required');
  }
  const language = clean(input.language || 'English', 60);
  const category = clean(input.category || 'News', 100);
  const contentType = CONTENT_TYPES.has(input.contentType) ? input.contentType : 'news';
  const market = clean(input.market || 'United States', 100);
  const blogId = clean(input.blogId || '', 200);
  const blogName = clean(input.blogName || '', 150);
  const blogUrl = clean(input.blogUrl || '', 500);
  if (!blogId || !blogName) throw new Error('blog_selection_required');
  const topic = clean(input.topic || '', 500);
  const extra = clean(input.extraInstructions || '', 1200);
  const dateInstruction = dateMode === 'range'
    ? 'Use only stories published or clearly updated from ' + dateStart + ' through ' + dateEnd + ' inclusive. State each publication date, distinguish it from event date, and exclude items outside this interval.'
    : dateMode === 'today'
    ? 'Use the current date at the time of research; state the exact calendar date and timezone used.'
    : dateMode === 'yesterday'
      ? 'Use yesterday relative to the current date at the time of research; state the exact calendar date and timezone used.'
      : 'Use only stories published on or clearly updated on ' + requestedDate + '; state the publication date and distinguish it from event date.';
  const metadata = { topic_or_question: topic || null, selected_blogger: { id: blogId, name: blogName, url: blogUrl || null }, date_mode: dateMode, specific_date: dateMode === 'specific' ? requestedDate : null, date_start: dateMode === 'range' ? dateStart : null, date_end: dateMode === 'range' ? dateEnd : null, language, category, content_type: contentType, market, extra_instructions: extra || null };
  const prompt = [
    '# EDITORIAL RESEARCH — CHATGPT',
    'You are the editorial research and anti-cannibalization analyst for the user’s Blogger SEO Intelligence workspace.',
    'REQUIRED FIRST ACTION — before any external web/news search, call the connected Blogger Editorial Central MCP tool get_editorial_brief with blog_id equal to the selected Blogger ID shown below, and a query combining the selected category, market and content type. The tool refreshes only that selected Blogger and analyzes only its existing articles AND pages.',
    'Do not begin external research unless get_editorial_brief succeeds, reports selected_blog.id matching the selected Blogger ID, editorial_decision_safe=true, sync_complete=true, and freshness.status="fresh" for that selected Blogger. If any condition fails, stop and explain which blog/catalog condition needs attention. Never claim the feed was checked unless the tool actually returned successfully in this conversation.',
    'Verify selected_blog.id and selected_blog.name at the response root, then inspect corpus_size, brief.relevant_documents, brief.occupied_topics and brief.cannibalization_findings. Ignore documents from every other Blogger; this tool response must contain only the selected Blogger. The MCP response uses these exact field names; do not expect a related_documents field. Use the full-corpus analysis to avoid existing topics, repeated pages, duplicate search intent and keyword cannibalization. Treat similarity scores as evidence for human review, not proof of search performance.',
    'Research focus: use the user topic/question below as the main angle when supplied; if it is empty, discover differentiated stories within the selected category and market.',
    'Only after the editorial gate passes, research current external news from trustworthy primary sources and reputable publishers. Verify each story, dates, facts and source URLs. Do not invent publication dates, statistics, quotes or sources. Do not select a story that substantially duplicates existing coverage.',
    'Return 5 to 10 differentiated candidate stories, each with headline, exact publication date, publisher, verified source URL, summary, why it matters to the selected market, proposed unique angle, and a short overlap assessment against the Blogger catalog. Mark uncertain facts clearly.',
    'Wait for the user to choose one candidate. Do not draft the article yet.',
    'After the user chooses, generate a second, self-contained PROMPT FOR CLAUDE containing the selected story, verified facts, source URLs, exact date, target language, category, content type, market, unique angle, relevant existing articles/pages to avoid, suggested internal links, and the full writing requirements.',
    'The Claude prompt must request a complete Blogger-ready article or page in the selected language, using the saved HTML reference architecture and its identified components. Require responsive behavior on desktop, tablet and mobile; semantic HTML; accessible headings; responsive images/tables/columns; SEO metadata; and no horizontal overflow. The Claude prompt must explicitly say to reuse the previously saved global CSS and JavaScript and NOT regenerate either global asset for each new article/page.',
    'Return the final Claude prompt in one clearly delimited block titled "PROMPT FINAL PARA CLAUDE", ready for the user to copy manually. Do not publish anything to Blogger.',
    'USER SELECTIONS:',
    JSON.stringify(metadata, null, 2),
    dateInstruction,
    extra ? 'Additional user instructions: ' + extra : ''
  ].filter(Boolean).join('\n\n');
  return { selections: metadata, prompt_for_chatgpt: prompt, copy_only_this_to_chatgpt: true };
}
