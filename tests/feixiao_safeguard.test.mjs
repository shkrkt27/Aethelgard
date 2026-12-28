import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createSafeguard, hasSafeguard, SAFEGUARD_ARMOR } from "../Aethelgard BP/scripts/weapons/feixiao_safeguard.js";
import { FEIXIAO_GUNBLADES } from "../Aethelgard BP/scripts/weapons/feixiao_combat_math.js";
import { setup } from "./support/tempest.mjs";

class Stack {
    constructor(typeId) {
        this.typeId = typeId;
        this.props = {};
        this.durability = { damage: 0 };
    }
    getDynamicProperty(name) { return this.props[name]; }
    setDynamicProperty(name, value) { this.props[name] = value; }
    getComponent(name) {
        if (name === "minecraft:durability") return this.durability;
        if (name === "minecraft:enchantable") return {
            addEnchantment: ({ type, level }) => this.enchant = [type.id, level]
        };
        if (name === "minecraft:inventory") return { container: {
            setItem: (slot, stack) => { assert.equal(slot, 0); this.saved = copy(stack); },
            getItem: slot => slot === 0 ? copy(this.saved) : undefined
        }};
    }
}

function copy(item) {
    return item && Object.assign(new Stack(item.typeId), structuredClone(item));
}

function fixture() {
    const slots = { Mainhand: new Stack(FEIXIAO_GUNBLADES) };
    const equipment = {
        getEquipment(slot) { return copy(slots[slot]); },
        getEquipmentSlot(slot) {
            return { hasItem: () => !!slots[slot], typeId: slots[slot]?.typeId, getItem: () => copy(slots[slot]) };
        },
        setEquipment(slot, stack) {
            if (slot === this.reject) return false;
            slots[slot] = copy(stack);
            if (slot === this.strip && stack?.saved) delete slots[slot].saved;
            return true;
        }
    };
    const queued = [], impulses = [], messages = [], commands = [];
    const props = new Map();
    const system = { currentTick: 0, run: fn => queued.push(fn) };
    const api = { system, ItemStack: Stack, ItemLockMode: { slot: "slot" }, EnchantmentTypes: { get: id => ({ id }) } };
    const guard = createSafeguard(api);
    const player = {
        id: "tester", typeId: "minecraft:player", isValid: true, dimension: { id: "overworld" },
        location: { x: 1, y: 65, z: 2 }, velocity: { x: 0, y: 0, z: 0 },
        getComponent(name) {
            if (name === "minecraft:equippable") return equipment;
            if (name === "minecraft:health") return { currentValue: 20 };
            if (name === "minecraft:inventory") throw new Error("Inventory is full");
        },
        getVelocity() { return { ...this.velocity }; },
        applyImpulse(delta) {
            impulses.push(delta);
            for (const axis of ["x","y","z"]) this.velocity[axis] += delta[axis];
        },
        sendMessage(msg) { messages.push(msg); },
        getDynamicProperty(key) { return props.get(key); },
        setDynamicProperty(key,value) { props.set(key, value); },
        runCommand(command) {
            commands.push(command);
            this.effect = { duration: -1, amplifier: Number(command.split(" ")[4]), showParticles: false };
            return { successCount: 1 };
        },
        getEffect() { return this.effect; },
        addEffect(name, duration, options) { assert.equal(name, "resistance"); this.effect = {duration, ...options}; },
        removeEffect(name) { assert.equal(name, "resistance"); this.effect = undefined; }
    };
    return {
        api, guard, slots, player, equipment, messages, commands, impulses,
        update(tick, boundary = false) { system.currentTick = tick; guard.update(player, tick, boundary); },
        release(tick = 3) { slots.Mainhand = undefined; this.update(tick); },
        hurt(cause = "entityAttack") { return { hurtEntity: player, damageSource: {cause}, damage: 9, cancel: false }; },
        flush() { system.currentTick++; for (const fn of queued.splice(0)) fn(); }
    };
}

