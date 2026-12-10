const DATE_MODES = new Set(['today', 'yesterday', 'specific']);
const CONTENT_TYPES = new Set(['news', 'analysis', 'report', 'guide', 'explainer', 'review']);
const clean = (value, max = 160) => String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);

export function buildChatGptEditorialPrompt(input = {}) {
  const dateMode = DATE_MODES.has(input.dateMode) ? input.dateMode : 'today';
  const requestedDate = clean(input.date, 10);
  if (dateMode === 'specific' && !/^\d{4}-\d{2}-\d{2}$/.test(requestedDate)) {
    throw new Error('specific_date_required');
  }
  const language = clean(input.language || 'English', 60);
  const category = clean(input.category || 'News', 100);
  const contentType = CONTENT_TYPES.has(input.contentType) ? input.contentType : 'news';
  const market = clean(input.market || 'United States', 100);
  const extra = clean(input.extraInstructions || '', 1200);
  const topic = clean(input.topic || '', 500);
  const targetBlog = clean(input.targetBlog || '', 150);
  const targetBlogUrl = clean(input.targetBlogUrl || '', 500);
  const outputType = ['article', 'page'].includes(input.outputType) ? input.outputType : 'article';
  const dateInstruction = dateMode === 'today'
    ? 'Use the current date at the time of research; state the exact calendar date and timezone used.'
    : dateMode === 'yesterday'
      ? 'Use yesterday relative to the current date at the time of research; state the exact calendar date and timezone used.'
      : 'Use only stories published on or clearly updated on ' + requestedDate + '; state the publication date and distinguish it from event date.';
  const metadata = { topic: topic || null, target_blog: targetBlog || null, target_blog_url: targetBlogUrl || null, destination_content_type: outputType, date_mode: dateMode, specific_date: dateMode === 'specific' ? requestedDate : null, language, category, content_type: contentType, market, extra_instructions: extra || null };
  const prompt = [
    '# EDITORIAL RESEARCH — CHATGPT',
    'You are the editorial research and anti-cannibalization analyst for the user’s Blogger SEO Intelligence workspace.',
    'REQUIRED FIRST ACTION — before any external web/news search, call the connected Blogger Editorial Central MCP tool get_editorial_brief with a query combining the selected category, market and content type. This tool refreshes the complete connected Blogger catalog and analyzes existing articles AND pages across all connected blogs.',
    'Do not begin external research unless get_editorial_brief succeeds, reports editorial_decision_safe=true, sync_complete=true, freshness.status="fresh", and all connected blogs were discovered and synchronized. If any condition fails, stop and explain which blog/catalog condition needs attention. Never claim the feed was checked unless the tool actually returned successfully in this conversation.',
    'Review corpus_size and total_blogs at the response root, then inspect brief.relevant_documents, brief.occupied_topics and brief.cannibalization_findings. The MCP response uses these exact field names; do not expect a related_documents field. Use the full-corpus analysis to avoid existing topics, repeated pages, duplicate search intent and keyword cannibalization. Treat similarity scores as evidence for human review, not proof of search performance.',
    'Only after the editorial gate passes, research current external news from trustworthy primary sources and reputable publishers. Verify each story, dates, facts and source URLs. Do not invent publication dates, statistics, quotes or sources. Do not select a story that substantially duplicates existing coverage.',
    'Return 5 to 10 differentiated candidate stories, each with headline, exact publication date, publisher, verified source URL, summary, why it matters to the selected market, proposed unique angle, and a short overlap assessment against the Blogger catalog. Mark uncertain facts clearly.',
    'Wait for the user to choose one candidate. Do not draft the article yet.',
    'After the user chooses, generate a second, self-contained PROMPT FOR CLAUDE containing the selected story, verified facts, source URLs, exact date, target language, category, content type, market, unique angle, relevant existing articles/pages to avoid, suggested internal links, and the full writing requirements.',
    'The Claude prompt must request only the complete editorial content in the selected language as the selected destination type (article or page) and a strict JSON response. The platform, not Claude, owns the saved HTML architecture and automatically distributes the title, headings, paragraphs, images and components into the correct structural slots. Do not send the HTML template, architecture outline, CSS or JavaScript to Claude. Do not ask Claude to design or reconstruct the layout. Do not regenerate global CSS/JavaScript for each article/page.',
    'Return the final Claude prompt in one clearly delimited block titled "PROMPT FINAL PARA CLAUDE", ready for the user to copy manually. Do not publish anything to Blogger.',
    'USER SELECTIONS:',
    JSON.stringify(metadata, null, 2),
    'DESTINATION CONTENT TYPE: ' + outputType + '. Produce the corresponding article or page, not the other format.',
    topic ? 'TOPIC TO INVESTIGATE: ' + topic : 'If the user has not supplied a topic, propose differentiated story opportunities based on the selected category and market.',
    targetBlog ? 'DESTINATION BLOG: ' + targetBlog + (targetBlogUrl ? ' (' + targetBlogUrl + ')' : '') + '. This is the active destination only; analyze the entire same-account catalog.' : 'Use the authenticated account active Blogger only as the default destination; analyze every connected Blogger in that account.',
    dateInstruction,
    extra ? 'Additional user instructions: ' + extra : ''
  ].filter(Boolean).join('\n\n');
  return { selections: metadata, prompt_for_chatgpt: prompt, copy_only_this_to_chatgpt: true };
}
