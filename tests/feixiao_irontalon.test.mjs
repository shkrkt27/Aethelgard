import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setup } from "./support/tempest.mjs";
import { IRONTALON } from "../Aethelgard BP/scripts/weapons/feixiao_irontalon.js";

// Use distinct support and ceiling cells instead of the fixture's infinite plane.
function arena({ floor = () => 64, roof = () => Infinity } = {}) {
    const f = setup(true);
    const messages = [];
    f.player.sendMessage = message => messages.push(message);
    f.dim.getBlock = p => {
        const x = Math.floor(p.x), y = Math.floor(p.y), z = Math.floor(p.z);
        const isAir = y >= floor(x, z) && y < roof(x, z);
        return { location: { x, y, z }, isAir, typeId: isAir ? "minecraft:air" : "minecraft:stone" };
    };
    f.dim.getBlockFromRay = (p, dir, opts) => {
        if (Math.abs(dir.y) !== 1) return;
        const x = Math.floor(p.x), z = Math.floor(p.z);
        const y = dir.y > 0 ? roof(x, z) : floor(x, z);
        if (Math.abs(y - p.y) > opts.maxDistance) return;
        const block = f.dim.getBlock({ x, y: dir.y > 0 ? y : y - 1, z });
        return { block, faceLocation: { y: dir.y > 0 ? 0 : 1 } };
    };
    return { ...f, messages };
}

test("Irontalon rejects a target just beyond twelve blocks, then leaps and lands at the limit", () => {
    const f = arena();
    f.mob.location.z = 12.01;
    assert.equal(f.cast(f.mob), false);
    assert.match(f.messages.at(-1), /within 12 blocks/);
    f.mob.location.z = 12;
    assert.ok(f.cast(f.mob));
    f.until(IRONTALON.leap);
    assert.equal(f.player.location.z, 12);
    f.until(IRONTALON.end);
    assert.deepEqual(f.hits, [[26, "victim", 25]]);
    assert.equal(f.player.location.z, 12 - IRONTALON.reach);
});

test("Irontalon shortens the jump under a roof without losing the landing hit", () => {
    for (const height of [3, 4, 5, 6]) {
        const f = arena({ roof: () => 64 + height });
        assert.equal(f.cast(), true);
        f.until(52);
        const top = Math.max(...f.moves.map(m => m.loc.y));
        assert.ok(top > 64 && top + 1.8 < 64 + height);
        assert.deepEqual(f.hits, [[26, "victim", 25]]);
        assert.equal(f.mob.weakness.duration, 400);
        assert.equal(f.player.location.y, 64);
    }
});

test("Irontalon finds another landing when the spot directly in front has no floor", () => {
    const f = arena({ floor: (_, z) => z === 5 ? -Infinity : 64 });
    assert.equal(f.cast(), true);
    f.until(52);
    assert.deepEqual(f.hits, [[26, "victim", 25]]);
    assert.ok(f.player.location.z >= 6);
    assert.ok(Math.abs(f.player.location.x) > 0.5);
    assert.equal(f.player.location.y, 64);
});

test("a missed vertical ray on solid terrain does not prevent Irontalon", () => {
    const f = arena();
    f.dim.getBlockFromRay = () => undefined;
    assert.equal(f.cast(), true);
    f.until(52);
    assert.deepEqual(f.hits, [[26, "victim", 25]]);
    assert.equal(f.player.location.y, 64);
});

test("a clipped landing retries the next side without extra damage or effects", () => {
    const f = arena();
    const move = f.player.tryTeleport.bind(f.player);
    let blocked = 0;
    f.player.tryTeleport = (p, options) => {
        if (p.y === 64 && p.z === 7 - IRONTALON.reach) {
            blocked++;
            return false;
        }
        return move(p, options);
    };
    assert.ok(f.cast());
    f.until(52);
    assert.equal(blocked, 1);
    assert.deepEqual(f.hits, [[26, "victim", 25]]);
    assert.equal(f.rigs.length, 1);
    assert.equal(f.player.location.y, 64);
    assert.ok(Math.abs(f.player.location.x) > 0.5);
    assert.ok(f.moves.every(m => m.opts.checkForBlocks));
});

