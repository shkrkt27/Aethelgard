import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, existsSync } from "node:fs";
import { WARAXE } from "../Aethelgard BP/scripts/weapons/feixiao_waraxe.js";
import { recoverTempestCamera } from "../Aethelgard BP/scripts/weapons/feixiao_effects.js";
import { setup } from "./support/tempest.mjs";
import { FEIXIAO_COMBO_STAGES, tempestDamage } from "../Aethelgard BP/scripts/weapons/feixiao_combat_math.js";

test("basic attacks have independent base damage and keep the ten-block piercing shot", () => {
    assert.deepEqual(FEIXIAO_COMBO_STAGES.map(stage => stage.damage), [15, 15, 15, 20]);
    assert.equal(FEIXIAO_COMBO_STAGES[3].range, 10);
});

test("one click locks both strikes, scales their base damage and launches a light target", () => {
    const f = setup();
    assert.equal(WARAXE.axeDamage, 25);
    assert.equal(WARAXE.thrustDamage, 30);
    assert.equal(f.cast(), true);
    assert.equal(f.cast(), false);
    assert.deepEqual(f.player.strength, { name:"strength", duration:600, amplifier:1, showParticles:false });
    assert.equal(f.flags.get("aethelgard_axe_form"), 28);
    f.player.getEntitiesFromViewDirection = () => [{ entity: { ...f.mob, id: "other" }, distance: 1 }];
    f.until(23);
    assert.equal(f.camera(), true);
    assert.equal(f.launches.length, 1);
    assert.equal(f.rigs.length, 1);
    assert.equal(f.rigs[0].tick, WARAXE.impact);
    assert.equal(f.rigs[0]["aethelgard:strike"], 5);
    assert.equal(f.rigs[0].point.y, 64);
    assert.ok(f.launches[0] > 0);
    f.mob.location = { x: 1, y: 66, z: 8 };
    f.until(54);
    assert.deepEqual(f.hits, [[22, "victim", 43], [38, "victim", 53]]);
    const { x, y, z } = f.player.location;
    assert.ok(Math.abs(Math.hypot(x-1, z-8) - 5) < 1e-6);
    assert.equal(y, 64);
    assert.ok(z > 8);
    assert.ok(f.moves.every(move => move.opts.checkForBlocks && !move.opts.keepVelocity));
    assert.equal(f.activeCasting.size, 0);
    assert.equal(f.camera(), false);
    assert.equal(f.flags.get("aethelgard_axe_form"), 0);
});

test("Waraxe reaches twelve blocks and Thunderhunt still ends five blocks beyond the target", () => {
    const f = setup();
    f.mob.location.z = 12;
    f.player.getEntitiesFromViewDirection = opts => {
        assert.equal(opts.maxDistance, 12);
        return [{ entity: f.mob, distance: 12 }];
    };
    assert.ok(f.cast());
    f.until(WARAXE.end);
    assert.deepEqual(f.hits.map(hit => hit[2]), [43, 53]);
    assert.equal(f.player.location.z, 17);
});

test("assault is free of mana dependencies and cooldown survives cancellation for exactly 200 ticks", () => {
    const f = setup();
    f.cast();
    f.until(4);
    f.skill.cancel(f.player.id);
    assert.equal(f.camera(), false);
    f.until(199);
    assert.equal(f.cast(), false);
    f.until(200);
    assert.equal(f.cast(), true);
    assert.equal(f.hits.length, 0);
});

test("no aim, protected, distant, hidden or frozen targets cannot start or consume the skill", () => {
    const f = setup();
    f.player.getEntitiesFromViewDirection = () => [];
    assert.equal(f.cast(), false);
    assert.equal(f.cast({ ...f.mob, protected: true }), false);
    assert.equal(f.cast({ ...f.mob, location: { x: 0, y: 64, z: 12.01 } }), false);
    const ray = f.dim.getBlockFromRay;
    f.dim.getBlockFromRay = () => ({ block: {} });
    assert.equal(f.cast(f.mob), false);
    f.dim.getBlockFromRay = ray;
    f.permissions.blocked = true;
    assert.equal(f.cast(f.mob), false);
    assert.equal(f.player.strength, undefined);
    f.permissions.blocked = false;
    assert.equal(f.cast(f.mob), true);
});

