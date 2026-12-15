import { createHash } from 'node:crypto';

const TYPES = Object.freeze(['articles', 'pages']);

function stableValue(value) {
  if (Array.isArray(value)) return value.map(stableValue);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.keys(value).sort().map(key => [key, stableValue(value[key])]));
}

function contentHash(record) {
  const payload = {
    title: record.title ?? '',
    content: record.content ?? record.body ?? '',
    url: record.url ?? '',
    status: record.status ?? '',
    published: record.published ?? '',
    updated: record.updated ?? ''
  };
  return createHash('sha256').update(JSON.stringify(stableValue(payload))).digest('hex');
}

function normalizeRecord(record, type) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error('blogger_backup_compare_record_invalid');
  }
  const id = String(record.id ?? record.postId ?? record.pageId ?? '');
  if (!/^[0-9]+$/.test(id)) throw new Error('blogger_backup_compare_document_id_invalid');
  return { id, hash: contentHash(record), type };
}

function indexRecords(records, type) {
  if (!Array.isArray(records)) throw new Error('blogger_backup_compare_records_invalid');
  const index = new Map();
  const duplicates = [];
  for (const source of records) {
    const record = normalizeRecord(source, type);
    if (index.has(record.id)) {
      duplicates.push(record.id);
      continue;
    }
    index.set(record.id, record);
  }
  return { index, duplicates };
}

function compareType(oldRecords, currentRecords, type, currentComplete = false) {
  if (oldRecords === null || currentRecords === null) {
    return {
      oldCount: oldRecords === null ? null : oldRecords.length,
      newCount: currentRecords === null ? null : currentRecords.length,
      unchanged: [], missing: [], added: [], divergent: [],
      duplicateIds: { old: [], current: [] },
      oldCoverage: oldRecords === null ? 'unknown' : 'present',
      currentCoverage: currentRecords === null ? 'missing' : (currentComplete ? 'present' : 'incomplete')
    };
  }
  const oldSide = indexRecords(oldRecords, type);
  const currentSide = indexRecords(currentRecords, type);
  const missing = [];
  const added = [];
  const divergent = [];
  const unchanged = [];
  for (const [id, oldRecord] of oldSide.index) {
    const current = currentSide.index.get(id);
    if (!current) {
      if (currentComplete) missing.push(id);
      continue;
    }
    if (current.hash !== oldRecord.hash) divergent.push(id);
    else unchanged.push(id);
  }
  for (const id of currentSide.index.keys()) {
    if (!oldSide.index.has(id)) added.push(id);
  }
  return {
    oldCount: oldSide.index.size,
    newCount: currentSide.index.size,
    unchanged, missing, added, divergent,
    duplicateIds: { old: oldSide.duplicates, current: currentSide.duplicates },
    oldCoverage: 'present',
    currentCoverage: currentComplete ? 'present' : 'incomplete'
  };
}

/**
 * Compare parsed Blogger exports. ZIP readers must validate archive paths,
 * CRCs, entry sizes and manifests before passing records to this function.
 * An absent blog is unknown coverage, not proof that the blog has zero content.
 */
export function compareBloggerBackupRecords({
  oldBlogs, currentBlogs, registeredBlogs = [], currentManifestComplete = false
}) {
  if (!Array.isArray(oldBlogs) || !Array.isArray(currentBlogs) || !Array.isArray(registeredBlogs)) {
    throw new Error('blogger_backup_compare_input_invalid');
  }
  const toMap = (blogs, label) => {
    const map = new Map();
    for (const blog of blogs) {
      const id = String(blog?.bloggerBlogId ?? blog?.blogId ?? '');
      if (!/^[0-9]+$/.test(id) || map.has(id)) {
        throw new Error('blogger_backup_compare_blog_id_invalid:' + label);
      }
      map.set(id, blog);
    }
    return map;
  };
  const oldMap = toMap(oldBlogs, 'old');
  const currentMap = toMap(currentBlogs, 'current');
  const registered = new Map();
  for (const blog of registeredBlogs) {
    const id = String(blog?.bloggerBlogId ?? blog?.blogId ?? '');
    if (!/^[0-9]+$/.test(id) || registered.has(id)) {
      throw new Error('blogger_backup_compare_registered_blog_invalid');
    }
    registered.set(id, blog);
  }
  const ids = new Set([...registered.keys(), ...oldMap.keys(), ...currentMap.keys()]);
  const blogs = [...ids].map(blogId => {
    const oldBlog = oldMap.get(blogId);
    const currentBlog = currentMap.get(blogId);
    const registeredBlog = registered.get(blogId);
    const types = {};
    for (const type of TYPES) {
      types[type] = compareType(
        oldBlog ? (oldBlog[type] ?? []) : null,
        currentBlog ? (currentBlog[type] ?? []) : null,
        type,
        currentManifestComplete === true && currentBlog?.complete === true
      );
    }
    return {
      bloggerBlogId: blogId,
      name: currentBlog?.name ?? oldBlog?.name ?? registeredBlog?.name ?? 'Blog sem nome',
      oldBlogPresent: Boolean(oldBlog),
      currentBlogPresent: Boolean(currentBlog),
      currentExportComplete: currentBlog?.complete === true,
      articles: types.articles,
      pages: types.pages
    };
  });
  const totals = Object.fromEntries(TYPES.map(type => [type, {
    oldCount: 0, newCount: 0, unchanged: 0, missing: 0, added: 0, divergent: 0,
    unknownOldBlogs: 0, missingCurrentBlogs: 0, incompleteCurrentBlogs: 0,
    duplicateIds: { old: 0, current: 0 }
  }]));
  for (const blog of blogs) {
    for (const type of TYPES) {
      const item = blog[type];
      const total = totals[type];
      for (const key of ['oldCount', 'newCount']) {
        if (item[key] !== null) total[key] += item[key];
      }
      for (const key of ['unchanged', 'missing', 'added', 'divergent']) total[key] += item[key].length;
      if (item.oldCoverage === 'unknown') total.unknownOldBlogs += 1;
      if (item.currentCoverage === 'missing') total.missingCurrentBlogs += 1;
      if (item.currentCoverage === 'incomplete') total.incompleteCurrentBlogs += 1;
      total.duplicateIds.old += item.duplicateIds.old.length;
      total.duplicateIds.current += item.duplicateIds.current.length;
    }
  }
  return {
    format: 'blogger-backup-comparison',
    version: 1,
    currentManifestComplete: currentManifestComplete === true,
    blogCount: blogs.length,
    oldBlogCount: oldMap.size,
    currentBlogCount: currentMap.size,
    totals,
    blogs
  };
}
