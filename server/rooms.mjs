import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { scopeHash } from './util.mjs';

const STALE_HOST_MS = 5 * 60 * 1000;
const ROOM_IDLE_TTL_MS = 30 * 60 * 1000;

export function createRoomStore({ dataDir, log = () => {}, now = () => Date.now() } = {}) {
  const rooms = new Map();
  const preferredHostByHash = new Map();
  const statePath = dataDir ? path.join(dataDir, 'rooms.json') : '';
  let dirty = false;
  let flushTimer = null;
  let flushing = Promise.resolve();

  async function load() {
    if (!statePath) return;
    try {
      const raw = await readFile(statePath, 'utf8');
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [hashKey, info] of Object.entries(parsed)) {
          if (/^[a-f0-9]{32}$/.test(hashKey) && info && typeof info.hostId === 'string') {
            preferredHostByHash.set(hashKey, {
              hostId: info.hostId,
              hostNickname: typeof info.hostNickname === 'string' ? info.hostNickname : '',
              updatedAt: Number(info.updatedAt) || 0
            });
          }
        }
      }
    } catch (error) {
      if (error?.code !== 'ENOENT') {
        log('warn', `Failed to load persisted room hosts: ${error?.message || error}`);
      }
    }
  }

  function scheduleFlush() {
    dirty = true;
    if (!statePath || flushTimer) return;
    flushTimer = setTimeout(() => {
      flushTimer = null;
      void flush();
    }, 500);
    flushTimer.unref?.();
  }

  async function flush() {
    if (flushTimer) {
      clearTimeout(flushTimer);
      flushTimer = null;
    }
    if (!statePath || !dirty) return flushing;
    dirty = false;
    const snapshot = {};
    for (const [hashKey, info] of preferredHostByHash.entries()) {
      snapshot[hashKey] = info;
    }
    flushing = flushing
      .then(async () => {
        await mkdir(path.dirname(statePath), { recursive: true });
        const tmp = `${statePath}.${process.pid}.tmp`;
        await writeFile(tmp, JSON.stringify(snapshot, null, 2), 'utf8');
        await rename(tmp, statePath);
      })
      .catch((error) => {
        log('warn', `Failed to persist room state: ${error?.message || error}`);
      });
    return flushing;
  }

  function ensureRoom(scopeKey) {
    let room = rooms.get(scopeKey);
    if (!room) {
      room = {
        scopeKey,
        hashKey: scopeHash(scopeKey),
        members: new Map(),
        hostId: null,
        hostNickname: null,
        lastActive: now()
      };
      rooms.set(scopeKey, room);
    }
    room.lastActive = now();
    return room;
  }

  function assignHost(room, member) {
    room.hostId = member ? member.id : null;
    room.hostNickname = member ? member.nickname : null;
    if (room.hostId) {
      preferredHostByHash.set(room.hashKey, {
        hostId: room.hostId,
        hostNickname: room.hostNickname || '',
        updatedAt: now()
      });
      scheduleFlush();
    }
  }

  function touchParticipant(wsContext) {
    const scopeKey = wsContext?.scope?.key;
    const self = wsContext?.self;
    if (!scopeKey || !self?.id) return null;
    const room = ensureRoom(scopeKey);
    const ts = now();
    const existing = room.members.get(self.id);
    const member = {
      id: String(self.id),
      nickname: typeof self.nickname === 'string' && self.nickname.trim() ? self.nickname.trim() : String(self.id),
      joinedAt: existing?.joinedAt ?? ts,
      lastSeen: ts
    };
    room.members.set(member.id, member);

    const preferred = preferredHostByHash.get(room.hashKey);
    if (!room.hostId) {
      if (!preferred || preferred.hostId === member.id || !room.members.has(preferred.hostId)) {
        assignHost(room, member);
      }
    } else if (preferred && preferred.hostId === member.id && room.hostId !== member.id) {
      // No preemption if current host is actively connected; keep stable host until handoff.
    } else if (room.hostId === member.id && room.hostNickname !== member.nickname) {
      room.hostNickname = member.nickname;
    }
    return room;
  }

  function removeParticipant({ scopeKey, selfId }) {
    if (!scopeKey || !selfId) return;
    const room = rooms.get(scopeKey);
    if (!room) return;
    room.members.delete(String(selfId));
    room.lastActive = now();
    if (room.hostId === String(selfId)) {
      const next = room.members.values().next().value || null;
      if (next) {
        assignHost(room, next);
      } else {
        room.hostId = null;
        room.hostNickname = null;
      }
    }
    if (room.members.size === 0) {
      // Keep preferredHostByHash in persisted state for quick reconnect; memory room may stay until sweep.
    }
  }

  function info(wsContext, policy) {
    const room = touchParticipant(wsContext);
    if (!room) {
      return { hostId: null, hostNickname: null, isHost: false, canControl: policy === 'everyone', members: [] };
    }
    const selfId = String(wsContext.self.id);
    const isHost = room.hostId === selfId;
    const canControl = policy === 'everyone' ? true : policy === 'readonly' ? false : isHost;
    return {
      hostId: room.hostId,
      hostNickname: room.hostNickname,
      isHost,
      canControl,
      members: Array.from(room.members.values()).map((m) => ({ id: m.id, nickname: m.nickname }))
    };
  }

  function canControl(wsContext, policy) {
    if (policy === 'everyone') {
      touchParticipant(wsContext);
      return true;
    }
    if (policy === 'readonly') {
      touchParticipant(wsContext);
      return false;
    }
    const room = touchParticipant(wsContext);
    if (!room) return false;
    return room.hostId === String(wsContext.self.id);
  }

  function claimHost(wsContext) {
    const room = touchParticipant(wsContext);
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND' };
    const selfId = String(wsContext.self.id);
    const selfMember = room.members.get(selfId);
    if (room.hostId === selfId) {
      return { ok: true, hostId: room.hostId, hostNickname: room.hostNickname };
    }
    const currentHost = room.hostId ? room.members.get(room.hostId) : null;
    if (currentHost && now() - currentHost.lastSeen < STALE_HOST_MS) {
      return { ok: false, code: 'HOST_ACTIVE' };
    }
    assignHost(room, selfMember);
    return { ok: true, hostId: room.hostId, hostNickname: room.hostNickname };
  }

  function transferHost(wsContext, targetId) {
    const room = touchParticipant(wsContext);
    if (!room) return { ok: false, code: 'ROOM_NOT_FOUND' };
    const selfId = String(wsContext.self.id);
    if (room.hostId !== selfId) {
      return { ok: false, code: 'NOT_HOST' };
    }
    const target = room.members.get(String(targetId || ''));
    if (!target) {
      return { ok: false, code: 'TARGET_NOT_FOUND' };
    }
    assignHost(room, target);
    return { ok: true, hostId: room.hostId, hostNickname: room.hostNickname };
  }

  const sweepTimer = setInterval(() => {
    const cutoff = now() - ROOM_IDLE_TTL_MS;
    for (const [scopeKey, room] of rooms.entries()) {
      if (room.members.size === 0 && room.lastActive < cutoff) {
        rooms.delete(scopeKey);
      }
    }
  }, 5 * 60 * 1000);
  sweepTimer.unref?.();

  async function close() {
    clearInterval(sweepTimer);
    await flush();
    rooms.clear();
  }

  return {
    load,
    flush,
    close,
    touchParticipant,
    removeParticipant,
    info,
    canControl,
    claimHost,
    transferHost
  };
}
