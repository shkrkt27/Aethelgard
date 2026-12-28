import { AMATERASU_PROBE_ID, TARGET_MARK_ENTITY_ID } from "./helper_entities.js";
import { distance } from "./spatial.js";
import { isEntityValid as valid, removeEntitySafe as removeEntity } from "./entity_utils.js";
import { system } from "@minecraft/server";
import { CATALYST_ID } from "./catalyst.js";

const MARK_DURATION_TICKS = 200;

const NEUTRAL_MOBS = new Set([
    "minecraft:enderman",
    "minecraft:piglin",
    "minecraft:zombie_pigman",
    "minecraft:zombified_piglin",
    "minecraft:wolf",
    "minecraft:bee",
    "minecraft:iron_golem",
    "minecraft:polar_bear",
    "minecraft:panda",
    "minecraft:dolphin",
    "minecraft:llama",
    "minecraft:trader_llama",
    "minecraft:goat"
]);

// Some vanilla hostiles (notably hoglins/zoglins) have no monster family.
// Spider variants are acquired automatically even before their AI is angry.
const HOSTILE_MOBS = new Set([
    "minecraft:blaze",
    "minecraft:bogged",
    "minecraft:breeze",
    "minecraft:cave_spider",
    "minecraft:creaking",
    "minecraft:creeper",
    "minecraft:drowned",
    "minecraft:elder_guardian",
    "minecraft:ender_dragon",
    "minecraft:endermite",
    "minecraft:evocation_illager",
    "minecraft:evoker",
    "minecraft:ghast",
    "minecraft:guardian",
    "minecraft:hoglin",
    "minecraft:husk",
    "minecraft:magma_cube",
    "minecraft:phantom",
    "minecraft:piglin_brute",
    "minecraft:pillager",
    "minecraft:ravager",
    "minecraft:shulker",
    "minecraft:silverfish",
    "minecraft:skeleton",
    "minecraft:slime",
    "minecraft:spider",
    "minecraft:stray",
    "minecraft:vex",
    "minecraft:vindicator",
    "minecraft:warden",
    "minecraft:witch",
    "minecraft:wither",
    "minecraft:wither_skeleton",
    "minecraft:zoglin",
    "minecraft:zombie",
    "minecraft:zombie_villager",
    "minecraft:zombie_villager_v2"
]);

const OBSERVE_TICKS = 5;
const PROBE_GRACE_TICKS = 5;
const ANGER_TICKS = 20;
const MAX_MARKS_PER_PLAYER = 128;
const MARK_MOB_OFFSET = 0.5;
const MARK_PLAYER_OFFSET = 0.9;

function family(entity, name) {
    try {
        return entity.getComponent("minecraft:type_family")?.hasTypeFamily(name) === true;
    } catch (e) {
        return false;
    }
}

export function isProtectedPlayer(entity) {
    if (entity?.typeId !== "minecraft:player") return false;
    try {
        const mode = String(entity.getGameMode?.() ?? "").toLowerCase();
        return mode === "creative" || mode === "spectator";
    } catch (e) {
        return false;
    }
}

