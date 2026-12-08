import test from 'node:test';
import assert from 'node:assert/strict';
import { mapBloggerPost } from '../src/blogger.js';

test('maps Blogger ADMIN post status and falls back to the requested status', () => {
  const draft = mapBloggerPost({
    id: 'draft-1',
    title: 'Draft',
    status: 'DRAFT',
    content: '<p>Draft</p>'
  }, 'draft');
  assert.equal(draft.blogger_post_id, 'draft-1');
  assert.equal(draft.status, 'DRAFT');
  assert.equal(draft.url, '');

  const scheduled = mapBloggerPost({
    id: 'scheduled-1',
    title: 'Scheduled',
    content: '<p>Scheduled</p>'
  }, 'scheduled');
  assert.equal(scheduled.status, 'SCHEDULED');
});
