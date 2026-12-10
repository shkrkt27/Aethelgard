import test from "node:test";
import assert from "node:assert/strict";
import { pullFixture } from "./bedrock-harness.mjs";

test("force grows with distance and removes existing inward/tangential momentum near the caster", async () => {
    const f = await pullFixture();
    const origin = { x: 0, y: 0, z: 0 }, zero = { x: 0, y: 0, z: 0 };
    const strength = x => Math.abs(f.calculatePullImpulse(origin, { x, y: 0, z: 0 }, zero, true).impulse.x);
    assert.ok(strength(20) > strength(10));
    assert.ok(strength(10) > strength(4));
    assert.ok(strength(4) > strength(2));
    assert.equal(strength(1), 0);
    const v = { x: -3, y: -0.08, z: 2 };
    const { impulse } = f.calculatePullImpulse(origin, { x: 1.9, y: 0, z: 0 }, v, true);
    assert.ok(Math.abs(v.x + impulse.x) < 0.04);
    assert.equal(v.z + impulse.z, 0);
    assert.equal(impulse.y, 0, "grounded gravity is preserved");
    const overlap = f.calculatePullImpulse(origin, origin, zero);
    assert.ok(Object.values(overlap.impulse).every(Number.isFinite));
});

test("pulls owner's marks in all directions, including exactly 20 blocks; excludes unmarked enemies and others' marks", async () => {
    const f = await pullFixture();
    const pulled = [];
    for (let i = 0; i < 8; i++) {
        const angle = i * Math.PI / 4;
        const target = f.entity({ location: { x: Math.cos(angle) * 19, y: 0, z: Math.sin(angle) * 19 } });
        f.mark(target); pulled.push(target);
    }
    const edge = f.entity({ location: { x: 20, y: 0, z: 0 } });
    f.mark(edge); pulled.push(edge);
    const excluded = [
        f.entity({ location: { x: 20.01, y: 0, z: 0 } }),
        f.entity({ location: { x: 16, y: 16, z: 0 } }),
        f.entity({ location: { x: 4, y: 0, z: 0 } }),
        f.entity({ location: { x: -4, y: 0, z: 0 } })
    ];
    f.mark(excluded[0]); f.mark(excluded[1]);
    const other = f.entity({ typeId: "minecraft:player", catalyst: true });
    f.mark(excluded[3], other);
    assert.equal(f.pull.cast(f.caster), true);
    f.tick();
    for (const target of pulled) assert.equal(target.impulses.length, 1, target.id);
    for (const target of excluded) assert.equal(target.impulses.length, 0, target.id);
    assert.equal(f.caster.impulses.length, 0);
    assert.equal(other.impulses.length, 0);
});

test("marked passive mobs and Survival/Adventure players are eligible; protected, dead, helper and projectile entities are excluded", async () => {
    const f = await pullFixture();
    const accepted = [
        f.entity({ typeId: "minecraft:cow", location: { x: 6, y: 0, z: 0 } }),
        f.entity({ typeId: "minecraft:player", mode: "Survival", location: { x: 0, y: 0, z: 6 } }),
        f.entity({ typeId: "minecraft:player", mode: "Adventure", location: { x: -6, y: 0, z: 0 } })
    ];
    const excluded = [
        f.entity({ typeId: "minecraft:player", mode: "Creative" }),
        f.entity({ typeId: "minecraft:player", mode: "Spectator" }),
        f.entity({ health: 0 }),
        f.entity({ typeId: "aethelgard:ruin_echo" }),
        f.entity({ typeId: "minecraft:arrow", family: ["projectile"] }),
        f.entity({ dim: f.dimension("nether") })
    ];
    for (const target of [...accepted, ...excluded]) f.mark(target);
    f.pull.cast(f.caster); f.tick();
    for (const target of accepted) assert.equal(target.impulses.length, 1);
    for (const target of excluded) assert.equal(target.impulses.length, 0);
});

