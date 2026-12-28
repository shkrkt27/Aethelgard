import { createWaraxe } from "../../Aethelgard BP/scripts/weapons/feixiao_waraxe.js";
import { createIrontalon } from "../../Aethelgard BP/scripts/weapons/feixiao_irontalon.js";
import { createWaraxeEffects } from "../../Aethelgard BP/scripts/weapons/feixiao_waraxe_fx.js";
import { createIrontalonEffects } from "../../Aethelgard BP/scripts/weapons/feixiao_irontalon_fx.js";
import { createPassingTempest } from "../../Aethelgard BP/scripts/weapons/feixiao_passing_tempest.js";
import { createPassingTempestEffects } from "../../Aethelgard BP/scripts/weapons/feixiao_passing_tempest_fx.js";
import { createHeavenBinds } from "../../Aethelgard BP/scripts/weapons/feixiao_heaven_binds.js";
import { createHeavenBindsEffects } from "../../Aethelgard BP/scripts/weapons/feixiao_heaven_binds_fx.js";
import { createTempestControls } from "../../Aethelgard BP/scripts/weapons/feixiao_controls.js";

class Vars {
    setFloat(key, value) { this[key] = value; }
}

export function setup(irontalon = false) {
    let tick = 0, camera = false;
    const rigs = [], activeCasting = new Set(), hits = [], launches = [], moves = [], particles = [];
    const sounds = [], poses = [], combos = [], flags = new Map(), permissions = { holding: true, blocked: false };
    const dim = {
        id: "overworld",
        getPlayers: () => [player],
        getEntities: () => [player, mob],
        getBlockFromRay: (p, d) => d.y === -1 ? { block: { typeId: "minecraft:stone", location: { y: 63 } }, faceLocation: { y: 1 } } : undefined,
        getBlock: () => ({ isAir: true, typeId: "minecraft:air" }),
        spawnEntity(id, point) {
            const rig = {
                tick, id, point, setProperty(k,v) { this[k] = v; }, triggerEvent(event) { this.event = event; },
                teleport(at) { this.point = at; }, remove() { this.removed = tick; }
            };
            rigs.push(rig);
            return rig;
        },
        spawnParticle: (id, at, vars) => particles.push({ id, at, vars })
    };
    const mob = {
        id: "victim", typeId: "minecraft:zombie", dimension: dim,
        location: { x: 0, y: 64, z: 7 }, hp: 100,
        getComponent(id) { if (id === "minecraft:health") return { currentValue: this.hp }; },
        getEffect() { return this.weakness; },
        addEffect(name, duration, opts) { this.weakness = { name, duration, ...opts }; },
        getAABB: () => ({ extent: { x: .3, y: .9, z: .3 } }),
        applyKnockback: (h, v) => launches.push(v)
    };
    const player = {
        id: "caster", location: { x: 0, y: 64, z: 0 }, dimension: dim,
        getRotation: () => ({ x: 0, y: 0 }),
        getComponent: () => ({ currentValue: 20 }),
        getEntitiesFromViewDirection: () => [{ entity: mob, distance: 7 }],
        getEffect() { return this.strength; },
        addEffect(name, duration, opts) { this.strength = { name, duration, ...opts }; },
        tryTeleport(loc, opts) { this.location = loc; moves.push({ tick, loc, opts }); return true; },
        playSound: (name) => sounds.push([tick, name]),
        playAnimation: name => poses.push(name),
        startItemCooldown: (name, ticks) => flags.set(name, ticks),
        setDynamicProperty: (key, val) => flags.set(key, val),
        getDynamicProperty: key => flags.get(key),
        camera: { setCamera() { camera = true; }, clear() { camera = false; } }
    };
    const runtime = {
        activeCasting,
        combo: player => combos.push([tick, player.id]),
        blocked: () => permissions.blocked,
        holding: () => permissions.holding,
        eligible: (_, target) => !target.protected,
        hit: (_, target, damage) => {
            hits.push([tick, target.id, damage]);
            target.hp -= damage;
            return true;
        }
    };
    const axe = createWaraxe({ ...runtime, effects: createWaraxeEffects(Vars) });
    const talon = createIrontalon({ ...runtime, effects: createIrontalonEffects(Vars) });
    const passing = createPassingTempest({ ...runtime, effects: createPassingTempestEffects(Vars) });
    const heaven = createHeavenBinds({ ...runtime, effects: createHeavenBindsEffects(Vars) }, axe, talon);
    const controls = createTempestControls(runtime, axe, talon, passing, heaven);
    const skill = irontalon ? talon : axe;
    return { rigs, axe, talon, player, mob, dim, hits, launches, moves, poses, flags, particles, sounds, skill, permissions, activeCasting,
        camera: () => camera, cast: clicked => skill.cast(player, tick, clicked),
        passing, heaven, controls, combos, use: clicked => controls.use(player, clicked),
        attack: () => controls.attack(player, tick),
        until(end) { while (tick < end) controls.update(++tick); }
    };
}
