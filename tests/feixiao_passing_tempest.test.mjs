import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { setup } from "./support/tempest.mjs";
import { PASSING_TEMPEST as skill } from "../Aethelgard BP/scripts/weapons/feixiao_passing_tempest.js";

test("one crouched left click launches without a target or a second combo hit", () => {
    const f = setup();
    let aims = 0, sweeps = 0;
    f.player.getEntitiesFromViewDirection = () => { aims++; return []; };
    f.dim.getEntities = () => { sweeps++; return []; };
    f.player.isSneaking = true;
    f.attack();
    f.attack(); // Mining and swinging can both report the same click.
    f.player.isSneaking = false;
    assert.ok(f.passing.isActive(f.player.id));
    assert.equal(f.player.strength, undefined);
    assert.equal(f.axe.isActive(f.player.id), false);
    assert.equal(sweeps, 0);
    f.until(70);
    assert.equal(aims, 0);
    assert.equal(sweeps, 1);
    assert.equal(f.hits.length + f.moves.length + f.combos.length, 0);
    assert.equal(f.activeCasting.size, 0);
    assert.equal(f.camera(), false);
    assert.equal(f.rigs.length, 1);
    assert.equal(f.rigs[0].event, "aethelgard:tempest_claw");
    assert.equal(f.rigs[0]["aethelgard:strike"], 6);
    assert.ok(f.rigs[0].removed);
    assert.ok(f.particles.some(p => p.id === "aethelgard:feixiao_edge" && p.at.z > 11));
});

test("standing left click keeps the basic attack and right clicks never trigger Passing Tempest", () => {
    const f = setup();
    f.attack();
    assert.deepEqual(f.combos, [[0, "caster"]]);
    f.player.getEntitiesFromViewDirection = () => [];
    f.use();
    f.until(3);
    f.use();
    f.until(12);
    assert.equal(f.poses.length, 0);
    assert.match(f.passing.hud(f.player.id, 12), /Ready/);
});

test("right click casts Waraxe on the next update and crouch + right click keeps Irontalon", () => {
    for (const sneak of [false, true]) {
        const f = setup();
        f.player.getEntitiesFromViewDirection = () => [];
        f.player.isSneaking = sneak;
        f.use();
        f.use(f.mob);
        f.player.isSneaking = !sneak;
        f.until(1);
        assert.equal(f.axe.isActive(f.player.id), !sneak);
        assert.equal(f.talon.isActive(f.player.id), sneak);
        assert.match(f.passing.hud(f.player.id, 1), /Ready/);
        assert.equal(f.player.strength?.amplifier, sneak ? undefined : 1);
    }
});

test("crouched attacks during the 8-second cooldown do not start a combo or Waraxe", () => {
    const f = setup();
    f.player.isSneaking = true;
    f.attack();
    f.mob.hp = 0;
    f.dim.getEntities = () => [{ ...f.mob, id: "arrived", hp: 100 }];
    f.until(62);
    assert.deepEqual(f.hits, [[skill.impact, "arrived", 20]]);
    const hud = f.controls.hud(f.player.id, 62);
    assert.match(hud, /Waraxe.*Ready.*Irontalon.*Ready.*Passing Tempest 4\.9s/);
    assert.doesNotMatch(hud, /Dash|Mana/i);
    f.attack();
    f.until(159);
    f.attack();
    assert.equal(f.player.strength, undefined);
    assert.equal(f.poses.length, 2);
    assert.deepEqual(f.combos, []);
    f.until(160);
    f.attack();
    assert.ok(f.passing.isActive(f.player.id));
});

test("the 90-degree sweep hits all visible enemies out to twelve blocks exactly once", () => {
    const f = setup();
    const foe = (id, x, z, y = 64) => ({ ...f.mob, id, location: { x, y, z } });
    const pet = foe("pet", 0, 2);
    pet.getComponent = id => id === "minecraft:tameable" ? { tamedToPlayerId: f.player.id } : { currentValue: 20 };
    f.dim.getEntities = () => [
        f.player, pet, foe("near", 0, 0.6), foe("left", 4, 4), foe("right", -5, 6),
        foe("end", 0, 12), foe("behind", 0, -1), foe("flank", 6, 5), foe("outside", 0, 12.01),
        foe("high", 1, 5, 67), foe("wall", 0, 4), { ...foe("protected", 0, 5), protected: true }
    ];
    f.dim.getBlockFromRay = (_, d, opts) => opts.maxDistance === 4 && d.z === 1 ? { block: {} } : undefined;
    assert.ok(f.passing.cast(f.player, 0));
    f.until(skill.impact - 1);
    assert.equal(f.hits.length, 0);
    f.until(80);
    assert.deepEqual(f.hits, ["near", "left", "right", "end"].map(id => [skill.impact, id, 20]));
    assert.equal(f.mob.weakness, undefined);
});

test("aim and origin are fixed at release, Strength II applies once", () => {
    const f = setup();
    f.player.strength = { amplifier: 1 };
    f.mob.location = { x: -9, y: 64, z: 0 };
    f.passing.cast(f.player, 0);
    f.until(15);
    f.player.getRotation = () => ({ x: 60, y: 90 });
    f.until(skill.release);
    f.player.location.x = 5;
    f.player.getRotation = () => ({ x: 0, y: 0 });
    f.until(65);
    assert.deepEqual(f.hits, [[skill.impact, "victim", 36]]);
});

test("slot changes cancel pending clicks and clean up the claw, camera and cast before impact", () => {
    for (const at of [0, 19]) {
        const f = setup();
        if (at === 0) f.use(f.mob);
        else {
            f.player.isSneaking = true;
            f.attack();
        }
        f.until(at);
        f.controls.cancel(f.player.id);
        f.until(75);
        assert.equal(f.activeCasting.size + f.hits.length, 0);
        assert.equal(f.camera(), false);
        assert.equal(f.player.strength, undefined);
        if (at > 0) assert.equal(f.rigs[0].removed, at);
    }
});

test("both player poses, the timed claw and sound cues resolve in the pack", () => {
    const read = path => JSON.parse(readFileSync(new URL("../Aethelgard " + path, import.meta.url)));
    const f = setup();
    f.passing.cast(f.player, 0);
    f.until(65);
    const poses = read("RP/animations/player/feixiao_passing_tempest.animation.json").animations;
    assert.equal(f.poses.length, 2);
    for (const name of f.poses) {
        assert.equal(poses[name].animation_length * 20, skill.end);
        assert.deepEqual(poses[name].bones.rightItem.scale["3.0"], [1, 1, 1]);
    }
    const bp = read("BP/entities/feixiao_combo_fx.json")["minecraft:entity"];
    const client = read("RP/entity/feixiao_combo_fx.entity.json")["minecraft:client_entity"].description;
    const mesh = read("RP/models/entity/feixiao_tempest_claw.geo.json")["minecraft:geometry"][0];
    const motion = read("RP/animations/entities/feixiao_tempest_claw.animation.json").animations[client.animations.claw];
    assert.equal(mesh.description.identifier, client.geometry.claw);
    for (const b of Object.keys(motion.bones)) assert.ok(mesh.bones.some(n => n.name === b));
    assert.ok(bp.component_groups[f.rigs[0].event]["minecraft:timer"].time > motion.animation_length);
    const sounds = read("RP/sounds/sound_definitions.json").sound_definitions;
    assert.ok(f.sounds.length >= 3 && f.sounds.every(([, name]) => sounds[name]));
});