test("physics sweep: near/far targets enter melee range without crossing the caster or receiving damage/teleports", async () => {
    for (const drag of [0.55, 0.91, 0.98, 1]) {
        const f = await pullFixture();
        const targets = [];
        for (const d of [1, 1.8, 1.9, 2, 3, 5, 7, 10, 15, 20]) {
            for (const angle of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
                for (const radialVelocity of [-2, 0, 2]) {
                    const direction = { x: Math.cos(angle), z: Math.sin(angle) };
                    const target = f.entity({ location: { x: direction.x * d, y: 0, z: direction.z * d } });
                    target.velocity = { x: direction.x * radialVelocity, y: 0, z: direction.z * radialVelocity };
                    f.mark(target);
                    targets.push({ target, direction, initialDistance: d });
                }
            }
        }
        f.pull.cast(f.caster);
        for (let t = 0; t <= f.config.durationTicks; t++) {
            f.tick(drag);
            for (const { target, direction, initialDistance } of targets) {
                const side = target.location.x * direction.x + target.location.z * direction.z;
                assert.ok(side >= Math.min(initialDistance, f.config.stopDistance) - 0.15, `crossed stop ring: drag=${drag}, d=${initialDistance}, t=${t}, position=${side}`);
            }
        }
        for (const { target, initialDistance } of targets) {
            assert.ok(Math.hypot(target.location.x, target.location.z) <= 2.05, `outside melee: drag=${drag}, d=${initialDistance}`);
            assert.equal(target.health.currentValue, 20);
            assert.equal(target.damages.length, 0);
            assert.equal(target.teleports.length, 0);
        }
        assert.equal(f.activeCasting.has(f.caster.id), false);
    }
});

test("airborne targets within 20 blocks converge vertically into melee range", async () => {
    const f = await pullFixture();
    const target = f.entity({ location: { x: 12, y: 16, z: 0 } });
    target.isOnGround = false;
    f.mark(target); f.pull.cast(f.caster);
    for (let t = 0; t < f.config.durationTicks; t++) f.tick();
    assert.ok(Math.hypot(target.location.x, target.location.y) < 2.5);
    assert.equal(target.damages.length, 0);
    assert.equal(target.teleports.length, 0);
});

test("walls block physical movement and a stuck target never falls back to teleportation", async () => {
    const f = await pullFixture();
    const target = f.entity({ location: { x: 8, y: 0, z: 0 } });
    f.mark(target); f.pull.cast(f.caster);
    for (let t = 0; t <= f.config.durationTicks; t++) f.tick(0.91, next => next.x < 5);
    assert.ok(target.location.x >= 5);
    assert.equal(target.teleports.length, 0);
    assert.equal(target.damages.length, 0);
    assert.equal(f.activeCasting.size, 0);
});

test("empty cast and low mana do not spend mana, lock casting or create visual effects", async () => {
    const f = await pullFixture();
    assert.equal(f.pull.cast(f.caster), false);
    assert.equal(f.mana.get(f.caster), 1000);
    assert.match(f.caster.messages.at(-1), /radius 20 blok/);
    assert.equal(f.sounds.length, 0);
    const target = f.entity({ location: { x: 6, y: 0, z: 0 } });
    f.mark(target);
    f.mana.spend(f.caster, 901);
    assert.equal(f.pull.cast(f.caster), false);
    assert.equal(f.mana.get(f.caster), 99);
    assert.equal(f.caster.messages.at(-1), "§cNot enough Mana for Gravitation Pull! (Requires 100 Mana)");
    assert.deepEqual(f.sounds.map(sound => sound.id), ["note.bass"]);
    assert.equal(f.activeCasting.size, 0);
    assert.equal(f.particles.length, 0);
});

test("charges 100 mana once and plays cast sounds with inward vanilla white smoke", async () => {
    const f = await pullFixture();
    for (let i = 0; i < 25; i++) {
        const target = f.entity({ location: { x: 8, y: 0, z: 0 } });
        f.mark(target);
    }
    assert.equal(f.pull.cast(f.caster), true);
    assert.equal(f.pull.cast(f.caster), false);
    assert.equal(f.mana.get(f.caster), 900);
    assert.deepEqual(f.sounds.map(sound => sound.id), ["beacon.activate", "mob.breeze.inhale"]);
    assert.deepEqual(f.sounds[1].location, f.caster.location);
    const frameSize = 16 + 3 * f.config.maxVisualTargets;
    assert.equal(f.particles.length, frameSize);
    const radius = particle => Math.hypot(particle.location.x, particle.location.z);
    const ringRadii = [radius(f.particles[0])];
    const trailDistances = [radius(f.particles[16])];
    for (let t = 0; t < 9; t++) {
        f.tick();
        if ((t + 1) % f.config.particleIntervalTicks === 0) {
            const frameStart = f.particles.length - frameSize;
            ringRadii.push(radius(f.particles[frameStart]));
            trailDistances.push(radius(f.particles[frameStart + 16]));
        }
    }
    assert.ok(f.particles.every(particle => particle.id === "minecraft:white_smoke_particle"));
    assert.equal(ringRadii[0], 20);
    for (let i = 1; i < ringRadii.length; i++) {
        assert.ok(ringRadii[i] < ringRadii[i - 1]);
        assert.ok(trailDistances[i] < trailDistances[i - 1]);
    }
});

