import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createRoomStore } from '../server/rooms.mjs';

test('room store handles two participants, host transfer, leave handoff, and scope isolation', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tsbot-rooms-'));
  try {
    const store = createRoomStore({ dataDir: dir });
    await store.load();

    const alice = { scope: { type: 'server', key: 'room-1' }, self: { id: 'u1', nickname: 'Alice' } };
    const bob = { scope: { type: 'server', key: 'room-1' }, self: { id: 'u2', nickname: 'Bob' } };
    const carolOther = { scope: { type: 'server', key: 'room-2' }, self: { id: 'u3', nickname: 'Carol' } };

    store.touchParticipant(alice);
    store.touchParticipant(bob);
    store.touchParticipant(carolOther);

    assert.equal(store.canControl(alice, 'host'), true);
    assert.equal(store.canControl(bob, 'host'), false);
    assert.equal(store.canControl(carolOther, 'host'), true);
    assert.equal(store.canControl(alice, 'readonly'), false);
    assert.equal(store.canControl(bob, 'everyone'), true);

    assert.equal(store.transferHost(alice, 'u2').ok, true);
    assert.equal(store.canControl(alice, 'host'), false);
    assert.equal(store.canControl(bob, 'host'), true);

    assert.equal(store.transferHost(bob, 'u3').ok, false);

    store.removeParticipant({ scopeKey: 'room-1', selfId: 'u2' });
    assert.equal(store.info(alice, 'host').hostId, 'u1');

    await store.close();

    const reloaded = createRoomStore({ dataDir: dir });
    await reloaded.load();
    reloaded.touchParticipant(bob);
    reloaded.touchParticipant(alice);
    assert.equal(reloaded.info(bob, 'host').members.length, 2);
    await reloaded.close();
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
