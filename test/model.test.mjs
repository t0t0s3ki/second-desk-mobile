import assert from 'node:assert/strict';
import test from 'node:test';
import { connect, noteMarkdown, notePath } from '../site/model.mjs';

const note = { id: 'a19721bc-0000-4000-8000-000000000000', day: '2026-11-29', body: '考えたこと。\n\n次の一文。' };
const settings = { repo: 'test/vault', branch: 'main', token: 'fixture' };
const json = (value, status = 200) => new Response(JSON.stringify(value), { status });

test('同じメモの再送と応答取りこぼしは同じMarkdownを一度だけ作る', async () => {
  let stored, puts = 0;
  const sender = await connect(settings, async (url, options) => {
    if (url.endsWith('test/vault')) return json({ private: true });
    assert.ok(url.includes(notePath(note)));
    if (options.method === 'PUT') {
      puts++;
      const payload = JSON.parse(options.body);
      assert.equal('sha' in payload, false);
      stored = payload.content;
      return json({}, 422);
    }
    return stored ? json({ content: stored }) : json({}, 404);
  });
  await sender(note);
  await sender(note);
  assert.equal(puts, 1);
  assert.equal(Buffer.from(stored, 'base64').toString('utf8'), noteMarkdown(note));
});

test('すでに違う本文がある場合は上書きしない', async () => {
  const sender = await connect(settings, async (url, options) => {
    assert.notEqual(options.method, 'PUT');
    if (url.endsWith('test/vault')) return json({ private: true });
    return json({ content: 'YWJj' });
  });
  await assert.rejects(sender(note), /端末に残っています/);
});

test('公開リポジトリには送らない', async () => {
  await assert.rejects(connect(settings, async () => json({ private: false })), /非公開/);
});
test('送信済みメモを同じVaultへ更新すると、読み取ったSHAで書く', async () => {
  const prior = noteMarkdown(note);
  const edited = { ...note, body: '編集した本文', updatedDay: '2026-11-30', sentMarkdown: prior, sentTarget: 'test/vault#main' };
  const sender = await connect(settings, async (url, options) => {
    if (url.endsWith('test/vault')) return json({ private: true });
    if (options.method !== 'PUT') return json({ content: Buffer.from(prior, 'utf8').toString('base64'), sha: 'base-sha' });
    const payload = JSON.parse(options.body);
    assert.equal(payload.sha, 'base-sha');
    assert.equal(Buffer.from(payload.content, 'base64').toString('utf8'), noteMarkdown(edited));
    return json({});
  });
  assert.deepEqual(await sender(edited), { text: noteMarkdown(edited), target: 'test/vault#main' });
});

test('Vaultの競合で本文を置き換えず、別の保存先も使わない', async () => {
  const sender = await connect(settings, async (url, options) => {
    assert.notEqual(options.method, 'PUT');
    return url.endsWith('test/vault') ? json({ private: true }) :
      json({ content: Buffer.from('PCから編集済み', 'utf8').toString('base64'), sha: 'changed' });
  });
  const edited = { ...note, body: 'iPhoneから編集', sentMarkdown: noteMarkdown(note) };
  await assert.rejects(sender(edited), /Vault側に変更/);
  await assert.rejects(sender({ ...edited, sentTarget: 'other/vault#main' }), /別のVault/);
});