test("missing or rounded face coordinates still put the caster on the floor", () => {
    for (const faceLocation of [undefined, { y: 0 }]) {
        const f = arena();
        const ray = f.dim.getBlockFromRay;
        f.dim.getBlockFromRay = (...args) => {
            const hit = ray(...args);
            return hit && { block: hit.block, faceLocation };
        };
        assert.ok(f.cast());
        f.until(52);
        assert.deepEqual(f.hits, [[26, "victim", 25]]);
        assert.equal(f.player.location.y, 64);
    }
});

test("failed checks identify a low roof, missing ground or missing landing without a cooldown", () => {
    for (const [terrain, problem] of [
        [{ roof: () => 66 }, /room|ceiling/i],
        [{ floor: () => -Infinity }, /ground|floor/i],
        [{ floor: (x, z) => x === 0 && z === 7 ? 64 : -Infinity }, /land/i]
    ]) {
        const f = arena(terrain);
        // Center the target on its block so all eight landings are outside it.
        f.player.location.x = 0.5;
        f.mob.location = { x: 0.5, y: 64, z: 7.5 };
        assert.equal(f.cast(), false);
        assert.match(f.messages.at(-1), problem);
        assert.match(f.talon.hud("caster", 0), /Ready/);
        assert.equal(f.moves.length + f.poses.length + f.hits.length, 0);
    }
});

test("Irontalon rises directly over the locked victim and hits only on landing", () => {
    const f = setup(true);
    const origin = { ...f.player.location };
    assert.equal(f.cast(), true);
    f.until(5);
    assert.equal(f.moves.length, 0);
    f.until(6);
    assert.deepEqual(f.player.location, { x: 0, y: 68, z: 7 });
    const glitches = f.particles.filter(p => p.id === "aethelgard:feixiao_dash_glitch");
    assert.deepEqual(glitches.map(p => p.at), [origin]);
    f.mob.location.x += 0.42;
    f.player.getEntitiesFromViewDirection = () => [];
    f.until(25);
    assert.equal(f.hits.length, 0);
    assert.equal(f.rigs.length, 0);
    assert.equal(f.mob.weakness, undefined);
    f.until(26);
    assert.equal(f.rigs.length, 1);
    assert.equal(f.rigs[0].event, "aethelgard:fracture");
    assert.equal(f.rigs[0].tick, IRONTALON.impact);
    assert.deepEqual(f.rigs[0].point, f.mob.location);
    assert.equal(f.player.location.y, 64);
    assert.equal(f.player.location.x, 0.42);
    assert.equal(f.player.location.z, 7 - IRONTALON.reach);
    assert.ok(f.moves.every(m => m.opts.checkForBlocks && !m.opts.keepVelocity));
    assert.deepEqual(f.mob.weakness, { name: "weakness", duration: 400, amplifier: 0, showParticles: true });
    f.until(60);
    assert.deepEqual(f.hits, [[26, "victim", 25]]);
    assert.equal(f.activeCasting.size, 0);
    assert.equal(f.camera(), false);
    assert.equal(f.flags.get("aethelgard_axe_form"), 0);
});

test("Irontalon cooldown is 200 ticks, independent from Waraxe after the cast", () => {
    const f = setup(true);
    assert.equal(f.cast(f.mob), true);
    assert.equal(f.axe.cast(f.player, 0), false);
    f.until(52);
    assert.match(f.axe.hud("caster", 52), /Ready/);
    assert.match(f.talon.hud("caster", 52), /7.4s/);
    f.until(199);
    assert.equal(f.cast(), false);
    f.until(200);
    assert.equal(f.cast(), true);
});

