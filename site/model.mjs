export const draftRoot = '00_Cockpit/thinking/second-desk';
const validRepo = /^[a-z0-9-]+\/[a-z0-9_.-]+$/i;

export const notePath = ({ id, day }) => draftRoot + '/' + day.replaceAll('-', '') + '_' + id + '.md';

export function noteMarkdown({ id, day, body, updatedDay = day }) {
  return ['---', 'type: note', 'tags: [second-desk]', 'status: seed', 'created: ' + day,
    'updated: ' + updatedDay, 'second_desk_creation_id: ' + id, '---', '', body, ''].join('\n');
}

function decode(content) {
  return new TextDecoder().decode(Uint8Array.from(atob(content.replace(/\s/g, '')), (ch) => ch.charCodeAt(0)));
}

function encode(text) {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

export async function connect({ repo, branch, token }, request = fetch) {
  if (!validRepo.test(repo) || !branch.trim() || !token.trim()) throw Error('保存先とトークンを確認してください。');
  const endpoint = 'https://api.github.com/repos/' + repo;
  const headers = { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json' };
  const access = await request(endpoint, { headers, cache: 'no-store' });
  if (!access.ok) throw Error('Vaultを開けません。リポジトリと権限を確認してください。');
  if ((await access.json()).private !== true) throw Error('非公開のVaultを指定してください。');
  const target = repo.toLowerCase() + '#' + branch;
  const sendNote = async (note) => {
    if (note.sentTarget && note.sentTarget !== target) throw Error('このメモは別のVaultに送信済みです。元の保存先を指定するか、別のメモとして保存してください。');
    const path = notePath(note).split('/').map(encodeURIComponent).join('/');
    const url = endpoint + '/contents/' + path;
    const read = () => request(url + '?ref=' + encodeURIComponent(branch), { headers, cache: 'no-store' });
    const text = noteMarkdown(note);
    const readFile = async (response) => {
      if (!response.ok) return null;
      const file = await response.json();
      return { text: decode(file.content ?? ''), sha: file.sha };
    };
    const existing = await read();
    const file = await readFile(existing);
    if (file?.text === text) return { text, target };
    if (note.sentMarkdown) {
      if (file?.text !== note.sentMarkdown || !file.sha) {
        throw Error('Vault側に変更があります。編集内容は端末に残っています。');
      }
    } else if (existing.status !== 404) {
      throw Error('保存先に別の内容があります。メモは端末に残っています。');
    }
    const result = await request(url, {
      method: 'PUT', headers: { ...headers, 'Content-Type': 'application/json' },
      body: JSON.stringify({ message: file ? 'Update a Second Desk note' : 'Add a Second Desk note',
        content: encode(text), branch, ...(file ? { sha: file.sha } : {}) }),
    });
    if (result.ok) return { text, target };
    if (result.status === 409 || result.status === 422) {
      if ((await readFile(await read()))?.text === text) return { text, target };
      throw Error('Vault側に変更があります。編集内容は端末に残っています。');
    }
    throw Error('Vaultに送信できません。メモは端末に残っています。');
  };
  return sendNote;
}