test("heavy foes take damage without scripted launch", () => {
    const f = setup();
    f.mob.typeId = "minecraft:warden";
    f.cast(f.mob);
    f.until(54);
    assert.equal(f.hits.length, 2);
    assert.deepEqual(f.launches, []);
});

test("a lethal axe hit allows the visual pass but cannot hurt an unrelated target", () => {
    const f = setup();
    f.mob.hp = 20;
    f.cast();
    f.until(54);
    assert.equal(f.hits.length, 1);
    assert.equal(f.player.location.z, 12);
    assert.equal(f.sounds.length, 2);
});

test("no teleport onto a cliff, lava, or through a wall behind the victim", () => {
    for (const danger of ["cliff", "lava", "wall"]) {
        const f = setup();
        f.cast();
        f.until(30);
        const start = f.player.location;
        f.dim.getBlockFromRay = (p, d, opts) => {
            if (d.y === -1) return danger === "cliff" ? undefined : { block: { isLiquid: danger === "lava" } };
            if (danger === "wall" && opts.maxDistance > 3) return { block: {} };
        };
        f.until(54);
        assert.deepEqual(f.player.location, start);
        assert.equal(f.hits.length, 2);
    }
});

test("no follow-up when the target is protected, a new wall intervenes or the item is put away", () => {
    for (const interrupt of [f => f.mob.protected = true, f => f.permissions.holding = false,
        f => f.dim.getBlockFromRay = () => ({ block: {} }), f => f.mob.dimension = {id:"nether"}]) {
        const f = setup();
        f.cast();
        f.until(25);
        interrupt(f);
        f.until(55);
        assert.equal(f.hits.length, 1);
        assert.equal(f.activeCasting.size, 0);
        assert.equal(f.camera(), false);
    }
});

test("no Strength leaves the base untouched and a longer existing Strength II is preserved", () => {
    const f = setup();
    assert.equal(tempestDamage(f.player, WARAXE.axeDamage), 25);
    assert.equal(tempestDamage(f.player, WARAXE.thrustDamage), 30);
    f.player.strength = { amplifier: 1, duration: 780 };
    f.cast();
    assert.equal(f.player.strength.duration, 780);
});

test("camera recovery works after an interrupted cinematic", () => {
    const f = setup();
    f.cast();
    f.until(4);
    assert.equal(f.camera(), true);
    recoverTempestCamera(f.player);
    assert.equal(f.camera(), false);
});

test("both views, particle bursts, sound files and the two timing cues are wired to the RP", () => {
    const f = setup();
    f.cast();
    f.until(54);
    const rp = new URL("../Aethelgard RP/", import.meta.url);
    const read = path => JSON.parse(readFileSync(new URL(path, rp)));
    const poses = read("animations/player/feixiao_waraxe.animation.json").animations;
    assert.equal(f.poses.length, 2);
    for (const name of f.poses) assert.equal(poses[name].animation_length, WARAXE.end / 20);
    const defs = read("sounds/sound_definitions.json").sound_definitions;
    assert.deepEqual(f.sounds, [[0,"aethelgard.feixiao.waraxe"], [28,"aethelgard.feixiao.thunderhunt"]]);
    for (const [, id] of f.sounds) {
        const ogg = readFileSync(new URL(defs[id].sounds[0].name + ".ogg", rp));
        assert.equal(ogg.toString("ascii",0,4), "OggS");
    }
    const ids = new Set(f.particles.map(p => p.id));
    assert.equal(ids.size, 7);
    for (const id of ids) {
        const folder = id.startsWith("aethelgard:gravity_") ? "gravitation_pull" : "feixiao";
        const desc = read("particles/" + folder + "/" + id.split(":")[1] + ".particle.json").particle_effect.description;
        assert.equal(desc.identifier, id);
        assert.ok(existsSync(new URL(desc.basic_render_parameters.texture + ".png", rp)));
    }
    for (const p of f.particles) assert.ok(Object.values(p.at).every(Number.isFinite));
});