test("Safeguard has 20 armor points, four slots sharing a shield icon and no visible armor model", () => {
    const read = file => JSON.parse(readFileSync(new URL("../Aethelgard " + file, import.meta.url)));
    const atlas = read("RP/textures/item_texture.json").texture_data;
    const icon = atlas.aethelgard_safeguard_armor.textures;
    const png = readFileSync(new URL("../Aethelgard RP/" + icon + ".png", import.meta.url));
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20), png[25]], [40, 40, 6]);
    const expected = [[3,407,"head"],[8,592,"torso"],[6,555,"legs"],[3,481,"feet"]];
    const mesh = read("RP/models/entity/safeguard.geo.json")["minecraft:geometry"][0];
    assert.ok(mesh.bones.every(b => !b.cubes && !b.poly_mesh));
    assert.equal(SAFEGUARD_ARMOR.reduce((sum, p) => sum + p.defense, 0), 20);
    for (const [index, {slot, typeId, defense}] of SAFEGUARD_ARMOR.entries()) {
        const name = typeId.split(":")[1];
        const item = read("BP/items/" + name + ".json")["minecraft:item"];
        const c = item.components;
        assert.equal(item.description.identifier, typeId);
        assert.equal(item.description.menu_category.category, "none");
        assert.equal(c["minecraft:icon"].textures.default, "aethelgard_safeguard_armor");
        assert.equal(c["minecraft:wearable"].slot, "slot.armor." + slot.toLowerCase());
        assert.equal(c["minecraft:wearable"].protection, defense);
        assert.deepEqual([defense,c["minecraft:durability"].max_durability,c["minecraft:enchantable"].slot.slice(6)], expected[index]);
        assert.equal(c["minecraft:storage_item"].max_slots, 1);
        assert.equal(c["minecraft:bundle_interaction"], undefined);
        const rp = read("RP/attachables/" + name + ".json")["minecraft:attachable"].description;
        assert.equal(rp.identifier, typeId);
        assert.equal(rp.geometry.default, mesh.description.identifier);
        assert.equal(rp.render_controllers[0]["controller.render.default"], "0.0");
    }
});

test("holding in the main hand equips four locked Protection IV pieces and one hidden effect", () => {
    const f = fixture();
    f.update(0);
    for (const {slot, typeId} of SAFEGUARD_ARMOR) {
        const item = f.slots[slot];
        assert.equal(item.typeId, typeId);
        assert.deepEqual(item.enchant, ["minecraft:protection", 4]);
        assert.equal(item.lockMode, "slot");
        assert.ok(item.keepOnDeath && item.durability.unbreakable);
    }
    for (let tick = 1; tick <= 200; tick++) f.update(tick);
    assert.deepEqual(f.commands, ["effect @s resistance infinite 3 true"]);
    assert.equal(f.player.effect.amplifier, 3);
    f.slots.Head = undefined;
    f.player.effect = undefined;
    f.update(201);
    assert.equal(f.slots.Head.typeId, SAFEGUARD_ARMOR[0].typeId);
    assert.equal(f.player.effect.amplifier, 3);
    f.slots.Offhand = f.slots.Mainhand;
    f.release(202);
    assert.equal(hasSafeguard(f.player), false);
    assert.equal(f.player.effect, undefined);
    for (const {slot} of SAFEGUARD_ARMOR) assert.equal(f.slots[slot], undefined);
});

test("old armor, Elytra and locked Susano pieces return without relying on free inventory slots or JS state", () => {
    const f = fixture();
    const originals = {
        Head: Object.assign(new Stack("minecraft:netherite_helmet"), {nameTag:"Winds", durability:{damage:93}, enchant:["minecraft:mending",1]}),
        Chest: Object.assign(new Stack("minecraft:elytra"), {props:{owner:"tester"}, lore:["Rare"]}),
        Feet: Object.assign(new Stack("aethelgard:susano_boots"), {lockMode:"slot", keepOnDeath:true})
    };
    Object.assign(f.slots, originals);
    f.update(1);
    assert.equal(f.messages.length, 0);
    assert.ok(SAFEGUARD_ARMOR.every(p => f.slots[p.slot].typeId === p.typeId));
    f.guard.forget(f.player.id);
    f.slots.Mainhand = new Stack("minecraft:stick");
    createSafeguard(f.api).update(f.player, 2);
    assert.equal(f.player.effect, undefined);
    for (const { slot } of SAFEGUARD_ARMOR) assert.deepEqual(f.slots[slot], originals[slot]);
});

