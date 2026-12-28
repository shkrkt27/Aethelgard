import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { HEAVEN_BINDS as skill } from "../Aethelgard BP/scripts/weapons/feixiao_heaven_binds.js";
import { setup } from "./support/tempest.mjs";

function lookAway(f) {
    f.player.isSneaking = true;
    f.player.getEntitiesFromViewDirection = () => [];
}

function putOnCooldown(f, player, ...skills) {
    for (const attack of skills) {
        assert.equal(attack.cast(player, 0, f.mob), true);
        attack.cancel(player.id);
    }
}

test("a single untargeted crouch use resets only the caster's Waraxe and Irontalon immediately", () => {
    const f = setup();
    const other = { ...f.player, id: "other" };
    for (const player of [f.player, other]) putOnCooldown(f, player, f.axe, f.talon, f.passing);
    lookAway(f);
    f.use();
    f.use();
    f.player.isSneaking = false;
    f.player.getEntitiesFromViewDirection = () => [{ entity: f.mob, distance: 7 }];
    f.until(1);
    assert.ok(f.heaven.isActive("caster"));
    for (const attack of [f.axe, f.talon]) {
        assert.match(attack.hud("caster", 1), /Ready/);
        assert.doesNotMatch(attack.hud("other", 1), /Ready/);
    }
    assert.match(f.passing.hud("caster", 20), /7.0s/);
    assert.match(f.heaven.hud("other", 1), /Ready/);
    assert.equal(f.poses.filter(name => name.endsWith(".heaven_binds")).length, 2);
    f.until(51);
    assert.match(f.controls.hud("caster", 51), /Heaven Binds 21\.5s/);
    assert.doesNotMatch(f.controls.hud("caster", 51), /Dash|Mana/i);
    assert.deepEqual(f.hits, []);
    assert.deepEqual(f.moves, []);
});

test("the 24-second cooldown survives interruption and a rejected reset leaves attacks cooling down", () => {
    const f = setup();
    assert.equal(skill.cooldown, 480);
    lookAway(f);
    assert.ok(f.heaven.cast(f.player, 0));
    f.until(11);
    assert.equal(f.camera(), true);
    f.controls.cancel("caster");
    assert.equal(f.camera(), false);
    assert.equal(f.activeCasting.size, 0);
    f.until(300);
    assert.ok(f.axe.cast(f.player, 300, f.mob));
    f.axe.cancel("caster");
    f.until(478);
    f.use();
    f.until(479);
    assert.equal(f.heaven.isActive("caster"), false);
    assert.doesNotMatch(f.axe.hud("caster", 479), /Ready/);
    f.use();
    f.until(480);
    assert.ok(f.heaven.isActive("caster"));
    assert.match(f.axe.hud("caster", 480), /Ready/);
});

test("an aimed crouch use selects Irontalon even if the player turns before the next tick", () => {
    const f = setup();
    f.player.isSneaking = true;
    f.mob.location.z = 12;
    f.player.getEntitiesFromViewDirection = opts => {
        assert.equal(opts.maxDistance, 12);
        assert.equal(opts.ignoreBlockCollision, false);
        return [{ entity: f.mob, distance: 12 }];
    };
    f.use();
    lookAway(f);
    f.use();
    f.until(1);
    assert.ok(f.talon.isActive("caster"));
    assert.match(f.heaven.hud("caster", 1), /Ready/);
});

test("a cooldown, high target or unsafe landing cannot turn a failed Irontalon into a reset", () => {
    for (const reason of ["cooldown", "height", "lava"]) {
        const f = setup();
        f.player.isSneaking = true;
        if (reason === "cooldown") putOnCooldown(f, f.player, f.talon);
        if (reason === "height") f.mob.location.y += 3;
        if (reason === "lava") f.dim.getBlockFromRay = (p, d) => d.y === -1
            ? { block: { typeId: "minecraft:lava", isLiquid: true } } : undefined;
        f.use();
        f.until(1);
        assert.equal(f.activeCasting.size, 0, reason);
        assert.match(f.heaven.hud("caster", 1), /Ready/, reason);
    }
});

test("protected and tame entities are not enemies for either click event", () => {
    for (const direct of [true, false]) {
        const f = setup();
        f.player.isSneaking = true;
        const pet = { ...f.mob, getComponent: id => id === "minecraft:tameable"
            ? { tamedToPlayerId: f.player.id } : f.mob.getComponent(id) };
        f.player.getEntitiesFromViewDirection = () => [
            { entity: { ...f.mob, protected: true }, distance: 2 }, { entity: pet, distance: 7 }
        ];
        f.use(direct ? pet : undefined);
        f.until(1);
        assert.ok(f.heaven.isActive("caster"));
        assert.match(f.talon.hud("caster", 1), /Ready/);
    }
});

