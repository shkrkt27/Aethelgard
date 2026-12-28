import { distance } from "../../core/spatial.js";
import { isEntityValid as valid } from "../../core/entity_utils.js";
import { HELPER_IDS } from "../../core/helper_entities.js";
import { createAmaterasuCinematic } from "./amaterasu_cinematic.js";
import { createAmaterasuShockwave } from "./amaterasu_shockwave.js";

const AMATERASU_TAG = "aethelgard_amaterasu";
const OWNER_PROPERTY = "aethelgard:amaterasu_owner";
const AMATERASU_CONFIG = Object.freeze({
    radius: 100,
    aimPadding: 1.25,
    aimMaxPadding: 3,
    aimSpread: 0.02,
    visualTicks: 8,
    blueParticles: 48,
    refreshTicks: 10,
    damageTicks: 20,
    damage: 2,
    burnSeconds: 8,
    witherAmplifier: 2,
    effectTicks: 20000000
});

const BLUE_RING_COS = new Float64Array(16);
const BLUE_RING_SIN = new Float64Array(16);
for (let k = 0; k < 16; k++) {
    const a = k * (Math.PI / 8);
    BLUE_RING_COS[k] = Math.cos(a);
    BLUE_RING_SIN[k] = Math.sin(a);
}

// One shared tick controller, one victim record per mob, and persistent marks.
// No vanilla entity definitions or pre-release AI target API are needed.
export function createAmaterasu({
    world,
    manaPool,
    activeCasting,
    targetSelector,
    spawnParticleSafe,
    MolangVariableMap
}) {
    const victims = new Map(),
        playerLives = new Map();
    let tick = 0;
    const cinematic = createAmaterasuCinematic({
        world,
        manaPool,
        activeCasting,
        ignite: igniteCaptured,
        shockwave: createAmaterasuShockwave({ spawnParticleSafe, MolangVariableMap })
    });

    function inRange(mob, player) {
        try {
            return (
                mob.dimension.id === player.dimension.id &&
                distance(mob.location, player.location) <= AMATERASU_CONFIG.radius
            );
        } catch (e) {
            return false;
        }
    }

    let retryRecovery = false;
    const retryMarks = new Set();

    function remember(mob, ownerId = "") {
        if (!targetSelector.isValidLivingCandidate(mob)) return null;
        let record = victims.get(mob.id);
        if (record) {
            record.mob = mob;
            return record;
        }
        if (!ownerId) {
            try {
                ownerId = mob.getDynamicProperty(OWNER_PROPERTY) ?? "";
            } catch {}
        }
        record = { mob, ownerId, damageAt: tick + AMATERASU_CONFIG.damageTicks, refreshAt: tick, visualAt: tick };
        victims.set(mob.id, record);
        try {
            mob.addTag(AMATERASU_TAG);
        } catch {}
        try {
            mob.setDynamicProperty(OWNER_PROPERTY, ownerId);
        } catch {}
        return record;
    }

    function restore(mob) {
        try {
            if (mob.hasTag(AMATERASU_TAG) && !remember(mob)) retryMarks.add(mob.id);
            else retryMarks.delete(mob.id);
        } catch {
            try {
                retryMarks.add(mob.id);
            } catch {
                /* Removed before loading. */
            }
        }
    }

    function refresh(record) {
        const mob = record.mob;
        // These operations are deliberately independent: neither immunity nor
        // an extinguished fire may prevent the other effect or custom flames.
        try {
            mob.setOnFire(AMATERASU_CONFIG.burnSeconds, false);
        } catch {}
        try {
            const effect = mob.getEffect("wither");
            // Do not reset the Wither damage clock every ten ticks.
            if (!effect || effect.duration < 100 || effect.amplifier < AMATERASU_CONFIG.witherAmplifier) {
                mob.addEffect("wither", AMATERASU_CONFIG.effectTicks, {
                    amplifier: AMATERASU_CONFIG.witherAmplifier,
                    showParticles: true
                });
            }
        } catch (e) {
            try {
                mob.addEffect("wither", AMATERASU_CONFIG.effectTicks, {
                    amplifier: AMATERASU_CONFIG.witherAmplifier,
                    showParticles: true
                });
            } catch {}
        }
    }

    function body(mob) {
        const loc = mob.location;
        let width = 0.45,
            height = 1.2,
            center = { x: loc.x, y: loc.y + 0.8, z: loc.z };
        try {
            const bounds = mob.getAABB();
            width = Math.max(0.25, bounds.extent.x, bounds.extent.z);
            height = Math.max(0.3, bounds.extent.y);
            center = bounds.center;
        } catch (e) {
            try {
                height = Math.max(0.3, (mob.getHeadLocation().y - loc.y) / 2);
                center.y = loc.y + height;
            } catch {}
        }
        return { width, height, center };
    }

    function bodyVariables(width, height) {
        const variables = new MolangVariableMap();
        variables.setFloat("variable.amaterasu_width", width);
        variables.setFloat("variable.amaterasu_height", height);
        return variables;
    }

    function visual(record) {
        const mob = record.mob,
            { width, height, center } = body(mob);
        const variables = bodyVariables(width, height);
        // Slender inner flames, an airy surface shroud, and rising cinders.
        // All three scale to this victim's actual body and refresh until death.
        spawnParticleSafe(mob.dimension, "aethelgard:amaterasu_black_flame", center, variables);
        spawnParticleSafe(mob.dimension, "aethelgard:amaterasu_shroud", center, variables);
        spawnParticleSafe(mob.dimension, "aethelgard:amaterasu_ash", center, variables);
        // Vanilla blue flames are always requested alongside the custom fire.
        const baseAngle = tick * 0.16;
        const cosBase = Math.cos(baseAngle),
            sinBase = Math.sin(baseAngle);
        const yStep = (height * 2) / 5;
        const baseY = center.y - height + 0.15;
        for (let i = 0; i < AMATERASU_CONFIG.blueParticles; i++) {
            const level = i >> 3;
            const rotIdx = (((i & 7) << 1) + level) & 15;
            const cosA = cosBase * BLUE_RING_COS[rotIdx] - sinBase * BLUE_RING_SIN[rotIdx];
            const sinA = sinBase * BLUE_RING_COS[rotIdx] + cosBase * BLUE_RING_SIN[rotIdx];
            spawnParticleSafe(mob.dimension, "minecraft:blue_flame_particle", {
                x: center.x + cosA * width,
                y: baseY + level * yStep,
                z: center.z + sinA * width
            });
        }
    }

    function eruption(record) {
        const mob = record.mob,
            loc = mob.location;
        let width = 0.45,
            height = 0.8;
        try {
            const bounds = mob.getAABB();
            width = Math.max(0.25, bounds.extent.x, bounds.extent.z);
            height = Math.max(0.3, bounds.extent.y);
        } catch {}
        const variables = new MolangVariableMap();
        variables.setFloat("variable.amaterasu_width", width);
        variables.setFloat("variable.amaterasu_height", height);
        // A one-shot upward fire column at the victim, with no new target query.
        spawnParticleSafe(
            mob.dimension,
            "aethelgard:amaterasu_eruption",
            {
                x: loc.x,
                y: loc.y + 0.15,
                z: loc.z
            },
            variables
        );
    }

    function damage(record, online) {
        const mob = record.mob;
        let health, before;
        try {
            health = mob.getComponent("minecraft:health");
            before = health?.currentValue;
        } catch (e) {
            return;
        }
        if (!(before > 0)) return;
        const source = online.get(record.ownerId);
        const options = { cause: "magic" };
        // Native applyDamage only accepts a live source from the same dimension.
        try {
            if (
                valid(source) &&
                source.dimension.id === mob.dimension.id &&
                source.getComponent("minecraft:health")?.currentValue > 0
            )
                options.damagingEntity = source;
        } catch {}
        if (options.damagingEntity) targetSelector.ignoreAutomatedDamage(record.ownerId, mob.id);
        try {
            mob.applyDamage(AMATERASU_CONFIG.damage, options);
        } catch {}
        try {
            // Fire resistance, bosses' effect immunity, damage sensors and
            // invulnerability frames must not make this curse harmless.
            const required = Math.max(0, before - AMATERASU_CONFIG.damage);
            if (health.currentValue > required) health.setCurrentValue(required);
            if (health.currentValue <= 0 && valid(mob)) mob.kill();
        } catch {}
    }

    function inAimCorridor(mob, origin, direction) {
        const { center, width, height } = body(mob);
        const ahead =
            (center.x - origin.x) * direction.x +
            (center.y - origin.y) * direction.y +
            (center.z - origin.z) * direction.z;
        if (!Number.isFinite(ahead) || ahead < 0) return false;
        const padding = Math.min(
            AMATERASU_CONFIG.aimMaxPadding,
            AMATERASU_CONFIG.aimPadding + ahead * AMATERASU_CONFIG.aimSpread
        );
        const extent = { x: width + padding, y: height + padding, z: width + padding };
        let enter = 0,
            exit = Number(AMATERASU_CONFIG.radius);
        for (const axis of ["x", "y", "z"]) {
            const min = center[axis] - extent[axis],
                max = center[axis] + extent[axis];
            if (!Number.isFinite(min) || !Number.isFinite(max)) return false;
            if (Math.abs(direction[axis]) < 0.0000001) {
                if (origin[axis] < min || origin[axis] > max) return false;
            } else {
                const a = (min - origin[axis]) / direction[axis],
                    b = (max - origin[axis]) / direction[axis];
                enter = Math.max(enter, Math.min(a, b));
                exit = Math.min(exit, Math.max(a, b));
                if (enter > exit) return false;
            }
        }
        return true;
    }

    function aimedTargets(player, candidates) {
        const selected = new Map();
        const add = mob => {
            if (targetSelector.isValidLivingCandidate(mob, player.id) && inRange(mob, player))
                selected.set(mob.id, mob);
        };
        // Keep every direct intersection, even behind a wall or another victim.
        try {
            const hits = player.getEntitiesFromViewDirection({
                maxDistance: AMATERASU_CONFIG.radius,
                ignoreBlockCollision: true,
                excludeTypes: HELPER_IDS
            });
            for (const hit of hits) {
                if (!Number.isFinite(hit.distance) || hit.distance < 0 || hit.distance > AMATERASU_CONFIG.radius)
                    continue;
                add(hit.entity);
            }
        } catch {} // The wider geometric query also works if the native ray fails.
        try {
            const origin = player.getHeadLocation(),
                view = player.getViewDirection();
            const length = Math.hypot(view.x, view.y, view.z);
            if (!(length > 0) || !Number.isFinite(length) || ![origin.x, origin.y, origin.z].every(Number.isFinite))
                return [...selected.values()];
            const direction = { x: view.x / length, y: view.y / length, z: view.z / length };
            // A padded body intersection gives small and distant mobs some aim
            // tolerance. No block query, nearest-hit cutoff, or target cap is used.
            for (const mob of candidates) {
                try {
                    if (!selected.has(mob.id) && inAimCorridor(mob, origin, direction)) add(mob);
                } catch {}
            }
        } catch {}
        return [...selected.values()];
    }

    // Read-only snapshot at the click: no later position/aggro/radius scan can
    // add targets. Only applying the captured attack is deferred to a safe tick.
    function capture(player) {
        if (!valid(player) || activeCasting.has(player.id)) return null;
        try {
            const candidates = targetSelector.getLivingCandidatesInRange(player, AMATERASU_CONFIG.radius);
            const targets = new Map();
            for (const mob of candidates) {
                if (
                    targetSelector.isValidTarget(player, mob, {
                        origin: player.location,
                        dimensionId: player.dimension.id,
                        maxDistance: AMATERASU_CONFIG.radius
                    })
                ) {
                    targets.set(mob.id, mob);
                }
            }
            const aimed = aimedTargets(player, candidates);
            for (const mob of aimed) targets.set(mob.id, mob);
            return {
                playerId: player.id,
                dimensionId: player.dimension.id,
                origin: { ...player.location },
                targets: [...targets.values()],
                // A player who dies/respawns while the cast is pending is a
                // different life, even when the engine reuses the same handle.
                capturedPlayerLives: new Map(
                    [...targets.values()]
                        .filter(mob => mob.typeId === "minecraft:player")
                        .map(mob => [mob.id, playerLives.get(mob.id) ?? 0])
                )
            };
        } catch (e) {
            return null;
        }
    }

    function cast(player, snapshot = capture(player)) {
        return cinematic.start(player, snapshot);
    }

    function igniteCaptured(player, snapshot) {
        for (const mob of snapshot.targets) {
            try {
                if (!targetSelector.isValidLivingCandidate(mob, player.id)) continue;
                if (
                    mob.typeId === "minecraft:player" &&
                    snapshot.capturedPlayerLives?.has(mob.id) &&
                    snapshot.capturedPlayerLives.get(mob.id) !== (playerLives.get(mob.id) ?? 0)
                )
                    continue;
                if (victims.has(mob.id)) refresh(victims.get(mob.id));
                else {
                    const record = remember(mob, player.id);
                    if (record) {
                        refresh(record);
                        record.refreshAt = tick + AMATERASU_CONFIG.refreshTicks;
                        try {
                            visual(record);
                            eruption(record);
                        } catch {}
                        record.visualAt = tick + AMATERASU_CONFIG.visualTicks;
                    }
                }
            } catch (e) {
                /* One stale candidate must not stop the area scan. */
            }
        }
        return true;
    }

    function recoverLoaded() {
        retryRecovery = false;
        for (const id of ["overworld", "nether", "the_end"]) {
            try {
                const dimension = world.getDimension(id);
                for (const mob of dimension.getEntities({ tags: [AMATERASU_TAG] })) restore(mob);
            } catch {
                retryRecovery = true;
            }
        }
        // Explicitly recover online players too, independent of dimension
        // entity-query behavior. This restores marks, never acquires new ones.
        try {
            for (const player of world.getAllPlayers()) restore(player);
        } catch {}
    }

    function clearPlayerMark(player) {
        try {
            player.removeTag(AMATERASU_TAG);
        } catch {}
        try {
            player.setDynamicProperty(OWNER_PROPERTY);
        } catch {}
    }

    function forgetEntity(id) {
        retryMarks.delete(id);
        const record = victims.get(id);
        if (record) {
            try {
                const mob = record.mob;
                if (mob.typeId === "minecraft:player") clearPlayerMark(mob);
                spawnParticleSafe(mob.dimension, "aethelgard:amaterasu_burnout", {
                    x: mob.location.x,
                    y: mob.location.y + 0.4,
                    z: mob.location.z
                });
            } catch {}
        }
        victims.delete(id);
    }

    world.afterEvents.entityLoad.subscribe(event => restore(event.entity));
    world.afterEvents.entitySpawn.subscribe(event => restore(event.entity));
    world.afterEvents.entityDie.subscribe(event => {
        retryMarks.delete(event.deadEntity.id);
        const player = event.deadEntity;
        if (player.typeId !== "minecraft:player") return;
        playerLives.set(player.id, (playerLives.get(player.id) ?? 0) + 1);
        forgetEntity(player.id);
        clearPlayerMark(player);
    });
    world.afterEvents.playerSpawn.subscribe(event => {
        const player = event.player;
        if (event.initialSpawn === false) {
            playerLives.set(player.id, (playerLives.get(player.id) ?? 0) + 1);
            victims.delete(player.id);
            clearPlayerMark(player);
        } else restore(player); // A living target rejoining retains its curse.
    });

    function update(online) {
        tick++;
        cinematic.update(online);
        // Spawn/load events and startup restore persistent marks. Retry failed
        // startup dimension reads without scanning all dimensions every second.
        if (tick === 1 || (retryRecovery && tick % 20 === 0)) recoverLoaded();
        if (retryMarks.size && tick % 20 === 0) {
            for (const id of retryMarks) {
                let entity;
                try {
                    entity = world.getEntity(id);
                } catch {
                    continue;
                }
                if (entity) restore(entity);
                else retryMarks.delete(id);
            }
        }
        if (victims.size > 0) {
            for (const [id, record] of victims) {
                const mob = record.mob;
                if (!valid(mob)) {
                    victims.delete(id);
                    continue;
                } // Persistent tag survives chunk unload.
                if (targetSelector.isProtectedPlayer(mob)) {
                    forgetEntity(id);
                    continue;
                }
                if (mob.typeId === "minecraft:player" && !online.has(id)) {
                    victims.delete(id);
                    continue;
                }
                try {
                    if (!(mob.getComponent("minecraft:health")?.currentValue > 0)) {
                        forgetEntity(id);
                        continue;
                    }
                    if (tick >= record.refreshAt) {
                        refresh(record);
                        record.refreshAt = tick + AMATERASU_CONFIG.refreshTicks;
                    }
                    if (tick >= record.visualAt) {
                        try {
                            visual(record);
                        } catch {}
                        record.visualAt = tick + AMATERASU_CONFIG.visualTicks;
                    }
                    if (tick >= record.damageAt) {
                        damage(record, online);
                        record.damageAt = tick + AMATERASU_CONFIG.damageTicks;
                    }
                } catch (e) {
                    /* Keep the mark and retry a temporarily unavailable mob. */
                }
            }
        }
    }

    function cancel(playerId, interrupted = false) {
        retryMarks.delete(playerId);
        playerLives.delete(playerId);
        victims.delete(playerId);
        return cinematic.cancel(playerId, interrupted);
    }

    function cleanOrphans() {
        cinematic.cleanOrphans();
        recoverLoaded();
    }
    return { capture, cast, update, forgetEntity, cleanOrphans, cancel, resetPlayer: cinematic.resetPlayer };
}
