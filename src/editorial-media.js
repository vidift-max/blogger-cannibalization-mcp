const ROLES = new Set(['hero', 'content', 'card', 'decorative']);
const MAX_SRCSET = 12;

function text(value, max = 500) {
  return String(value ?? '').replace(/[\u0000-\u001f\u007f]/g, '').trim().slice(0, max);
}

function safeHttpsUrl(value) {
  try {
    const url = new URL(String(value ?? ''));
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : null;
  } catch { return null; }
}

function escapeAttribute(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  })[character]);
}

function validDimension(value) {
  return Number.isSafeInteger(value) && value > 0 && value <= 20000;
}

function validSizes(value) {
  const sizes = text(value, 300);
  return sizes && /^[0-9a-zA-Z().,%\s:+-]+$/.test(sizes) && !/[<>;'"]/g.test(sizes) ? sizes : null;
}

/**
 * Normalize declarative image data. This function never fetches remote assets
 * and never accepts HTML or browser attributes from the caller.
 */
export function normalizeEditorialImage(input = {}) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    return { valid: false, errors: ['image_object_required'], image: null };
  }
  const errors = [];
  const src = safeHttpsUrl(input.src);
  const role = ROLES.has(input.role) ? input.role : 'content';
  const alt = text(input.alt, 500);
  const width = input.width;
  const height = input.height;
  if (!src) errors.push('invalid_image_src');
  if (role !== 'decorative' && !alt) errors.push('image_alt_required');
  if (role === 'decorative' && alt) errors.push('decorative_image_alt_must_be_empty');
  if (!validDimension(width)) errors.push('invalid_image_width');
  if (!validDimension(height)) errors.push('invalid_image_height');

  const candidates = [];
  if (input.srcset !== undefined) {
    if (!Array.isArray(input.srcset) || input.srcset.length > MAX_SRCSET) errors.push('invalid_image_srcset');
    else {
      const seen = new Set();
      for (const candidate of input.srcset) {
        const candidateUrl = safeHttpsUrl(candidate?.src);
        const candidateWidth = candidate?.width;
        if (!candidateUrl || !validDimension(candidateWidth) || seen.has(candidateWidth)) {
          errors.push('invalid_image_srcset_candidate');
          continue;
        }
        seen.add(candidateWidth);
        candidates.push({ src: candidateUrl, width: candidateWidth });
      }
    }
  }
  candidates.sort((a, b) => a.width - b.width);
  const sizes = input.sizes === undefined || input.sizes === '' ? '(max-width: 768px) 100vw, 768px' : validSizes(input.sizes);
  if (!sizes) errors.push('invalid_image_sizes');

  if (errors.length) return { valid: false, errors: [...new Set(errors)], image: null };
  return {
    valid: true,
    errors: [],
    image: {
      src, srcset: candidates, sizes, alt, width, height, role,
      caption: text(input.caption, 1000),
      title: text(input.title, 300)
    }
  };
}

/** Render only normalized image data; callers must not pass raw model HTML. */
export function renderResponsiveEditorialImage(input, { aboveFold = false } = {}) {
  const result = normalizeEditorialImage(input);
  if (!result.valid) return { valid: false, errors: result.errors, html: '' };
  const image = result.image;
  const attributes = [
    'src="' + escapeAttribute(image.src) + '"',
    'alt="' + escapeAttribute(image.alt) + '"',
    'referrerpolicy="no-referrer"',
    'width="' + image.width + '"',
    'height="' + image.height + '"',
    'sizes="' + escapeAttribute(image.sizes) + '"',
    'decoding="async"',
    'loading="' + (image.role === 'hero' && aboveFold ? 'eager' : 'lazy') + '"'
  ];
  if (image.title) attributes.push('title="' + escapeAttribute(image.title) + '"');
  if (image.role === 'hero' && aboveFold) attributes.push('fetchpriority="high"');
  if (image.srcset.length) {
    attributes.push('srcset="' + escapeAttribute(image.srcset.map(item => item.src + ' ' + item.width + 'w').join(', ')) + '"');
  }
  const imageHtml = '<img ' + attributes.join(' ') + '>';
  const html = image.caption
    ? '<figure data-editorial-media>' + imageHtml + '<figcaption>' + escapeAttribute(image.caption) + '</figcaption></figure>'
    : '<figure data-editorial-media>' + imageHtml + '</figure>';
  return { valid: true, errors: [], html, image };
}