test("Waraxe's Strength buffs the 25 HP base, preserving stronger Weakness", () => {
    const f = setup(true);
    f.player.strength = { amplifier: 1 };
    f.mob.weakness = { amplifier: 2, duration: 450 };
    f.cast();
    f.until(52);
    assert.deepEqual(f.hits, [[26, "victim", 43]]);
    assert.deepEqual(f.mob.weakness, { amplifier: 2, duration: 450 });
});

test("unsafe floor, ceiling, wall, invalid or protected target never spend cooldown", () => {
    const f = setup(true);
    const original = f.dim.getBlockFromRay;
    for (const y of [-1, 0, 1]) {
        f.dim.getBlockFromRay = (pos, dir) => dir.y === y
            ? (y === -1 ? undefined : { block: { location: { y: 66 } } }) : original(pos, dir);
        assert.equal(f.cast(), false);
    }
    f.dim.getBlockFromRay = (_, d) => d.y === -1 ? {block: { isLiquid: true }} : undefined;
    assert.equal(f.cast(), false);
    f.dim.getBlockFromRay = original;
    assert.equal(f.cast({ ...f.mob, protected: true }), false);
    assert.equal(f.cast({ ...f.mob, hp: 0 }), false);
    assert.equal(f.moves.length, 0);
    assert.equal(f.cast(), true);
});

test("interrupted leaps restore the departure and never leave a camera, hit or fracture behind", () => {
    for (const interrupt of [
        f => f.mob.hp = 0,
        f => f.permissions.holding = false,
        f => f.mob.location.z += 5,
        f => f.mob.protected = true,
        f => f.dim.getBlockFromRay = () => undefined,
        f => f.skill.cancel(f.player.id)
    ]) {
        const f = setup(true);
        f.cast();
        f.until(14);
        assert.equal(f.camera(), true);
        interrupt(f);
        f.until(52);
        assert.deepEqual(f.player.location, { x: 0, y: 64, z: 0 });
        assert.equal(f.hits.length + f.rigs.length, 0);
        assert.equal(f.activeCasting.size, 0);
        assert.equal(f.camera(), false);
    }
});

test("a rejected teleport produces no phantom impact or afterimage", () => {
    const f = setup(true);
    f.player.tryTeleport = () => false;
    f.cast();
    f.until(55);
    assert.equal(f.particles.length, 0);
    assert.equal(f.hits.length, 0);
    assert.equal(f.mob.weakness, undefined);
});

test("the scene uses two timed player animations and a transient, non-colliding fracture rig", () => {
    const f = setup(true);
    f.cast();
    f.until(55);
    const read = path => JSON.parse(readFileSync(new URL("../Aethelgard " + path, import.meta.url)));
    const animations = read("RP/animations/player/feixiao_irontalon.animation.json").animations;
    assert.equal(f.poses.length, 2);
    for (const name of f.poses) {
        const anim = animations[name];
        assert.equal(anim.animation_length * 20, IRONTALON.end);
        assert.ok(anim.bones.rightItem.rotation[String(IRONTALON.impact / 20)]);
    }
    const bp = read("BP/entities/feixiao_combo_fx.json")["minecraft:entity"];
    assert.deepEqual(bp.description.properties["aethelgard:strike"].range, [0, 6]);
    assert.equal(bp.components["minecraft:physics"].has_collision, false);
    const timer = bp.component_groups["aethelgard:fracture"]["minecraft:timer"];
    const geometry = read("RP/models/entity/feixiao_fracture.geo.json")["minecraft:geometry"][0];
    const fx = read("RP/animations/entities/feixiao_fracture.animation.json").animations["animation.aethelgard.feixiao.fracture"];
    assert.ok(timer.time > fx.animation_length && timer.time < 2);
    assert.equal(timer.time_down_event.event, "aethelgard:despawn");
    assert.ok(Object.keys(fx.bones).every(name => geometry.bones.some(b => b.name === name)));
});
