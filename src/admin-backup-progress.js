/**
 * Merge progress snapshots without invalidating references held by the
 * export loop. Replacing nested objects or blog rows here makes later
 * mutations land on stale objects and leaves the UI stuck at "processing".
 */
export function applyExportProgressPatch(current, patch) {
  for (const [key, value] of Object.entries(patch || {})) {
    if ((key === 'database' || key === 'blogger') &&
        value && typeof value === 'object' && current[key] && typeof current[key] === 'object') {
      Object.assign(current[key], value);
      continue;
    }
    if (key === 'blogs' && Array.isArray(value)) {
      const existingById = new Map(
        (current.blogs || []).map(blog => [String(blog.id), blog])
      );
      current.blogs = value.map(blog => {
        const existing = existingById.get(String(blog.id));
        if (!existing) return { ...blog };
        Object.assign(existing, blog);
        return existing;
      });
      continue;
    }
    current[key] = value;
  }
  return current;
}