test("Chronos-frozen targets are skipped on cast and during a pull", async () => {
    const f = await pullFixture();
    const target = f.entity({ location: { x: 8, y: 0, z: 0 } });
    f.mark(target); f.frozen.add(target.id);
    assert.equal(f.pull.cast(f.caster), false);
    f.frozen.clear();
    assert.equal(f.pull.cast(f.caster), true);
    f.frozen.add(target.id); f.tick();
    assert.equal(target.impulses.length, 0);
    assert.equal(f.activeCasting.size, 0);
});

test("arrival stops controlling the victim so subsequent attack knockback is preserved", async () => {
    const f = await pullFixture();
    const target = f.entity({ location: { x: 2, y: 0, z: 0 } });
    f.mark(target); f.pull.cast(f.caster);
    for (let t = 0; t < 10; t++) f.tick();
    const count = target.impulses.length;
    target.velocity.x = 1.2;
    f.tick();
    assert.equal(target.impulses.length, count);
    assert.ok(target.velocity.x > 1);
});

test("mark expiration, death, invalidation, radius escape, dimension changes and losing the Catalyst release targets", async () => {
    const changes = [
        (f, target) => { for (let t = 0; t < 200; t++) f.selector.update(f.players); },
        (f, target) => { target.health.currentValue = 0; },
        (f, target) => { target.isValid = false; },
        (f, target) => { target.location.x = 21; },
        (f, target) => { target.dimension = f.dimension("nether"); },
        (f, target) => { f.caster.inventory.slots = []; }
    ];
    for (const change of changes) {
        const f = await pullFixture();
        const target = f.entity({ location: { x: 8, y: 0, z: 0 } });
        f.mark(target); f.pull.cast(f.caster); change(f, target); f.tick();
        assert.equal(target.impulses.length, 0);
        assert.equal(f.pull.isPullingTarget(f.caster.id, target.id), false);
        assert.equal(f.activeCasting.size, 0);
    }
});

test("cancel, death/disconnect and caster dimension changes release locks and target ownership", async () => {
    for (const change of [
        f => f.pull.cancel(f.caster.id),
        f => { f.caster.health.currentValue = 0; },
        f => { f.players.splice(f.players.indexOf(f.caster), 1); },
        f => { f.caster.dimension = f.dimension("nether"); }
    ]) {
        const f = await pullFixture();
        const target = f.entity({ location: { x: 8, y: 0, z: 0 } });
        f.mark(target); f.pull.cast(f.caster); change(f); f.tick();
        assert.equal(f.activeCasting.size, 0);
        assert.equal(f.pull.isPullingTarget(f.caster.id, target.id), false);
    }
});

test("two casters cannot stack conflicting impulses on the same target; cleanup allows a subsequent owner", async () => {
    const f = await pullFixture();
    const other = f.entity({ typeId: "minecraft:player", catalyst: true, location: { x: -1, y: 0, z: 0 } });
    const target = f.entity({ location: { x: 8, y: 0, z: 0 } });
    f.mark(target); f.mark(target, other);
    assert.equal(f.pull.cast(f.caster), true);
    assert.equal(f.pull.cast(other), false);
    f.tick();
    assert.equal(target.impulses.length, 1);
    f.pull.cancel(f.caster.id);
    assert.equal(f.pull.cast(other), true);
    f.pull.forgetEntity(target.id);
    assert.equal(f.activeCasting.size, 0);
});

test("an unloaded/unsupported target cannot prevent another target from being pulled", async () => {
    const f = await pullFixture();
    const failed = f.entity({ location: { x: 6, y: 0, z: 0 } });
    const good = f.entity({ location: { x: -6, y: 0, z: 0 } });
    failed.applyImpulse = () => { throw new Error("Unsupported impulse"); };
    f.mark(failed); f.mark(good); f.pull.cast(f.caster); f.tick();
    assert.equal(good.impulses.length, 1);
    assert.equal(f.pull.isPullingTarget(f.caster.id, failed.id), false);
    assert.equal(f.pull.isPullingTarget(f.caster.id, good.id), true);
});
