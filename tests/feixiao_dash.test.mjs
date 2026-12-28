import test from "node:test";
import assert from "node:assert/strict";
import { updateFeixiaoDash, resetFeixiaoDash } from "../Aethelgard BP/scripts/weapons/feixiao_dash.js";

const weapon = { typeId: "aethelgard:feixiao_gunblades" };
const keys = { W: [0, 1], A: [1, 0], S: [0, -1], D: [-1, 0], WA: [0.7, 0.7], idle: [0, 0] };
let nextId = 0;

function fixture(yaw = 0) {
    const events = [];
    const player = {
        id: String(++nextId),
        location: { x: 1, y: 64, z: -2 },
        getRotation: () => ({ x: 89, y: yaw }),
        dimension: {
            getBlockFromRay: () => undefined,
            spawnParticle: (id, point) => events.push({ id, point })
        },
        tryTeleport(point, options) {
            assert.deepEqual(options, { checkForBlocks: true, keepVelocity: false });
            events.push({ id: "teleport", point });
            this.location = point;
            return true;
        }
    };
    function tick(time, key = "idle", sneak = true, item = weapon, blocked = false) {
        const [x, y] = keys[key];
        player.isSneaking = sneak;
        player.inputInfo = { getMovementVector: () => ({ x, y }) };
        updateFeixiaoDash(player, item, time, blocked);
    }
    function doubleTap(start, key = "W") {
        tick(start, key);
        tick(start + 1);
        tick(start + 2, key);
        tick(start + 3);
    }
    return { player, events, tick, doubleTap };
}

for (const [key, yaw, x, z] of [
    ["W", 0, 1, 3], ["A", 0, 6, -2], ["S", 0, 1, -7], ["D", 0, -4, -2],
    ["W", 90, -4, -2], ["A", 90, 1, 3], ["D", -90, 1, 3]
]) {
    test(key + " twice at yaw " + yaw + " emits at departure then moves 5 blocks horizontally", () => {
        const { player, events, doubleTap } = fixture(yaw);
        doubleTap(0, key);
        assert.deepEqual(events.map(e => e.id), ["aethelgard:feixiao_dash_glitch", "teleport"]);
        assert.deepEqual(events[0].point, { x: 1, y: 64, z: -2 });
        assert.equal(player.location.y, 64);
        assert.ok(Math.hypot(player.location.x - x, player.location.z - z) < 1e-8);
    });
}

test("requires two distinct presses in the same direction within six ticks", () => {
    const { events, tick } = fixture();
    tick(0, "W"); tick(1, "W"); tick(2, "W"); tick(3);
    tick(7, "W"); tick(8); tick(9, "A"); tick(10);
    assert.equal(events.length, 0);
    tick(15, "A");
    assert.equal(events.length, 2);
});

test("standing, casting, switching items or releasing crouch breaks a pending tap", () => {
    for (const args of [["idle", false], ["idle", true, null], ["idle", true, weapon, true]]) {
        const { events, tick } = fixture();
        tick(0, "W"); tick(1, ...args); tick(2, "W");
        assert.equal(events.length, 0);
    }
    const { tick, events } = fixture();
    tick(0, "W", false); tick(1, "W"); tick(2); tick(3, "W");
    assert.equal(events.length, 0);
});

test("dash cooldown lasts exactly 10 ticks per player across hotbar changes", () => {
    for (const delay of [9, 10]) {
        const a = fixture(), b = fixture();
        a.doubleTap(0); // Teleport on the second press at tick 2.
        resetFeixiaoDash(a.player.id);
        a.tick(4, "idle", true, null);
        b.doubleTap(5);
        assert.equal(b.events.length, 2);
        a.doubleTap(delay);
        assert.equal(a.events.length, delay === 10 ? 4 : 2);
    }
});

test("a wall cancels movement without spending cooldown", () => {
    const { player, doubleTap, events } = fixture();
    player.dimension.getBlockFromRay = origin => origin.y > 65 ? {} : undefined;
    doubleTap(0);
    assert.equal(events.length, 0);
    player.dimension.getBlockFromRay = () => undefined;
    doubleTap(4);
    assert.equal(events.length, 2);
});

test("failed engine collision check does not consume cooldown", () => {
    const { player, doubleTap } = fixture();
    const teleport = player.tryTeleport;
    player.tryTeleport = () => false;
    doubleTap(0);
    player.tryTeleport = teleport;
    doubleTap(4);
    assert.equal(player.location.z, 3);
});

test("dash plays once at the departure point only after a successful teleport", () => {
    const { player, doubleTap } = fixture();
    const sounds = [];
    player.dimension.getPlayers = () => [player];
    player.playSound = (id, options) => sounds.push({ id, at: options.location, after: player.location });
    const teleport = player.tryTeleport;
    player.tryTeleport = () => false;
    doubleTap(0);
    assert.deepEqual(sounds, []);
    player.tryTeleport = teleport;
    doubleTap(4);
    assert.deepEqual(sounds, [{
        id: "aethelgard.feixiao.dash",
        at: { x: 1, y: 64, z: -2 },
        after: { x: 1, y: 64, z: 3 }
    }]);
});
