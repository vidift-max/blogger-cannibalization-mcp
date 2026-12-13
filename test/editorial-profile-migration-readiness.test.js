import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

test('migration status exposes the global Blogger profile and verified issue lifecycle', async () => {
  const [server, client, page] = await Promise.all([
    readFile(new URL('../src/migration-control.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/settings.js', import.meta.url), 'utf8'),
    readFile(new URL('../public/settings.html', import.meta.url), 'utf8')
  ]);

  for (const [filename, flag] of [
    ['032_editorial_blog_profiles.sql', 'editorial_blog_profiles_ready'],
    ['033_editorial_issue_states.sql', 'editorial_issue_states_ready']
  ]) {
    assert.ok(server.includes(filename), 'server status must inspect ' + filename);
    assert.ok(server.includes(flag), 'server response must expose ' + flag);
  }

  assert.ok(server.includes('editorialBlogProfilesReady'));
  assert.ok(server.includes('editorialIssueStatesReady'));
  assert.ok(client.includes('data.editorialBlogProfilesReady'));
  assert.ok(client.includes('data.editorialIssueStatesReady'));
  assert.ok(client.includes('032_editorial_blog_profiles.sql'));
  assert.ok(client.includes('033_editorial_issue_states.sql'));
  assert.ok(page.includes('migração 032'));
  assert.ok(page.includes('migração 033'));
});