test("a rejected write or a storage failure restores the whole set and retries safely", t => {
    t.mock.method(console, "warn", () => {});
    for (const mode of ["reject","strip"]) {
        const f = fixture();
        const prior = { Head: new Stack("minecraft:diamond_helmet"), Legs: new Stack("minecraft:iron_leggings") };
        Object.assign(f.slots, prior);
        f.equipment[mode] = "Legs";
        f.update(0);
        f.update(1);
        assert.equal(f.messages.length, 1);
        for (const {slot} of SAFEGUARD_ARMOR) assert.deepEqual(f.slots[slot], prior[slot]);
        delete f.equipment[mode];
        f.update(20);
        assert.equal(f.slots.Head.typeId, SAFEGUARD_ARMOR[0].typeId);
        f.equipment.reject = "Head";
        f.release(21);
        assert.equal(f.player.effect, undefined);
        delete f.equipment.reject;
        f.update(41);
        for (const {slot} of SAFEGUARD_ARMOR) assert.deepEqual(f.slots[slot], prior[slot]);
    }
});

test("a short, continuously refreshed hidden effect works when commands are disabled", () => {
    const f = fixture();
    f.player.runCommand = () => { throw new Error("disabled"); };
    for (let i = 0; i < 500; i++) {
        f.update(i);
        assert.equal(f.player.effect.amplifier, 3);
        assert.equal(f.player.effect.showParticles, false);
        assert.ok(f.player.effect.duration-- > 0);
    }
    f.release(500);
    assert.equal(f.player.effect, undefined);
});

test("release preserves stronger effects and restores only unexpired resistance", () => {
    for (const amplifier of [0,1,3,4]) {
        const f = fixture();
        f.player.effect = {amplifier, duration: 150};
        f.update(10);
        assert.equal(f.player.effect.amplifier, Math.max(3,amplifier));
        f.release(60);
        assert.equal(f.player.effect.amplifier, amplifier);
        if (amplifier < 3) assert.equal(f.player.effect.duration, 100);
    }
    const f = fixture();
    f.player.effect = { amplifier: 0, duration: 20000000 };
    f.update(0, true);
    f.release();
    assert.equal(f.player.effect, undefined);
});

test("physical impacts preserve running and jumping velocity without cancelling damage", () => {
    for (const cause of ["entityAttack","projectile","entityExplosion","blockExplosion","sonicBoom","ramAttack"]) {
        const f = fixture(), event = f.hurt(cause);
        f.player.velocity = {x:0.125,y:0.25,z:0};
        f.guard.beforeHurt(event);
        f.player.velocity = {x:0.5,y:0.75,z:-0.5};
        f.guard.afterHurt(event);
        assert.deepEqual(f.player.velocity,{x:0.125,y:0.25,z:0});
        assert.equal(event.cancel,false);
        assert.equal(event.damage,9);
    }
});

test("late impacts respect weapon switches, dash and non-combat damage", () => {
    for (const name of ["delayed", "switch", "dash", "fire"]) {
        const f = fixture(), event = f.hurt(name === "fire" ? "fire" : "entityAttack");
        f.guard.beforeHurt(event);
        f.guard.afterHurt(event);
        if (name === "switch") f.release();
        if (name === "dash") f.player.location = { x: 6, y: 65, z: 2 };
        f.player.velocity = {x:0.5,y:0.5,z:0};
        f.flush();
        assert.equal(f.impulses.length, name === "delayed" ? 1 : 0);
    }
});

test("Waraxe damages a Safeguard holder but never launches them", () => {
    const f = setup();
    const component = f.mob.getComponent.bind(f.mob);
    f.mob.typeId = "minecraft:player";
    f.mob.getComponent = name => name === "minecraft:equippable" ? fixture().equipment : component(name);
    assert.ok(f.cast());
    f.until(26);
    assert.equal(f.hits.length, 1);
    assert.equal(f.launches.length, 0);
});

test("a client that ignores impulses stops knockback with a checked teleport", () => {
    const f = fixture(), event = f.hurt();
    let destination;
    f.player.applyImpulse = () => {};
    f.player.tryTeleport = (p, opts) => {
        assert.deepEqual(opts, { checkForBlocks: true, keepVelocity: false });
        destination = p;
        return true;
    };
    f.guard.beforeHurt(event);
    f.player.velocity.x = 0.6;
    f.guard.afterHurt(event);
    assert.deepEqual(destination, f.player.location);
});

test("switching away never removes a different item in an armor slot or a stronger replacement effect", () => {
    const f = fixture();
    f.update(0);
    f.slots.Feet = new Stack("minecraft:diamond_boots");
    f.player.effect = { amplifier: 5, duration: 600 };
    f.release(5);
    assert.equal(f.slots.Feet.typeId,"minecraft:diamond_boots");
    assert.equal(f.player.effect.amplifier,5);
    for (const slot of ["Head","Chest","Legs"]) assert.equal(f.slots[slot], undefined);
});
