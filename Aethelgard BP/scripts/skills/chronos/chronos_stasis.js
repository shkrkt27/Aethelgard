import { SUSANO_FX } from "../susano_sword.js";
import { TSUKUMO_FX_ID, TSUKUMO_NEEDLE_ID } from "../susano_tsukumo.js";
import { ECHO_ENTITY_ID } from "../echoes_of_ruin.js";
import { AMATERASU_PROBE_ID, TARGET_MARK_ENTITY_ID } from "../../core/target_selector.js";
import { FEIXIAO_FX_ID } from "../../weapons/feixiao_combat_math.js";
import { notifyInsufficientMana, SKILL_NAMES } from "../../core/skill_notifications.js";
import { playSoundAt, playSoundFor } from "../../core/spell_audio.js";
import { createChronosVisuals } from "./chronos_visuals.js";
import {
    CHRONOS_DIAL_ID,
    CHRONOS_TIMELINE,
    createChronosCinematic,
    removeDialEntity
} from "./chronos_cinematic.js";

export { CHRONOS_DIAL_ID };

export const CHRONOS_CONFIG = Object.freeze({
    manaCost: CHRONOS_TIMELINE.manaCost,
    radius: 32,
    durationTicks: CHRONOS_TIMELINE.stasisDurationTicks,
    newcomerScanTicks: 6,
    casterArrowDelayTicks: 2
});

const KNOWN_PROJECTILES = new Set([
    "minecraft:arrow",
    "minecraft:spectral_arrow",
    "minecraft:thrown_trident",
    "minecraft:trident",
    "minecraft:fireball",
    "minecraft:small_fireball",
    "minecraft:dragon_fireball",
    "minecraft:wither_skull",
    "minecraft:wither_skull_dangerous",
    "minecraft:shulker_bullet",
    "minecraft:wind_charge_projectile",
    "minecraft:breeze_wind_charge_projectile",
    "minecraft:snowball",
    "minecraft:egg",
    "minecraft:ender_pearl",
    "minecraft:splash_potion",
    "minecraft:lingering_potion",
    "minecraft:llama_spit",
    "minecraft:fireworks_rocket"
]);

function valid(entity) {
    try { return !!entity && (typeof entity.isValid === "function" ? entity.isValid() : entity.isValid !== false); }
    catch (e) { return false; }
}

function family(entity, name) {
    try { return entity.getComponent("minecraft:type_family")?.hasTypeFamily(name) === true; }
    catch (e) { return false; }
}

