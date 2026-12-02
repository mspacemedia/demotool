import { describe, expect, it } from 'vitest';
import { produce } from 'immer';
import { defaultProject } from '../templates';
import type { Project } from '../project';
import { copyNodes, linkedNodes, pasteNodes, syncLinked, unlinkNode } from './links';
import { effectChain, insertEffect } from './ops';
import type { Scene } from '../project';

function setup() {
  let p = defaultProject();
  p = produce(p, (d) => {
    const fx = insertEffect(d.scenes[0] as Scene, 'crt');
    fx.name = 'CRT';
  });
  const crt = p.scenes[0].graph.nodes.find((n) => n.name === 'CRT')!;
  return { p, crt };
}

describe('copy / paste / linked nodes', () => {
  it('pastes an effect on top of another scene’s chain (copy = independent)', () => {
    const { p, crt } = setup();
    const clip = copyNodes(p, p.scenes[0].id, [crt.id])!;
    const next = produce(p, (d) => void pasteNodes(d as Project, d.scenes[1] as Scene, clip, 'copy'));
    const { chain } = effectChain(next.scenes[1]);
    expect(chain.map((n) => n.name)).toContain('CRT');
    expect(chain[chain.length - 1].name).toBe('CRT'); // on top, feeding Output
    expect(chain[chain.length - 1].data.linkId).toBeUndefined();
  });

  it('linked copies share settings in every scene, until unlinked', () => {
    const { p, crt } = setup();
    const clip = copyNodes(p, p.scenes[0].id, [crt.id])!;
    let next = produce(p, (d) => void pasteNodes(d as Project, d.scenes[1] as Scene, clip, 'link'));
    const linkId = next.scenes[0].graph.nodes.find((n) => n.id === crt.id)!.data.linkId as string;
    expect(linkId).toBeTruthy();
    expect(linkedNodes(next, linkId)).toHaveLength(2);

    // edit the original: the copy in scene 2 follows
    const prev = next;
    const firstParam = Object.keys(crt.params)[0];
    const edited = produce(next, (d) => {
      d.scenes[0].graph.nodes.find((n) => n.id === crt.id)!.params[firstParam] = [0.123];
    });
    next = produce(edited, (d) => void syncLinked(d as Project, prev, edited));
    const copy = linkedNodes(next, linkId).find((x) => x.sceneId === next.scenes[1].id)!.node;
    expect(copy.params[firstParam]).toEqual([0.123]);

    // unlink the copy: further edits of the original don't reach it
    next = produce(next, (d) => unlinkNode(d as Project, copy.id));
    const prev2 = next;
    const edited2 = produce(next, (d) => {
      d.scenes[0].graph.nodes.find((n) => n.id === crt.id)!.params[firstParam] = [0.9];
    });
    next = produce(edited2, (d) => void syncLinked(d as Project, prev2, edited2));
    expect(next.scenes[1].graph.nodes.find((n) => n.id === copy.id)!.params[firstParam]).toEqual([0.123]);
    // the original was the last member, so it's unlinked too
    expect(next.scenes[0].graph.nodes.find((n) => n.id === crt.id)!.data.linkId).toBeUndefined();
  });
});