export function createTargetSelector({ world, isHelperEntity, getObservationZones }) {
    const marks = new Map();
    const activeMarkedTargets = new Map();
    const markVersions = new Map();
    const ignoredDamage = new Map();
    const markEntities = new Map();
    const playerCatalystSlot = new Map();
    const probes = new Map();
    const probeGrace = new Map();
    const anger = new Map();
    let tick = 0;
    let markSequence = 0;
    let forceObserve = false;

    function hasCatalyst(player) {
        if (!valid(player) || player.typeId !== "minecraft:player") return false;
        try {
            const inventory = player.getComponent("minecraft:inventory")?.container;
            if (!inventory) return false;
            const size = inventory.size;
            const cachedSlot = playerCatalystSlot.get(player.id);
            if (cachedSlot !== undefined && cachedSlot >= 0 && cachedSlot < size) {
                if (inventory.getItem(cachedSlot)?.typeId === CATALYST_ID) return true;
            }
            let remaining = size - (inventory.emptySlotsCount ?? 0);
            for (let slot = 0; slot < size && remaining > 0; slot++) {
                const item = inventory.getItem(slot);
                if (!item) continue;
                remaining--;
                if (item.typeId === CATALYST_ID) {
                    playerCatalystSlot.set(player.id, slot);
                    return true;
                }
            }
            playerCatalystSlot.delete(player.id);
        } catch {}
        return false;
    }

    function isValidLivingCandidate(entity, casterId = "") {
        if (!valid(entity)) return false;
        if (casterId && entity.id === casterId) return false;
        if (entity.typeId === TARGET_MARK_ENTITY_ID || isHelperEntity(entity)) return false;
        if (
            entity.typeId === "minecraft:item" ||
            entity.typeId === "minecraft:xp_orb" ||
            entity.typeId === "minecraft:armor_stand"
        )
            return false;
        try {
            const types = entity.getComponent("minecraft:type_family");
            if (types?.hasTypeFamily("inanimate") || types?.hasTypeFamily("projectile")) return false;
        } catch {
            /* A missing family does not exclude a living candidate. */
        }
        if (isProtectedPlayer(entity)) return false;
        try {
            return (entity.getComponent("minecraft:health")?.currentValue ?? 0) > 0;
        } catch (e) {
            return false;
        }
    }

    function isNeutral(entity) {
        return entity.typeId !== "minecraft:player" && (NEUTRAL_MOBS.has(entity.typeId) || family(entity, "neutral"));
    }

    function isHostile(entity) {
        return (
            entity.typeId !== "minecraft:player" &&
            (HOSTILE_MOBS.has(entity.typeId) || (!isNeutral(entity) && family(entity, "monster")))
        );
    }

    function isOwnedTamedPet(entity, casterId) {
        if (!casterId) return false;
        try {
            return entity.getComponent("minecraft:tameable")?.tamedToPlayerId === casterId;
        } catch (e) {
            return false;
        }
    }

    function nativeAngry(mob) {
        try {
            if (mob.hasComponent("minecraft:angry")) return true;
        } catch {}
        return (anger.get(mob.id)?.expiresAt ?? 0) > tick;
    }

    function isAggressiveNeutral(mob, casterId = "") {
        if (!isNeutral(mob)) return false;
        if (isOwnedTamedPet(mob, casterId)) return false;
        if (nativeAngry(mob)) return true;
        try {
            const probe = probes.get(mob.id);
            if (
                probe &&
                valid(probe.entity) &&
                probe.entity.dimension.id === mob.dimension.id &&
                tick - probe.seen <= OBSERVE_TICKS * 2 &&
                probe.entity.getProperty("aethelgard:aggressive") === true
            ) {
                return true;
            }
        } catch {}
        return (probeGrace.get(mob.id) ?? 0) > tick;
    }

    function markIndicatorLocation(entity) {
        const loc = entity.location;
        let topY;
        try {
            const bounds = entity.getAABB();
            if (
                bounds &&
                bounds.center &&
                bounds.extent &&
                Number.isFinite(bounds.center.y) &&
                Number.isFinite(bounds.extent.y)
            ) {
                topY = bounds.center.y + bounds.extent.y;
            }
        } catch {}
        if (!Number.isFinite(topY)) {
            try {
                topY = Math.max(loc.y + 1.0, entity.getHeadLocation().y + 0.35);
            } catch (e) {
                topY = loc.y + 1.2;
            }
        }
        const offset = entity.typeId === "minecraft:player" ? MARK_PLAYER_OFFSET : MARK_MOB_OFFSET;
        let y = topY + offset;
        try {
            const maxY = entity.dimension.heightRange?.max;
            if (Number.isFinite(maxY)) y = Math.min(y, maxY - 0.2);
        } catch {}
        return { x: loc.x, y, z: loc.z };
    }

    function closeMarkEntity(entity) {
        if (!valid(entity)) return;
        try {
            entity.setProperty("aethelgard:closing", true);
            system.runTimeout(() => removeEntity(entity), 5);
        } catch (e) {
            removeEntity(entity);
        }
    }

    function ensureMarkEntity(target) {
        if (!valid(target)) return;
        const existing = markEntities.get(target.id);
        if (existing) {
            try {
                if (valid(existing.entity) && existing.entity.dimension.id === target.dimension.id) {
                    return;
                }
            } catch {}
            removeEntity(existing.entity);
            markEntities.delete(target.id);
        }
        try {
            const loc = markIndicatorLocation(target);
            let entity;
            try {
                entity = target.dimension.spawnEntity(TARGET_MARK_ENTITY_ID, loc, { initialRotation: 0 });
            } catch (spawnErr) {
                entity = target.dimension.spawnEntity(TARGET_MARK_ENTITY_ID, loc);
            }
            if (!valid(entity)) {
                removeEntity(entity);
                return;
            }
            markEntities.set(target.id, { entity, target, spawnedTick: tick });
        } catch {}
    }

    function bumpMarkVersion(ownerId) {
        markVersions.set(ownerId, (markVersions.get(ownerId) ?? 0) + 1);
    }

    function markTarget(owner, target) {
        if (!hasCatalyst(owner)) return;
        if (!isValidLivingCandidate(target, owner.id)) return;
        try {
            if (owner.dimension.id !== target.dimension.id) return;
        } catch (e) {
            return;
        }
        let ownerMarks = marks.get(owner.id);
        if (!ownerMarks) {
            ownerMarks = new Map();
            marks.set(owner.id, ownerMarks);
        }
        ownerMarks.delete(target.id);
        ownerMarks.set(target.id, {
            entity: target,
            expiresAt: tick + MARK_DURATION_TICKS,
            order: ++markSequence
        });
        if (ownerMarks.size > MAX_MARKS_PER_PLAYER) {
            ownerMarks.delete(ownerMarks.keys().next().value);
        }
        bumpMarkVersion(owner.id);
        ensureMarkEntity(target);
    }

    function ignoreAutomatedDamage(ownerId, targetId) {
        if (!ownerId || !targetId) return;
        let recent = ignoredDamage.get(ownerId);
        if (!recent) {
            recent = new Map();
            ignoredDamage.set(ownerId, recent);
        }
        recent.set(targetId, tick + 2);
    }

    function isAutomatedDamage(ownerId, targetId, cause) {
        const expiry = ignoredDamage.get(ownerId)?.get(targetId);
        return (cause === "magic" || cause === "lightning") && expiry !== undefined && expiry >= tick;
    }

    function isMarked(ownerId, targetId) {
        const rec = marks.get(ownerId)?.get(targetId);
        return !!rec && rec.expiresAt > tick;
    }

    function getMarkOrder(ownerId, targetId) {
        const rec = marks.get(ownerId)?.get(targetId);
        return rec && rec.expiresAt > tick ? rec.order : 0;
    }

    function getMarkVersion(ownerId) {
        return markVersions.get(ownerId) ?? 0;
    }

    world.afterEvents.dataDrivenEntityTrigger.subscribe(event => {
        const mob = event.entity;
        if (!valid(mob) || !isNeutral(mob)) return;
        const name = event.eventId.toLowerCase();
        if (/calm|become_calm|stop_angry|stop_attacking|target_lost/.test(name)) {
            anger.delete(mob.id);
            probeGrace.delete(mob.id);
        } else if (/angry|mad_at|attack_started/.test(name)) {
            anger.set(mob.id, { mob, expiresAt: tick + ANGER_TICKS });
        }
    });

    world.afterEvents.entityHurt.subscribe(event => {
        const victim = event.hurtEntity;
        const attacker = event.damageSource?.damagingEntity;
        if (valid(attacker) && isNeutral(attacker) && isValidLivingCandidate(attacker)) {
            anger.set(attacker.id, { mob: attacker, expiresAt: tick + ANGER_TICKS });
        }
        if (!(event.damage > 0) || !valid(victim) || !valid(attacker) || attacker.id === victim.id) return;
        if (attacker.typeId === "minecraft:player") {
            if (!isAutomatedDamage(attacker.id, victim.id, event.damageSource?.cause)) {
                markTarget(attacker, victim);
            }
        }
        if (victim.typeId === "minecraft:player") {
            markTarget(victim, attacker);
        }
    });

    world.afterEvents.playerHotbarSelectedSlotChange.subscribe(() => {
        forceObserve = true;
    });

    function isValidTarget(caster, entity, options = {}) {
        if (!hasCatalyst(caster) || !isValidLivingCandidate(entity, caster.id)) return false;
        try {
            const dimId = options.dimensionId ?? options.dimension?.id ?? caster.dimension.id;
            if (entity.dimension.id !== dimId) return false;
            if (options.maxDistance !== undefined) {
                const origin = options.origin ?? caster.location;
                if (distance(entity.location, origin) > options.maxDistance) return false;
            }
        } catch (e) {
            return false;
        }
        if (isMarked(caster.id, entity.id)) return true;
        if (entity.typeId === "minecraft:player") return false;
        if (isHostile(entity)) return true;
        if (isAggressiveNeutral(entity, caster.id)) return true;
        return false;
    }

    const nonLiving = ["minecraft:item", "minecraft:xp_orb", "minecraft:armor_stand"];
    function nearby(dim, origin, maxDistance) {
        try {
            return dim.getEntities({ location: origin, maxDistance, excludeTypes: nonLiving });
        } catch {
            // A bounded box covers the sphere. Both callers recheck the exact radius.
            const r = Math.ceil(maxDistance) + 1;
            try {
                return dim.getEntities({
                    location: { x: origin.x - r, y: origin.y - r, z: origin.z - r },
                    volume: { x: r * 2, y: r * 2, z: r * 2 }
                });
            } catch {
                return [];
            }
        }
    }

    function getLivingCandidatesInRange(caster, maxDistance, options = {}) {
        if (!valid(caster)) return [];
        let dim, origin;
        try {
            dim = options.dimension ?? caster.dimension;
            origin = options.origin ?? caster.location;
        } catch (e) {
            return [];
        }
        const results = new Map();
        const raw = options.candidates ?? nearby(dim, origin, maxDistance);
        for (const ent of raw) {
            try {
                if (!isValidLivingCandidate(ent, caster.id)) continue;
                if (ent.dimension.id !== dim.id || distance(ent.location, origin) > maxDistance) continue;
                results.set(ent.id, ent);
            } catch {}
        }
        try {
            for (const other of dim.getPlayers({ location: origin, maxDistance })) {
                try {
                    if (results.has(other.id) || !isValidLivingCandidate(other, caster.id)) continue;
                    if (other.dimension.id !== dim.id || distance(other.location, origin) > maxDistance) continue;
                    results.set(other.id, other);
                } catch {}
            }
        } catch {}
        return [...results.values()];
    }

    function getTargetsInRange(caster, maxDistance, options = {}) {
        if (!hasCatalyst(caster)) return [];
        const candidates = getLivingCandidatesInRange(caster, maxDistance, options);
        let count = 0;
        for (const ent of candidates) {
            if (
                isMarked(caster.id, ent.id) ||
                (ent.typeId !== "minecraft:player" && (isHostile(ent) || isAggressiveNeutral(ent, caster.id)))
            ) {
                candidates[count++] = ent;
            }
        }
        candidates.length = count;
        return candidates;
    }

    function observeMob(mob) {
        let probe = probes.get(mob.id);
        if (probe && (!valid(probe.entity) || probe.entity.dimension.id !== mob.dimension.id)) {
            if (probe.lastAggressive) probeGrace.set(mob.id, tick + PROBE_GRACE_TICKS);
            removeEntity(probe.entity);
            probes.delete(mob.id);
            probe = null;
        }
        if (!probe) {
            let entity;
            try {
                entity = mob.dimension.spawnEntity(AMATERASU_PROBE_ID, mob.location);
                const projectile = entity.getComponent("minecraft:projectile");
                if (!projectile) throw new Error("Missing probe owner component");
                projectile.owner = mob;
                probe = { entity, mob, seen: tick, spawnedTick: tick, lastAggressive: false };
                probes.set(mob.id, probe);
                return true;
            } catch (e) {
                removeEntity(entity);
                return false;
            }
        }
        probe.seen = tick;
        return true;
    }

    function observeZones(players) {
        let zones;
        try {
            zones = getObservationZones(players);
        } catch (e) {
            return;
        }
        for (const zone of zones) {
            if (!zone?.dimension || !zone.origin || !(zone.radius > 0)) continue;
            const raw = nearby(zone.dimension, zone.origin, zone.radius);
            for (const mob of raw) {
                try {
                    if (probes.get(mob.id)?.seen === tick) continue;
                    if (
                        isNeutral(mob) &&
                        isValidLivingCandidate(mob) &&
                        distance(mob.location, zone.origin) <= zone.radius
                    ) {
                        observeMob(mob);
                    }
                } catch {}
            }
        }
    }

    function update(players, online) {
        tick++;
        if (tick === 1 || forceObserve || tick % OBSERVE_TICKS === 0) {
            forceObserve = false;
            observeZones(players);
        }
        if (
            !probes.size &&
            !marks.size &&
            !markEntities.size &&
            !(tick % 20 === 0 && (ignoredDamage.size || anger.size || probeGrace.size))
        )
            return;
        for (const [id, probe] of probes) {
            let mobAlive = false;
            try {
                mobAlive = valid(probe.mob) && (probe.mob.getComponent("minecraft:health")?.currentValue ?? 0) > 0;
            } catch (e) {
                mobAlive = false;
            }
            if (!mobAlive || tick - probe.seen > OBSERVE_TICKS * 2) {
                removeEntity(probe.entity);
                probes.delete(id);
                probeGrace.delete(id);
            } else if (!valid(probe.entity) || probe.entity.dimension.id !== probe.mob.dimension.id) {
                if (probe.lastAggressive) probeGrace.set(id, tick + PROBE_GRACE_TICKS);
                removeEntity(probe.entity);
                probes.delete(id);
                observeMob(probe.mob);
            } else {
                try {
                    probe.lastAggressive = probe.entity.getProperty("aethelgard:aggressive") === true;
                } catch {}
                if (probe.spawnedTick !== tick) {
                    try {
                        probe.entity.teleport(probe.mob.location, { dimension: probe.mob.dimension });
                    } catch {}
                }
            }
        }

        if (marks.size > 0) {
            for (const [ownerId, ownerMarks] of marks) {
                const owner = online.get(ownerId);
                if (!owner || !hasCatalyst(owner)) {
                    marks.delete(ownerId);
                    markVersions.delete(ownerId);
                    ignoredDamage.delete(ownerId);
                    playerCatalystSlot.delete(ownerId);
                    continue;
                }
                let changed = false;
                for (const [targetId, rec] of ownerMarks) {
                    if (rec.expiresAt <= tick || !isValidLivingCandidate(rec.entity, ownerId)) {
                        ownerMarks.delete(targetId);
                        changed = true;
                    } else {
                        activeMarkedTargets.set(targetId, rec.entity);
                    }
                }
                if (changed) bumpMarkVersion(ownerId);
                if (!ownerMarks.size) marks.delete(ownerId);
            }
        }

        for (const [targetId, entry] of markEntities) {
            if (!activeMarkedTargets.has(targetId)) {
                closeMarkEntity(entry.entity);
                markEntities.delete(targetId);
            }
        }

        for (const [targetId, target] of activeMarkedTargets) {
            const entry = markEntities.get(targetId);
            let sameDim = false;
            try {
                sameDim = !!entry && valid(entry.entity) && entry.entity.dimension.id === target.dimension.id;
            } catch (e) {
                sameDim = false;
            }
            if (!sameDim) {
                if (entry) {
                    removeEntity(entry.entity);
                    markEntities.delete(targetId);
                }
                ensureMarkEntity(target);
            } else if (entry.spawnedTick !== tick) {
                try {
                    entry.entity.teleport(markIndicatorLocation(target), {
                        dimension: target.dimension,
                        rotation: { x: 0, y: 0 },
                        keepVelocity: false
                    });
                } catch (e) {
                    removeEntity(entry.entity);
                    markEntities.delete(targetId);
                    ensureMarkEntity(target);
                }
            }
        }

        activeMarkedTargets.clear();

        if (tick % 20 === 0) {
            for (const [ownerId, recent] of ignoredDamage) {
                if (!online.has(ownerId)) {
                    ignoredDamage.delete(ownerId);
                    continue;
                }
                for (const [targetId, expiry] of recent) {
                    if (expiry < tick) recent.delete(targetId);
                }
                if (!recent.size) ignoredDamage.delete(ownerId);
            }
            for (const [mobId, state] of anger) {
                if (!valid(state.mob) || tick >= state.expiresAt) anger.delete(mobId);
            }
            for (const [mobId, expiry] of probeGrace) {
                if (tick >= expiry) probeGrace.delete(mobId);
            }
        }
    }

    function forgetEntity(entityId) {
        if (!entityId) return;
        const markEntry = markEntities.get(entityId);
        if (markEntry) {
            closeMarkEntity(markEntry.entity);
            markEntities.delete(entityId);
        }
        for (const [ownerId, ownerMarks] of marks) {
            if (ownerMarks.delete(entityId)) {
                bumpMarkVersion(ownerId);
                if (!ownerMarks.size) marks.delete(ownerId);
            }
        }
        for (const [ownerId, recent] of ignoredDamage) {
            recent.delete(entityId);
            if (!recent.size) ignoredDamage.delete(ownerId);
        }
        anger.delete(entityId);
        probeGrace.delete(entityId);
        const probe = probes.get(entityId);
        if (probe) {
            removeEntity(probe.entity);
            probes.delete(entityId);
        }
    }

    function clearPlayer(playerId) {
        if (!playerId) return;
        marks.delete(playerId);
        ignoredDamage.delete(playerId);
        markVersions.delete(playerId);
        playerCatalystSlot.delete(playerId);
        forgetEntity(playerId);
    }

    function cleanOrphans() {
        const ownedProbes = new Set();
        for (const probe of probes.values()) {
            if (valid(probe.entity)) ownedProbes.add(probe.entity.id);
        }
        const ownedMarks = new Set();
        for (const entry of markEntities.values()) {
            if (valid(entry.entity)) ownedMarks.add(entry.entity.id);
        }
        for (const dimId of ["overworld", "nether", "the_end"]) {
            try {
                const dim = world.getDimension(dimId);
                for (const ent of dim.getEntities({ type: AMATERASU_PROBE_ID })) {
                    if (!ownedProbes.has(ent.id)) removeEntity(ent);
                }
                for (const ent of dim.getEntities({ type: TARGET_MARK_ENTITY_ID })) {
                    if (!ownedMarks.has(ent.id)) removeEntity(ent);
                }
            } catch {}
        }
    }

    return {
        hasCatalyst,
        isProtectedPlayer,
        isValidLivingCandidate,
        isMarked,
        getMarkOrder,
        getMarkVersion,
        isValidTarget,
        getLivingCandidatesInRange,
        getTargetsInRange,
        ignoreAutomatedDamage,
        update,
        forgetEntity,
        clearPlayer,
        cleanOrphans
    };
}