test("both refreshed attacks can interrupt the pose, and the reset is never applied twice", () => {
    for (const crouch of [true, false]) {
        const f = setup();
        const followUp = crouch ? f.talon : f.axe;
        putOnCooldown(f, f.player, f.axe, f.talon);
        lookAway(f);
        f.use();
        f.until(3);
        f.use();
        f.until(4);
        assert.ok(f.heaven.isActive("caster"));
        f.player.isSneaking = crouch;
        f.use(f.mob);
        f.until(5);
        assert.equal(f.heaven.isActive("caster"), false);
        assert.equal(f.camera(), false);
        assert.ok(followUp.isActive("caster"));
        assert.equal(f.activeCasting.size, 1);
        f.until(65);
        assert.match(followUp.hud("caster", 65), /7\.0s/);
        assert.match(f.heaven.hud("caster", 65), /20\.8s/);
    }
});

test("blocked, dead, changed dimension or empty-handed users cannot reset either cooldown", () => {
    for (const reason of ["blocked", "dead", "dimension", "empty", "slot"]) {
        const f = setup();
        putOnCooldown(f, f.player, f.axe, f.talon);
        lookAway(f);
        f.use();
        if (reason === "blocked") f.permissions.blocked = true;
        if (reason === "dead") f.player.getComponent = () => ({ currentValue: 0 });
        if (reason === "dimension") f.player.dimension = { ...f.dim, id: "nether" };
        if (reason === "empty") f.permissions.holding = false;
        if (reason === "slot") f.controls.cancel("caster");
        f.until(2);
        assert.equal(f.activeCasting.size, 0);
        assert.match(f.heaven.hud("caster", 2), /Ready/);
        assert.doesNotMatch(f.talon.hud("caster", 2), /Ready/);
        assert.doesNotMatch(f.axe.hud("caster", 2), /Ready/);
    }
});

test("the flash, wind and pillar resolve to pack assets at the reference cues, then the camera returns", () => {
    const f = setup();
    lookAway(f);
    assert.ok(f.heaven.cast(f.player, 0));
    f.until(23);
    assert.ok(f.camera());
    assert.ok(f.particles.some(p => p.id === "aethelgard:feixiao_heaven_vortex"));
    f.until(29);
    assert.ok(f.sounds.some(([tick, name]) => tick === 24 && name === "aethelgard.tsukumo.refill"));
    const pillars = () => f.particles.filter(p => p.id === "aethelgard:feixiao_heaven_pillar");
    assert.equal(pillars().length, 0);
    f.until(30);
    assert.equal(pillars().length, 1);
    f.until(50);
    assert.equal(f.camera(), false);
    assert.equal(f.activeCasting.size, 0);
    assert.equal(f.rigs.length + f.hits.length + f.moves.length, 0);
    assert.ok(f.particles.every(p => Object.values(p.at).every(Number.isFinite)));

    const path = file => new URL("../Aethelgard RP/" + file, import.meta.url);
    const read = file => JSON.parse(readFileSync(path(file)));
    const poses = read("animations/player/feixiao_heaven_binds.animation.json").animations;
    assert.equal(f.poses.length, 2);
    for (const name of f.poses) {
        const animation = poses[name];
        assert.equal(animation.animation_length * 20, skill.end);
        for (const bone of ["leftItem", "rightItem"]) {
            const rotations = animation.bones[bone].rotation;
            assert.deepEqual(rotations["0.00"], rotations["2.50"]);
        }
    }
    for (const id of new Set(f.particles.map(p => p.id))) {
        const name = id.split(":")[1];
        const family = name.startsWith("gravity_") ? "gravitation_pull" : "feixiao";
        const def = read("particles/" + family + "/" + name + ".particle.json").particle_effect.description;
        assert.equal(def.identifier, id);
        assert.ok(existsSync(path(def.basic_render_parameters.texture + ".png")));
    }
    const sounds = read("sounds/sound_definitions.json").sound_definitions;
    for (const [, cue] of f.sounds) {
        for (const entry of sounds[cue].sounds) assert.ok(existsSync(path(entry.name + ".ogg")));
    }
});

test("putting the weapon away mid-pose stops future effects and releases the camera without refunding Heaven Binds", () => {
    const f = setup();
    lookAway(f);
    f.use();
    f.until(12);
    assert.ok(f.camera());
    const count = f.particles.length;
    f.permissions.holding = false;
    f.until(65);
    assert.equal(f.particles.length, count);
    assert.equal(f.camera(), false);
    assert.equal(f.activeCasting.size, 0);
    assert.doesNotMatch(f.heaven.hud("caster", 65), /Ready/);
});
