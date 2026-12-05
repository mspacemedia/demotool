import { beforeEach, describe, expect, it, vi } from 'vitest';
import { defaultProject } from '../../engine/templates';

const db = new Map<string, unknown>();
vi.mock('idb-keyval', () => ({
  get: async (k: string) => db.get(k),
  set: async (k: string, v: unknown) => void db.set(k, v),
  del: async (k: string) => void db.delete(k),
  keys: async () => [...db.keys()],
}));

const lib = await import('./library');

function withAssets(...ids: string[]) {
  const p = defaultProject();
  p.assets = ids.map((id) => ({ id, name: `${id}.png`, kind: 'image' as const, mime: 'image/png', size: 1 }));
  return p;
}

describe('project library', () => {
  beforeEach(() => db.clear());

  it('adds, lists newest first, stores and renames', async () => {
    const a = await lib.addProject({ ...defaultProject(), meta: { title: 'First', author: '' } });
    await new Promise((r) => setTimeout(r, 5));
    const b = await lib.addProject({ ...defaultProject(), meta: { title: 'Second', author: '' } });
    expect((await lib.listProjects()).map((e) => e.id)).toEqual([b, a]);

    const p = (await lib.loadProject(a))!;
    p.meta.title = 'First, edited';
    await new Promise((r) => setTimeout(r, 5));
    await lib.storeProject(a, p);
    const list = await lib.listProjects();
    expect(list[0]).toMatchObject({ id: a, title: 'First, edited' });

    await lib.renameProject(b, 'Renamed');
    expect((await lib.loadProject(b))!.meta.title).toBe('Renamed');
    expect((await lib.getEntry(b))!.title).toBe('Renamed');
  });

  it('a change clears the pristine flag of a demo copy', async () => {
    const id = await lib.addProject(defaultProject(), { pristine: true, source: 'demo' });
    expect((await lib.getEntry(id))!.pristine).toBe(true);
    await lib.storeProject(id, defaultProject());
    expect((await lib.getEntry(id))!.pristine).toBeUndefined();
  });

  it('deleting keeps asset blobs other projects (or the open one) still use', async () => {
    for (const k of ['asset:shared', 'asset:onlyA', 'asset:open', 'asset:orphan']) db.set(k, new Blob(['x']));
    const a = await lib.addProject(withAssets('shared', 'onlyA'));
    await lib.addProject(withAssets('shared'));
    await lib.deleteProject(a, ['open']);
    expect(db.has('asset:shared')).toBe(true);
    expect(db.has('asset:open')).toBe(true);
    expect(db.has('asset:onlyA')).toBe(false);
    expect(db.has('asset:orphan')).toBe(false);
    expect(await lib.loadProject(a)).toBeNull();
    expect((await lib.listProjects()).length).toBe(1);
  });

  it('duplicates with the same assets and a new title', async () => {
    const a = await lib.addProject(withAssets('x'));
    const b = (await lib.duplicateProject(a))!;
    expect(b).not.toBe(a);
    const copy = (await lib.loadProject(b))!;
    expect(copy.meta.title).toMatch(/\(copy\)$/);
    expect(copy.assets.map((x) => x.id)).toEqual(['x']);
  });

  it('moves the old single autosave slot into the library once', async () => {
    db.set('project:autosave', JSON.stringify({ ...defaultProject(), meta: { title: 'Old work', author: '' } }));
    const id = await lib.migrateOldAutosave();
    expect(id).toBeTruthy();
    expect(db.has('project:autosave')).toBe(false);
    expect((await lib.getEntry(id!))!.title).toBe('Old work');
    expect(await lib.migrateOldAutosave()).toBeNull();
  });
});
