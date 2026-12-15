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
    status: record.status ?? ''
  };
  return createHash('sha256').update(JSON.stringify(stableValue(payload))).digest('hex');
}

function normalizeRecord(record, type) {
  if (!record || typeof record !== 'object' || Array.isArray(record)) {
    throw new Error('blogger_backup_compare_record_invalid');
  }
  const id = String(record.id ?? record.postId ?? record.pageId ?? '');
  if (!/^\\d+$/.test(id)) throw new Error('blogger_backup_compare_document_id_invalid');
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

function compareType(oldRecords, newRecords, type) {
  const oldSide = indexRecords(oldRecords, type);
  const newSide = indexRecords(newRecords, type);
  const missing = [];
  const added = [];
  const divergent = [];
  const unchanged = [];
  for (const [id, oldRecord] of oldSide.index) {
    const current = newSide.index.get(id);
    if (!current) missing.push(id);
    else if (current.hash !== oldRecord.hash) divergent.push(id);
    else unchanged.push(id);
  }
  for (const id of newSide.index.keys()) {
    if (!oldSide.index.has(id)) added.push(id);
  }
  return {
    oldCount: oldSide.index.size,
    newCount: newSide.index.size,
    unchanged,
    missing,
    added,
    divergent,
    duplicateIds: { old: oldSide.duplicates, current: newSide.duplicates }
  };
}

/**
 * Compare two already-parsed Blogger content exports.
 * The archive readers must validate ZIP paths, CRCs, sizes and manifests before
 * passing records here. Missing old data is reported as unknown, never as zero.
 */
export function compareBloggerBackupRecords({ oldBlogs, currentBlogs, registeredBlogs = [], currentManifestComplete = false }) {
  if (!Array.isArray(oldBlogs) || !Array.isArray(currentBlogs) || !Array.isArray(registeredBlogs)) {
    throw new Error('blogger_backup_compare_input_invalid');
  }
  const toMap = (blogs, label) => {
    const map = new Map();
    for (const blog of blogs) {
      const id = String(blog?.bloggerBlogId ?? blog?.blogId ?? '');
      if (!/^\\d+$/.test(id) || map.has(id)) throw new Error('blogger_backup_compare_blog_id_invalid:' + label);
      map.set(id, blog);
    }
    return map;
  };
  const oldMap = toMap(oldBlogs, 'old');
  const currentMap = toMap(currentBlogs, 'current');
  const registered = new Map();
  for (const blog of registeredBlogs) {
    const id = String(blog?.bloggerBlogId ?? blog?.blogId ?? '');
    if (!/^\\d+$/.test(id) || registered.has(id)) throw new Error('blogger_backup_compare_registered_blog_invalid');
    registered.set(id, blog);
  }
  const ids = new Set([...registered.keys(), ...oldMap.keys(), ...currentMap.keys()]);
  const blogs = [...ids].map(blogId => {
    const oldBlog = oldMap.get(blogId);
    const currentBlog = currentMap.get(blogId);
    const registeredBlog = registered.get(blogId);
    const types = {};
    for (const type of TYPES) {
      types[type] = compareType(oldBlog?.[type] ?? [], currentBlog?.[type] ?? [], type);
      if (!oldBlog || !currentBlog) {
        types[type].oldCoverage = oldBlog ? 'present' : 'unknown';
        types[type].currentCoverage = currentBlog ? 'present' : 'missing';
      }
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
  const totals = blogs.reduce((sum, blog) => {
    for (const type of TYPES) {
      for (const key of ['oldCount', 'newCount', 'unchanged', 'missing', 'added', 'divergent']) {
        const value = blog[type][key];
        sum[type][key] += Array.isArray(value) ? value.length : value;
      }
      sum[type].duplicateIds.old += blog[type].duplicateIds.old.length;
      sum[type].duplicateIds.current += blog[type].duplicateIds.current.length;
    }
    return sum;
  }, Object.fromEntries(TYPES.map(type => [type, {
    oldCount: 0, newCount: 0, unchanged: 0, missing: 0, added: 0, divergent: 0,
    duplicateIds: { old: 0, current: 0 }
  }])));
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