function distance(a, b) {
    return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

function normalise(v) {
    const len = Math.hypot(v.x, v.y, v.z);
    return len > 0.0001 ? { x: v.x / len, y: v.y / len, z: v.z / len } : { x: 0, y: 0, z: 1 };
}

function rotationFromVector(dir) {
    return {
        x: -Math.atan2(dir.y, Math.hypot(dir.x, dir.z)) * (180 / Math.PI),
        y: -Math.atan2(dir.x, dir.z) * (180 / Math.PI)
    };
}

function forwardFromRotation(rot) {
    const pitch = (rot.x || 0) * (Math.PI / 180);
    const yaw = (rot.y || 0) * (Math.PI / 180);
    const cosPitch = Math.cos(pitch);
    return {
        x: -Math.sin(yaw) * cosPitch,
        y: -Math.sin(pitch),
        z: Math.cos(yaw) * cosPitch
    };
}

const SOLAR_CIRCLE_ID = "aethelgard:solar_circle";
const FIRE_CHARGE_PROJECTILE_ID = "aethelgard:fire_charge_projectile";
const GRAVITATION_VFX_ID = "aethelgard:gravitation_pull_vfx";

function isHelperEntity(entity) {
    const id = entity?.typeId;
    return id === ECHO_ENTITY_ID || id === AMATERASU_PROBE_ID || id === TARGET_MARK_ENTITY_ID ||
        id === CHRONOS_DIAL_ID || id === SOLAR_CIRCLE_ID || id === SUSANO_FX ||
        id === TSUKUMO_FX_ID || id === TSUKUMO_NEEDLE_ID ||
        id === FIRE_CHARGE_PROJECTILE_ID || id === GRAVITATION_VFX_ID ||
        id === FEIXIAO_FX_ID;
}

function isFreezableProjectile(entity) {
    if (!valid(entity) || isHelperEntity(entity)) return false;
    if (entity.typeId === "minecraft:item" || entity.typeId === "minecraft:xp_orb") return false;
    return KNOWN_PROJECTILES.has(entity.typeId) || family(entity, "projectile");
}

export function createChronosStasis({
    world,
    manaPool,
    activeCasting,
    targetSelector,
    spawnParticleSafe,
    getEntitiesSafe,
    MolangVariableMap
}) {
    const sessions = new Map();
    const frozenLookup = new Map();       // entityId -> ownerId
    const projectileLookup = new Map();   // entityId -> ownerId
    const delayedProjectiles = [];        // short 2-tick lead for caster's own arrows
    let tick = 0;
    let staggerCounter = 0;

    const visuals = createChronosVisuals({ spawnParticleSafe, MolangVariableMap });
    const cinematic = createChronosCinematic({ world });

    function releaseSingleVictim(session, id, record, playBurst = true) {
        session.victims.delete(id);
        frozenLookup.delete(id);
        const mob = record?.entity;
        if (!valid(mob)) return;
        try { mob.removeEffect("slowness"); } catch (e) {}
        try { mob.removeEffect("weakness"); } catch (e) {}
        try {
            if (playBurst && !targetSelector.isProtectedPlayer(mob) &&
                (mob.getComponent("minecraft:health")?.currentValue ?? 0) > 0) {
                visuals.renderVictimRelease(mob);
            }
        } catch (e) {}
    }

    function captureVictim(session, entity) {
        if (!valid(session.caster) || isFreezableProjectile(entity)) return false;
        if (session.victims.has(entity.id) || frozenLookup.has(entity.id)) return false;
        if (!targetSelector.isValidTarget(session.caster, entity, {
            origin: session.origin,
            dimensionId: session.dimensionId,
            maxDistance: CHRONOS_CONFIG.radius
        })) return false;

        let anchorLoc, anchorRot;
        try {
            anchorLoc = { ...entity.location };
            anchorRot = entity.getRotation ? { ...entity.getRotation() } : { x: 0, y: 0 };
        } catch (e) { return false; }

        const record = {
            entity,
            anchorLoc,
            anchorRot,
            stagger: (++staggerCounter) % 12
        };

        session.victims.set(entity.id, record);
        frozenLookup.set(entity.id, session.ownerId);

        try { entity.clearVelocity(); } catch (e) {}
        try { entity.addEffect("slowness", 40, { amplifier: 255, showParticles: false }); } catch (e) {}
        try { entity.addEffect("weakness", 40, { amplifier: 255, showParticles: false }); } catch (e) {}
        visuals.renderVictimLock(entity);
        return true;
    }

    function captureProjectile(session, entity, allowZeroSpeed = false) {
        if (!isFreezableProjectile(entity)) return false;
        if (session.projectiles.has(entity.id) || projectileLookup.has(entity.id)) return false;

        let loc, rot, vel;
        try {
            loc = { ...entity.location };
            rot = entity.getRotation ? { ...entity.getRotation() } : { x: 0, y: 0 };
            vel = entity.getVelocity ? { ...entity.getVelocity() } : { x: 0, y: 0, z: 0 };
        } catch (e) { return false; }

        const speed = Math.hypot(vel.x, vel.y, vel.z);
        // Ignore old arrows already embedded motionless in blocks prior to stasis
        if (!allowZeroSpeed && speed < 0.04) return false;

        const savedVel = speed >= 0.04
            ? {
                x: Math.max(-4.5, Math.min(4.5, vel.x)),
                y: Math.max(-4.5, Math.min(4.5, vel.y)),
                z: Math.max(-4.5, Math.min(4.5, vel.z))
            }
            : (() => {
                const fwd = forwardFromRotation(rot);
                return { x: fwd.x * 1.8, y: fwd.y * 1.8, z: fwd.z * 1.8 };
            })();

        session.projectiles.set(entity.id, {
            entity,
            anchorLoc: loc,
            anchorRot: rot,
            velocity: savedVel
        });
        projectileLookup.set(entity.id, session.ownerId);
        try { entity.clearVelocity(); } catch (e) {}
        spawnParticleSafe(session.dimension, "minecraft:endrod", loc);
        return true;
    }

    function scanDomain(session) {
        let candidates = [];
        try {
            candidates = session.dimension.getEntities({
                location: session.origin,
                maxDistance: CHRONOS_CONFIG.radius
            });
        } catch (e) {
            candidates = getEntitiesSafe(session.dimension, session.origin, CHRONOS_CONFIG.radius);
        }

        for (const ent of candidates) {
            try {
                if (!valid(ent) || ent.id === session.ownerId || isHelperEntity(ent)) continue;
                if (distance(ent.location, session.origin) > CHRONOS_CONFIG.radius) continue;
                if (isFreezableProjectile(ent)) {
                    captureProjectile(session, ent, false);
                }
            } catch (e) {}
        }

        if (valid(session.caster)) {
            const targets = targetSelector.getTargetsInRange(session.caster, CHRONOS_CONFIG.radius, {
                origin: session.origin,
                dimension: session.dimension
            });
            for (const ent of targets) {
                try {
                    captureVictim(session, ent);
                } catch (e) {}
            }
        }
    }

    function pinFrozenEntities(session) {
        for (const [id, record] of session.victims) {
            const mob = record.entity;
            if (!valid(mob)) {
                session.victims.delete(id);
                frozenLookup.delete(id);
                continue;
            }
            try {
                const curHealth = mob.getComponent("minecraft:health")?.currentValue ?? 0;
                if (!(curHealth > 0)) {
                    session.victims.delete(id);
                    frozenLookup.delete(id);
                    continue;
                }

                if (targetSelector.isProtectedPlayer(mob)) {
                    releaseSingleVictim(session, id, record, false);
                    continue;
                }

                try { mob.clearVelocity(); } catch (e) {}
                const loc = mob.location;
                const aLoc = record.anchorLoc;
                const drifted = Math.abs(loc.x - aLoc.x) > 0.012
                    || Math.abs(loc.y - aLoc.y) > 0.012
                    || Math.abs(loc.z - aLoc.z) > 0.012;
                let turned = false;
                try {
                    const rot = mob.getRotation();
                    turned = Math.abs(rot.x - record.anchorRot.x) > 0.6 || Math.abs(rot.y - record.anchorRot.y) > 0.6;
                } catch (e) {}

                if (drifted || turned) {
                    try {
                        mob.teleport(aLoc, {
                            dimension: session.dimension,
                            rotation: record.anchorRot,
                            keepVelocity: false
                        });
                    } catch (e) {}
                }

                if ((session.stasisAge + record.stagger) % 15 === 0) {
                    try { mob.addEffect("slowness", 36, { amplifier: 255, showParticles: false }); } catch (e) {}
                    try { mob.addEffect("weakness", 36, { amplifier: 255, showParticles: false }); } catch (e) {}
                }

                if ((session.stasisAge + record.stagger) % 12 === 0) {
                    visuals.renderVictimLock(mob);
                }
            } catch (e) {}
        }

        for (const [id, proj] of session.projectiles) {
            const ent = proj.entity;
            if (!valid(ent)) {
                session.projectiles.delete(id);
                projectileLookup.delete(id);
                continue;
            }
            try {
                ent.clearVelocity();
                const loc = ent.location;
                const aLoc = proj.anchorLoc;
                if (Math.abs(loc.x - aLoc.x) > 0.008 || Math.abs(loc.y - aLoc.y) > 0.008 || Math.abs(loc.z - aLoc.z) > 0.008) {
                    ent.teleport(aLoc, { dimension: session.dimension, rotation: proj.anchorRot, keepVelocity: false });
                }
                if (session.stasisAge % 10 === 0) {
                    spawnParticleSafe(session.dimension, "minecraft:endrod", aLoc);
                }
            } catch (e) {}
        }
    }

    function releaseDomain(session, caster, interrupted = false) {
        if (!session || session.finished) return;
        session.finished = true;
        sessions.delete(session.ownerId);
        activeCasting.delete(session.ownerId);

        removeDialEntity(session.dial);
        session.dial = null;

        if (valid(caster)) {
            cinematic.restorePlayerState(caster, interrupted);
            try { caster.removeEffect("speed"); } catch (e) {}
            if (!interrupted) cinematic.playResumeFlash(caster);
        }

        // 1. Release all frozen projectiles simultaneously
        for (const [id, proj] of session.projectiles) {
            projectileLookup.delete(id);
            if (!valid(proj.entity)) continue;
            try {
                proj.entity.clearVelocity();
                if (!interrupted) proj.entity.applyImpulse(proj.velocity);
            } catch (e) {}
        }
        session.projectiles.clear();

        // 2. Release all frozen living entities cleanly
        for (const [id, record] of session.victims) {
            frozenLookup.delete(id);
            const mob = record.entity;
            if (!valid(mob)) continue;

            try { mob.removeEffect("slowness"); } catch (e) {}
            try { mob.removeEffect("weakness"); } catch (e) {}
            if (!interrupted) {
                try { visuals.renderVictimRelease(mob); } catch (e) {}
            }
        }
        session.victims.clear();
    }

    function activateOrDetonate(player) {
        if (!valid(player)) return false;
        const existing = sessions.get(player.id);

        // Clicking again during active Stasis snaps time back early on command
        if (existing) {
            if (existing.phase === "stasis" && !existing.collapseTriggered) {
                existing.collapseTriggered = true;
                existing.collapseCountdown = CHRONOS_TIMELINE.collapseLeadTicks;
                try { player.playAnimation("animation.aethelgard.chronos_snap"); } catch (e) {}
                cinematic.triggerCollapseCue(player, existing.dial, existing.origin);
                return true;
            }
            return false;
        }

        if (activeCasting.has(player.id)) return false;

        let healthVal = 0;
        try { healthVal = player.getComponent("minecraft:health")?.currentValue ?? 0; } catch (e) {}
        if (!(healthVal > 0)) return false;

        const currentMana = manaPool.get(player);
        if (currentMana < CHRONOS_CONFIG.manaCost) {
            notifyInsufficientMana(player, SKILL_NAMES.chronosStasis, CHRONOS_CONFIG.manaCost);
            playSoundFor(player, "note.bass", { pitch: 0.5 });
            return false;
        }

        if (!manaPool.spend(player, CHRONOS_CONFIG.manaCost)) return false;

        const origin = { ...player.location };
        const dimension = player.dimension;
        const dial = cinematic.spawnDial(dimension, origin, true);

        const session = {
            ownerId: player.id,
            caster: player,
            dimension,
            dimensionId: dimension.id,
            origin,
            dial,
            phase: "casting",
            castAge: 0,
            stasisAge: 0,
            collapseTriggered: false,
            collapseCountdown: -1,
            finished: false,
            lastMarkVersion: targetSelector.getMarkVersion(player.id),
            victims: new Map(),
            projectiles: new Map()
        };

        sessions.set(player.id, session);
        activeCasting.add(player.id);
        cinematic.lockCasterMovement(player);
        try { player.playAnimation("animation.aethelgard.chronos_cast"); } catch (e) {}
        cinematic.playCastAudio(player);
        return true;
    }

    // Event Hooks: Instant projectile/entity capture and kinetic projectile redirection
    world.afterEvents.entitySpawn.subscribe((event) => {
        if (!sessions.size) return;
        const entity = event.entity;
        if (!valid(entity) || isHelperEntity(entity)) return;

        for (const session of sessions.values()) {
            if (session.phase !== "stasis" || session.finished) continue;
            try {
                if (entity.dimension.id !== session.dimensionId) continue;
                if (distance(entity.location, session.origin) > CHRONOS_CONFIG.radius) continue;

                if (isFreezableProjectile(entity)) {
                    let nearCaster = false;
                    try {
                        if (valid(session.caster)) {
                            nearCaster = distance(session.caster.location, entity.location) <= 2.6;
                        } else {
                            for (const p of world.getAllPlayers()) {
                                if (p.id === session.ownerId && distance(p.location, entity.location) <= 2.6) {
                                    session.caster = p;
                                    nearCaster = true;
                                    break;
                                }
                            }
                        }
                    } catch (e) {}

                    if (nearCaster) {
                        delayedProjectiles.push({
                            ownerId: session.ownerId,
                            entity,
                            dueTick: tick + CHRONOS_CONFIG.casterArrowDelayTicks
                        });
                    } else {
                        captureProjectile(session, entity, true);
                    }
                    break;
                } else {
                    captureVictim(session, entity);
                }
            } catch (e) {}
        }
    });

    world.afterEvents.entityHitEntity.subscribe((event) => {
        if (!sessions.size) return;
        const attacker = event.damagingEntity;
        const hit = event.hitEntity;
        if (!valid(attacker) || !valid(hit)) return;

        // Punching a frozen projectile redirects its trajectory toward the attacker's view
        const projOwner = projectileLookup.get(hit.id);
        if (projOwner) {
            const session = sessions.get(projOwner);
            const projRec = session?.projectiles.get(hit.id);
            if (session && projRec && session.phase === "stasis") {
                try {
                    const view = normalise(attacker.getViewDirection());
                    const speed = Math.max(2.0, Math.hypot(projRec.velocity.x, projRec.velocity.y, projRec.velocity.z));
                    projRec.velocity = { x: view.x * speed, y: view.y * speed, z: view.z * speed };
                    projRec.anchorRot = rotationFromVector(view);
                    hit.teleport(projRec.anchorLoc, { dimension: session.dimension, rotation: projRec.anchorRot, keepVelocity: false });
                    playSoundAt(session.dimension, "random.anvil_land", projRec.anchorLoc, { pitch: 1.85 });
                    spawnParticleSafe(session.dimension, "minecraft:endrod", projRec.anchorLoc);
                } catch (e) {}
            }
        }
    });

    function update(players) {
        tick++;

        // Capture caster-fired arrows after their 2-tick forward clearance
        for (let i = delayedProjectiles.length - 1; i >= 0; i--) {
            const pending = delayedProjectiles[i];
            if (tick < pending.dueTick) continue;
            delayedProjectiles.splice(i, 1);
            const session = sessions.get(pending.ownerId);
            if (session && session.phase === "stasis" && !session.finished && valid(pending.entity)) {
                if (distance(pending.entity.location, session.origin) <= CHRONOS_CONFIG.radius) {
                    captureProjectile(session, pending.entity, true);
                }
            }
        }

        if (!sessions.size) return;
        const online = new Map(players.map(p => [p.id, p]));

        for (const [ownerId, session] of sessions) {
            const player = online.get(ownerId);
            try {
                if (!valid(player) || player.dimension.id !== session.dimensionId || !((player.getComponent("minecraft:health")?.currentValue ?? 0) > 0)) {
                    releaseDomain(session, player, true);
                    continue;
                }
                session.caster = player;

                // Phase 1: 24-tick (1.2s) Horologium Invocation Cinematic
                if (session.phase === "casting") {
                    session.castAge++;
                    visuals.renderCastConvergence(session.dimension, player.location, session.castAge, CHRONOS_TIMELINE.castSnapTicks);

                    if (session.castAge >= CHRONOS_TIMELINE.castSnapTicks) {
                        session.phase = "stasis";
                        session.stasisAge = 0;
                        session.origin = { ...player.location };
                        if (!valid(session.dial)) {
                            session.dial = cinematic.spawnDial(session.dimension, session.origin, false);
                        }

                        cinematic.restoreCasterMovement(player);
                        activeCasting.delete(ownerId);
                        cinematic.applyStasisFog(player);
                        cinematic.playSnapFlash(player);
                        try { player.addEffect("speed", CHRONOS_CONFIG.durationTicks + 20, { amplifier: 1, showParticles: false }); } catch (e) {}

                        scanDomain(session);
                        visuals.renderShockwave(session.dimension, session.origin, 0, false);
                    }
                    continue;
                }

                // Phase 2: active domain freeze
                session.stasisAge++;

                // Opening 8-tick outward 32-block Temporal Expansion Wave
                if (session.stasisAge <= 8) {
                    visuals.renderShockwave(session.dimension, session.origin, session.stasisAge, false);
                }

                // Self-heal overhead Celestial Horologium if needed (before collapse)
                if (!session.collapseTriggered && !valid(session.dial) && session.stasisAge < CHRONOS_CONFIG.durationTicks - 15) {
                    session.dial = cinematic.spawnDial(session.dimension, session.origin, false);
                }

                // Cathedral countdown ticks at 3s, 2s, and 1s remaining
                if (!session.collapseTriggered) {
                    const remaining = CHRONOS_CONFIG.durationTicks - session.stasisAge;
                    if (remaining === 60) cinematic.playCountdownTick(player, session.origin, 1.0);
                    else if (remaining === 40) cinematic.playCountdownTick(player, session.origin, 0.90);
                    else if (remaining === 20) cinematic.playCountdownTick(player, session.origin, 1.14);

                    if (remaining === CHRONOS_TIMELINE.collapseLeadTicks) {
                        session.collapseTriggered = true;
                        session.collapseCountdown = CHRONOS_TIMELINE.collapseLeadTicks;
                        cinematic.triggerCollapseCue(player, session.dial, session.origin);
                    }
                }

                // Final 8-tick inward Temporal Implosion Wave -> Time Resumes!
                if (session.collapseTriggered) {
                    const waveAge = CHRONOS_TIMELINE.collapseLeadTicks - session.collapseCountdown;
                    visuals.renderShockwave(session.dimension, session.origin, waveAge, true);
                    if (session.collapseCountdown-- <= 0) {
                        releaseDomain(session, player, false);
                        continue;
                    }
                }

                const markVersion = targetSelector.getMarkVersion(ownerId);
                if (markVersion !== session.lastMarkVersion) {
                    session.lastMarkVersion = markVersion;
                    scanDomain(session);
                } else if (session.stasisAge % CHRONOS_CONFIG.newcomerScanTicks === 0) {
                    scanDomain(session);
                }

                pinFrozenEntities(session);
                visuals.renderDomainArena(session.dimension, session.origin, session.stasisAge, CHRONOS_CONFIG.durationTicks);
            } catch (e) {
                releaseDomain(session, player, true);
            }
        }
    }

    function remainingSeconds(playerId) {
        const session = sessions.get(playerId);
        if (!session || session.phase !== "stasis") return undefined;
        return Math.ceil(Math.max(0, CHRONOS_CONFIG.durationTicks - session.stasisAge) / 20);
    }

    function forgetEntity(entityId) {
        const ownerId = frozenLookup.get(entityId);
        if (ownerId) {
            frozenLookup.delete(entityId);
            sessions.get(ownerId)?.victims.delete(entityId);
        }
        const pOwner = projectileLookup.get(entityId);
        if (pOwner) {
            projectileLookup.delete(entityId);
            sessions.get(pOwner)?.projectiles.delete(entityId);
        }
    }

    function cancel(playerId, interrupted = true) {
        for (let i = delayedProjectiles.length - 1; i >= 0; i--) {
            if (delayedProjectiles[i].ownerId === playerId) delayedProjectiles.splice(i, 1);
        }
        const session = sessions.get(playerId);
        if (!session) return false;
        let player = valid(session.caster) ? session.caster : null;
        if (!player) {
            try {
                for (const p of world.getAllPlayers()) {
                    if (p.id === playerId) { player = p; break; }
                }
            } catch (e) {}
        }
        releaseDomain(session, player, interrupted);
        return true;
    }

    function resetPlayer(player) {
        if (!valid(player)) return false;
        const hadSession = cancel(player.id, true);
        const restored = cinematic.restorePlayerState(player, true);
        const reloadRecovered = cinematic.consumeReloadRecovery(player.id);
        return hadSession || restored || reloadRecovered;
    }

    function cleanOrphans() {
        const ownedDials = new Set();
        for (const session of sessions.values()) {
            if (valid(session.dial)) ownedDials.add(session.dial.id);
        }
        cinematic.cleanOrphans(ownedDials);
    }

    function getObservationZones() {
        const zones = [];
        for (const session of sessions.values()) {
            if (!session.finished && valid(session.caster) && targetSelector.hasCatalyst(session.caster)) {
                zones.push({
                    dimension: session.dimension,
                    origin: session.origin,
                    radius: CHRONOS_CONFIG.radius
                });
            }
        }
        return zones;
    }

    return {
        activateOrDetonate,
        update,
        remainingSeconds,
        forgetEntity,
        cancel,
        resetPlayer,
        cleanOrphans,
        getObservationZones,
        isActive: playerId => sessions.has(playerId),
        isFrozenEntity: entityId => frozenLookup.has(entityId)
    };
}
